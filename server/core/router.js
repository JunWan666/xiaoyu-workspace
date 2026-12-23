import {normalizeChannel} from '../../shared/channels.js';
import {OutputMeter} from './throughput.js';

// 同一个服务进程内，所有入口共用渠道计数。容量只在模型请求期间占用。
export class ChannelRouter {
  constructor({cooldownMs=15000,queueLimit=512,waitMs=300000}={}){
    this.cooldownMs=cooldownMs;
    this.queueLimit=queueLimit;
    this.waitMs=waitMs;
    this.states=new Map();
    this.live=null;
    this.queue=[];
  }
  state(id){
    if(!this.states.has(id))this.states.set(id,{active:0,completed:0,failures:0,until:0,output:new OutputMeter(0),hints:{}});
    return this.states.get(id);
  }
  status(channels){
    const now=performance.now();
    const entries=channels.map(raw=>{
      const c=normalizeChannel(raw);
      const {active,completed,failures,until,output}=this.state(c.id);
      return {id:c.id,active,limit:c.maxConcurrency,completed,failures,speed:output.live(now),
        retryInMs:Math.max(0,until-Date.now()),waiting:this.queue.filter(j=>j.ids.has(c.id)).length};
    });
    const ids=new Set(channels.filter(c=>normalizeChannel(c).purpose==='rewrite').map(c=>c.id));
    const rewrites=entries.filter(c=>ids.has(c.id));
    const rewriteSpeed={tokensPerSecond:Math.round(rewrites.reduce((n,c)=>n+c.speed.tokensPerSecond,0)*10)/10,
      estimated:rewrites.some(c=>c.speed.estimated)};
    return {channels:entries,rewriteSpeed,rewrite:{
      active:rewrites.reduce((s,c)=>s+c.active,0),
      capacity:channels.map(normalizeChannel).filter(c=>c.purpose==='rewrite'&&c.enabled).reduce((s,c)=>s+c.maxConcurrency,0),
      waiting:this.queue.filter(j=>j.members[0]?.purpose==='rewrite').length
    },active:entries.reduce((s,c)=>s+c.active,0),waiting:this.queue.length};
  }
  configure(channels){
    const next=new Map(channels.map(normalizeChannel).filter(c=>c.enabled).map(c=>[c.id,c]));
    for(const [id,c] of next){
      const old=this.live?.get(id);
      if(!old||old.baseUrl!==c.baseUrl||old.model!==c.model){
        const state=this.state(id);
        state.until=0;
        state.hints={};
        state.output=new OutputMeter(0);
      }
    }
    this.live=next;
    this.drain();
  }
  current(member){
    if(!this.live)return member;
    const latest=this.live.get(member.id);
    if(!latest||latest.purpose!==member.purpose||latest.baseUrl!==member.baseUrl||latest.model!==member.model)return null;
    return latest;
  }
  drain(){
    for(const job of [...this.queue]){
      const ready=job.members.map(c=>this.current(c)).filter(c=>c&&this.state(c.id).until<=Date.now());
      if(!ready.length){
        job.reject(Object.assign(new Error('该模型的渠道暂时不可用，请稍后再试。'),{statusCode:503}));
        continue;
      }
      const channel=ready.find(c=>this.state(c.id).active<c.maxConcurrency);
      if(!channel)continue;
      this.state(channel.id).active++;
      job.resolve(channel);
    }
  }
  acquire(members,signal){
    signal?.throwIfAborted();
    if(this.queue.length>=this.queueLimit)throw Object.assign(Error('模型请求队列已满，请稍后再试。'),{statusCode:429});
    return new Promise((resolve,reject)=>{
      const done=fn=>value=>{
        clearTimeout(timer);
        signal?.removeEventListener('abort',abort);
        const i=this.queue.indexOf(job);
        if(i>=0)this.queue.splice(i,1);
        fn(value);
      };
      const job={members,ids:new Set(members.map(c=>c.id)),resolve:done(resolve),reject:done(reject)};
      const abort=()=>job.reject(signal.reason);
      const timer=setTimeout(()=>job.reject(Object.assign(Error('渠道排队超时。'),{statusCode:429})),this.waitMs);
      this.queue.push(job);
      signal?.addEventListener('abort',abort,{once:true});
      this.drain();
    });
  }
  async run(group,signal,perform,metrics,meter){
    let remaining=group.members||[normalizeChannel(group)];
    while(remaining.length){
      const start=Date.now();
      let c;
      if(meter)meter.waiting++;
      try{c=await this.acquire(remaining,signal);}
      finally{if(meter)meter.waiting--;}
      const state=this.state(c.id);
      if(meter)meter.active++;
      if(metrics){
        metrics.waitMs=(metrics.waitMs||0)+Date.now()-start;
        metrics.channelId=c.id;
        metrics.channelName=c.name;
      }
      let emitted=false;
      try{
        signal?.throwIfAborted();
        const value=await perform(c,()=>{emitted=true;},state.output,state.hints);
        state.completed++;
        return value;
      }catch(error){
        if(signal?.aborted)throw error;
        state.failures++;
        const temporary=error.retryable===true;
        if(temporary)state.until=Date.now()+this.cooldownMs;
        // 只在没有正文时切换。已经交付过的流绝不从另一台机器重新拼接。
        if(emitted||!temporary)throw error;
        remaining=remaining.filter(m=>m.id!==c.id && this.state(m.id).until<=Date.now());
        if(!remaining.length)throw error;
      }finally{
        if(meter)meter.active--;
        state.active--;
        this.drain();
      }
    }
    throw Error('没有已启用的渠道。');
  }
}

export const router=new ChannelRouter();
