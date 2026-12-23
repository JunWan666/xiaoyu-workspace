import {test} from 'node:test';
import assert from 'node:assert/strict';
import {OutputMeter,streamCounter} from '../server/core/throughput.js';
import {ChannelRouter} from '../server/core/router.js';
import {chatStream} from '../server/core/llm.js';
import {selectGroup} from '../shared/channels.js';

const channel={id:'a',purpose:'rewrite',baseUrl:'http://mock/v1',model:'test',maxConcurrency:1};
const pool=selectGroup([channel],'rewrite');

test('并行流按墙钟时间统计，累计计数和最终用量不会重复计入',()=>{
  const task=new OutputMeter(0),a=new OutputMeter(0),b=new OutputMeter(0);
  const left=streamCounter(a,task),right=streamCounter(b,task);
  assert.equal(task.summary(100),null);
  left('测试',undefined,100);
  left('段落',undefined,300);
  right('这个包有多个字',6,250);
  assert.deepEqual(task.live(500),{tokensPerSecond:20,estimated:true});
  left('',3,550);
  right('另一个包',10,600);
  right('',10,620);
  assert.deepEqual(task.live(1000),{tokensPerSecond:13,estimated:false});
  assert.deepEqual(task.summary(2000),{tokens:13,tokensPerSecond:6.5,estimated:false});
  assert.equal(a.summary(1000).tokens,3);
  assert.equal(b.summary(1000).tokens,10);
  assert.equal(task.live(2800).tokensPerSecond,0);
  assert.equal(task.summary(3000).tokens,13);
});

test('长流只保留近期计数，迟到的用量不会在最后两秒制造尖峰',()=>{
  const meter=new OutputMeter(0);
  const stream=streamCounter(meter);
  for(let n=0;n<100;n++)stream('内容',undefined,n*100);
  assert.ok(meter.buckets.size<=20);
  assert.equal(meter.live(9900).tokensPerSecond,20);
  stream('',100,9900);
  assert.deepEqual(meter.live(9900),{tokensPerSecond:10,estimated:false});
  assert.deepEqual(meter.summary(10000),{tokens:100,tokensPerSecond:10,estimated:false});
});

test('单篇排队计数在取消、超时、队列满和结束时释放，不会超发',async()=>{
  const queue=new ChannelRouter({queueLimit:1,waitMs:60});
  const meter=new OutputMeter();
  const {promise,resolve}=Promise.withResolvers();
  const run=(signal,fn=()=>assert.fail('满载时不能执行'))=>queue.run(pool,signal,fn,null,meter);
  const first=run(null,()=>promise);
  const controller=new AbortController();
  const pending=run(controller.signal);
  await assert.rejects(run(),{statusCode:429});
  assert.equal(meter.waiting,1);
  assert.equal(meter.active,1);
  controller.abort();
  await assert.rejects(pending,{name:'AbortError'});
  assert.equal(meter.waiting,0);
  await assert.rejects(run(),{statusCode:429});
  assert.equal(meter.waiting,0);
  resolve();
  await first;
  assert.equal(meter.active,0);
});

test('运行中调低渠道上限时让在途请求完成，并在有空位后继续排队任务',async()=>{
  const router=new ChannelRouter();
  const nodes=[{...channel,maxConcurrency:2}];
  router.configure(nodes);
  const group=selectGroup(nodes,'rewrite');
  const a=Promise.withResolvers(),b=Promise.withResolvers();
  const first=router.run(group,null,()=>a.promise);
  const second=router.run(group,null,()=>b.promise);
  router.configure([channel]);
  const third=router.run(group,null,()=>true);
  assert.deepEqual(router.status([channel]).rewrite,{active:2,capacity:1,waiting:1});
  a.resolve();
  await first;
  assert.deepEqual(router.status([channel]).rewrite,{active:1,capacity:1,waiting:1});
  b.resolve();
  await second;
  assert.equal(await third,true);
  assert.deepEqual(router.status([channel]).rewrite,{active:0,capacity:1,waiting:0});
});

test('从实际 SSE 帧获取用量，只有报告 timings 的改写服务启用逐 token 统计',async t=>{
  const requests=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    requests.push(JSON.parse(options.body));
    const frames=[
      {choices:[{delta:{role:'assistant'}}]},
      {choices:[{delta:{content:'一大段文字。'}}],timings:{predicted_n:4}},
      {choices:[{delta:{},finish_reason:'stop'}],timings:{predicted_n:5}},
      {choices:[],usage:{completion_tokens:5}},
    ];
    return new Response(frames.map(f=>'data: '+JSON.stringify(f)+'\n\n').join('')+'data: [DONE]\n\n');
  });
  const meter=new OutputMeter(),metrics={};
  for(let i=0;i<2;i++)assert.equal(await chatStream(pool,[],()=>{},undefined,{meter,metrics}),'一大段文字。');
  assert.equal(requests[0].stream_options.include_usage,true);
  assert.equal(requests[0].timings_per_token,undefined);
  assert.equal(requests[1].timings_per_token,true);
  assert.equal(metrics.outputTokens,5);
  assert.equal(meter.summary().tokens,10);
  assert.equal(meter.summary().estimated,false);
});

test('不支持用量扩展时回退并记住兼容模式，普通参数错误不重试',async t=>{
  const requests=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const payload=JSON.parse(options.body);
    requests.push(payload);
    if(url.includes('invalid'))return new Response('invalid model',{status:400});
    if(payload.stream_options)return new Response('unexpected field stream_options',{status:422});
    return new Response('data: {"choices":[{"delta":{"content":"测试文本"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  });
  const meter=new OutputMeter();
  const compat=selectGroup([{...channel,id:'compat'}],'rewrite');
  for(let i=0;i<2;i++)await chatStream(compat,[],()=>{},undefined,{meter});
  assert.equal(requests.length,3);
  assert.equal(meter.summary().estimated,true);
  const bad=selectGroup([{...channel,id:'bad',baseUrl:'http://invalid/v1'}],'rewrite');
  await assert.rejects(chatStream(bad,[],()=>{},undefined,{meter}),/HTTP 400/);
  assert.equal(requests.length,4);
});
