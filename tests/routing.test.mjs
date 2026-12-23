import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ChannelRouter} from '../server/core/router.js';
import {normalizeChannel,normalizeDefaults,selectGroup,creationConcurrency} from '../shared/channels.js';
import {readIssues,proofread,issueStream} from '../server/core/proofread.js';
import {chatStream} from '../server/core/llm.js';
import {rewriteMarkdown} from '../server/core/markdown.js';
import {setTimeout as wait} from 'node:timers/promises';

const channels=[
  {id:'a',purpose:'rewrite',baseUrl:'http://a/v1',model:'custom-alias',maxConcurrency:4},
  {id:'b',purpose:'rewrite',baseUrl:'http://b/v1',model:'rewrite',maxConcurrency:2},
  {id:'other',model:'deepseek-chat',baseUrl:'http://general/v1',isDefault:true},
].map(normalizeChannel);
const pool=selectGroup(channels,'rewrite','rewrite');

test('创作逐段模式旧客户端默认单路，自动和自定义不超过总容量',()=>{
  assert.equal(creationConcurrency(undefined,68),1);
  assert.equal(creationConcurrency(0,68),68);
  assert.equal(creationConcurrency(2,68),2);
  assert.equal(creationConcurrency(64,68),64);
  assert.equal(creationConcurrency(128,68),68);
  for(const n of [-1,1.2,'auto',NaN])assert.equal(creationConcurrency(n,68),1);
});

test('首选和默认按用途分开，改写可使用服务端别名，未分类的旧通用渠道不会接收文章',()=>{
  const list=normalizeDefaults(structuredClone(channels),'b');
  assert.equal(selectGroup(list,'rewrite','rewrite').id,'b');
  assert.equal(selectGroup(list,'general').id,'other');
  assert.equal(pool.slots,6);
  assert.equal(selectGroup(list,'rewrite','other'),undefined);
  assert.equal(selectGroup(list,'general','b'),undefined);
  assert.equal(normalizeChannel({model:'demo-backend',purpose:'rewrite'}).purpose,'rewrite');
  assert.equal(normalizeChannel({model:'rewrite'}).purpose,'general');
  assert.equal(normalizeChannel({model:'qwen'}).purpose,'general');
});

test('一篇可用满 4+2 路，多篇和聊天共享上限，按序发布',async t=>{
  const current={a:0,b:0},max={a:0,b:0},order=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const id=new URL(url).hostname;
    const body=JSON.parse(options.body);
    assert.equal(body.model,id==='a'?'custom-alias':'rewrite');
    max[id]=Math.max(max[id],++current[id]);order.push(id);
    const content=body.messages.at(-1).content;
    await wait(content.includes('0段')?40:12);
    current[id]--;
    return new Response('data: '+JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n');
  });
  const run=async n=>{
    const input=Array.from({length:12},(_,i)=>'第'+n+'篇的第'+i+'段正文需要保留。').join('\n');
    let output='';
    const result=await rewriteMarkdown(input,{segmented:{strength:5},concurrency:pool.slots,emit:s=>output+=s,progress(){},
      generate:(content,_,delta)=>chatStream(pool,[{role:'user',content}],delta)});
    assert.equal(result.full,input);assert.equal(output,input);
  };
  await run(1);
  assert.deepEqual(order.slice(0,6),['a','a','a','a','b','b']);
  await Promise.all([run(2),run(3),chatStream(pool,[{role:'user',content:'普通调用'}],()=>{})]);
  assert.deepEqual(max,{a:4,b:2});
  assert.equal(order.length,37);
});

test('满载排队，取消只影响等待者，停用渠道后不能继续向旧地址投递',async()=>{
  const router=new ChannelRouter();
  router.configure(channels);
  const stop=new AbortController();
  let release;
  const gate=new Promise(r=>release=r);
  const running=Array.from({length:6},()=>router.run(pool,null,()=>gate));
  const extra=router.run(pool,stop.signal,()=>assert.fail('取消后仍执行'));
  assert.deepEqual(router.status(channels).rewrite,{active:6,capacity:6,waiting:1});
  stop.abort();
  await assert.rejects(extra,{name:'AbortError'});
  const delayed=router.run(pool,null,c=>c.id);
  router.configure(channels.map(c=>({...c,enabled:c.id!=='a'})));
  release();await Promise.all(running);
  assert.equal(await delayed,'b');
  assert.equal(await router.run(pool,null,c=>c.id),'b');
  assert.equal(router.status(channels).waiting,0);
});

