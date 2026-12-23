// 按实际收到模型输出的时间聚合。每个窗口只保留最近两秒的计数，不存正文。
const bucketMs=100, windowMs=2000;
const tick=now=>Math.floor(now/bucketMs);
const rate=(tokens,ms)=>Math.round(tokens*10000/Math.max(1,ms))/10;
const expired=(index,now)=>index<=tick(now-windowMs);

export class OutputMeter {
  constructor(start=performance.now()){
    this.start=start;
    this.total=0;
    this.pending=0;
    this.buckets=new Map();
    this.active=0;
    this.waiting=0;
  }
  record(index,count,estimated,now){
    if(expired(index,now))return;
    let bucket=this.buckets.get(index);
    if(!bucket){
      for(const key of this.buckets.keys())if(expired(key,now))this.buckets.delete(key);
      bucket={tokens:0,estimated:0};
      this.buckets.set(index,bucket);
    }
    bucket.tokens+=count;
    bucket.estimated+=estimated;
  }
  live(now=performance.now()){
    let tokens=0,estimated=0;
    for(const [index,bucket] of this.buckets){
      if(expired(index,now))continue;
      tokens+=bucket.tokens;
      estimated+=bucket.estimated;
    }
    const elapsed=Math.min(windowMs,Math.max(100,now-this.start));
    return {tokensPerSecond:rate(tokens,elapsed),estimated:estimated>0};
  }
  summary(elapsedMs=performance.now()-this.start){
    if(!this.total)return null;
    const tokens=Math.ceil(this.total);
    return {tokens,tokensPerSecond:rate(tokens,elapsedMs),estimated:this.pending>0};
  }
}

// 各上游的 SSE 分包方式不同。一包可能包含多个 token，或只有角色、结束标记。
function estimate(text){
  let n=0;
  for(const char of text)n+=/[a-zA-Z0-9\s]/.test(char) ? 0.25 : 1;
  return n;
}

// 每条模型流单独处理累计值，末帧 usage 只校正这一条流的估算。
export function streamCounter(...meters){
  const targets=meters.filter(Boolean);
  let confirmed=0,provisional=0;
  const recent=new Map();
  return (text,count,now=performance.now())=>{
    const index=tick(now);
    const reported=Number.isSafeInteger(count)&&count>0&&count>=confirmed;
    if(text&&(!reported||provisional)){
      const n=estimate(text);
      if(!recent.has(index))for(const key of recent.keys())if(expired(key,now))recent.delete(key);
      recent.set(index,(recent.get(index)||0)+n);
      provisional+=n;
      for(const meter of targets){
        meter.total+=n;
        meter.pending+=n;
        meter.record(index,n,n,now);
      }
    }
    if(reported){
      const delta=count-confirmed;
      for(const meter of targets){
        meter.total+=delta-provisional;
        meter.pending-=provisional;
        // 按原先各时间段的占比修正，避免末帧突然重复计数。
        if(provisional){
          for(const [key,n] of recent)meter.record(key,n*delta/provisional-n,-n,now);
        }else if(delta)meter.record(index,delta,0,now);
      }
      recent.clear();
      provisional=0;
      confirmed=count;
    }
  };
}

export function monitorOutput(send,signal){
  const meter=new OutputMeter();
  const timer=send?setInterval(()=>{
    if(!signal?.aborted)send('speed',{...meter.live(),active:meter.active,waiting:meter.waiting});
  },350):null;
  return {meter,stop:()=>clearInterval(timer)};
}