test('首字前的临时错误切换，输出后不重复发送，冷却后重新接收',async()=>{
  const router=new ChannelRouter({cooldownMs:25});
  const temporary=()=>Object.assign(Error('限流'),{retryable:true});
  const trace=[];
  await router.run(pool,null,async c=>{trace.push(c.id);if(c.id==='a')throw temporary();});
  assert.deepEqual(trace,['a','b']);
  assert.equal(await router.run(pool,null,c=>c.id),'b');
  await wait(35);
  await assert.rejects(router.run(pool,null,(c,mark)=>{trace.push(c.id);mark();throw temporary();}),/限流/);
  assert.deepEqual(trace,['a','b','a']);
  assert.equal(router.status(channels).active,0);
});

test('校对校验引用和重复定位，移除不存在的原文证据，无效响应不当成通过',async t=>{
  const text='这是错字。\n这里也有错字。';
  const issue={quote:'错字',kind:'错别字',line:2,suggestion:'正字',originalQuote:'编造',reason:'校对提示'};
  const result=readIssues(JSON.stringify({issues:[issue,issue,{...issue,quote:'缺失'},{...issue,line:8}]}),text,'原文');
  assert.equal(result.unlocated,2);
  assert.equal(result.issues.length,1);
  assert.equal(result.issues[0].start,text.lastIndexOf('错字'));
  assert.equal(result.issues[0].originalQuote,'');
  assert.throws(()=>readIssues('看起来没问题',text),/未返回/);
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    assert.equal(new URL(url).hostname,'general');
    assert.deepEqual(JSON.parse(JSON.parse(opts.body).messages.at(-1).content),{text});
    return new Response('data: '+JSON.stringify({choices:[{delta:{content:'{"issues":[]}'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n');
  });
  assert.deepEqual((await proofread(selectGroup(channels,'general'),{text,original:'不能发送'})).issues,[]);
});

test('校对流按真实信号显示思考、接收和核对，建议可跨包且不转发推理内容',async t=>{
  const text='校队这篇文章。\n\n校队原文。';
  const issue={kind:'错别字',line:3,quote:'校队',suggestion:'校对',reason:'同音误写，注意引号 " 和括号 }。'};
  const raw='```json\n'+JSON.stringify({issues:[issue,issue,{...issue,quote:'不存在'}]})+'\n```';
  const events=[];
  t.mock.method(globalThis,'fetch',async()=>{
    const frame=delta=>'data: '+JSON.stringify({choices:[{delta}]})+'\n\n';
    const body=frame({reasoning_content:'不应转发的文本'})+Array.from(raw,c=>frame({content:c})).join('')+'data: [DONE]\n\n';
    return new Response(body);
  });
  const report=await proofread(selectGroup(channels,'general'),{text},undefined,(name,data)=>events.push({name,data}));
  const stages=events.filter(e=>e.name==='status').map(e=>e.data.stage);
  assert.deepEqual([...new Set(stages)],['queued','requesting','connected','thinking','receiving','checking']);
  assert.equal(events.at(-1).data.stage,'checking');
  assert.equal(report.received,Array.from(raw).length);
  assert.equal(report.issues.length,1);
  assert.equal(report.issues[0].line,3);
  assert.equal(report.unlocated,1);
  assert.deepEqual(events.filter(e=>e.name==='issue').map(e=>e.data),report.issues);
  assert.doesNotMatch(JSON.stringify({events,report}),/不应转发的文本/);
});

test('兼容校对原因中的裸双引号，流式与最终建议一致，损坏的摘录、替换和截断仍拒绝',()=>{
  const text='说明\n\n备份文件保留 30 天，可以上传。';
  const original='备份文件保留 7 天，不能上传。';
  const issue={kind:'语义变化',line:3,quote:text.split('\n')[2],originalQuote:original,
    reason:'天数从"7 天"变为"30 天"，且"不能"被改成"可以"。',suggestion:original};
  const valid=JSON.stringify({issues:[issue]});
  const malformed=valid.replaceAll('\\"','"');
  const expected=readIssues(valid,text,original);
  assert.deepEqual(readIssues(malformed,text,original),expected);
  const live=[];
  const onData=issueStream(row=>live.push(row));
  for(const char of malformed)onData(char);
  assert.deepEqual(live,[issue]);
  for(const key of ['quote','originalQuote','suggestion']){
    const broken=malformed.replace('"'+key+'":"','"'+key+'":"错误"引号');
    assert.throws(()=>readIssues(broken,text,original),/未返回有效/);
  }
  assert.throws(()=>readIssues(malformed.slice(0,-2),text,original),/未返回有效/);
});
