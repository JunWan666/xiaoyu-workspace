import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {RewriteTasks} from '../server/core/rewrite-tasks.js';
import {openApiDocument} from '../server/core/openapi.js';

function temp(t){
  const path=mkdtempSync(join(tmpdir(),'xy-tasks-'));
  t.after(()=>rmSync(path,{recursive:true,force:true}));
  return path;
}
async function until(predicate){
  for(let i=0;i<400;i++){
    const value=await predicate();
    if(value)return value;
    await wait(15);
  }
  assert.fail('任务未在预期时间内完成');
}
const inputs=n=>Array.from({length:n},(_,i)=>({id:'doc-'+i,text:'第'+i+'篇文章需要按原来的顺序进行改写。'}));

test('任务重启后恢复未完成项，失败项单独重试，结果过期后清理',async t=>{
  const path=temp(t);
  let now=1_000_000;
  const seen=[];
  let queue;
  const open=rewrite=>{
    queue=new RewriteTasks(path,rewrite,{now:()=>now++});
    queue.start();
  };
  const stopped=Promise.withResolvers();
  open(async(item,defaults,signal)=>{
    seen.push(item.id);
    if(item.id==='doc-1'){
      stopped.resolve();
      await wait(10000,null,{signal});
    }
    return {output:item};
  });
  try{
    const body={items:inputs(3),request_id:'repeat'};
    const task=queue.create('owner',body).task_id;
    await stopped.promise;
    assert.equal(queue.get('owner',task).completed,1);
    await queue.close();
    let fail=true;
    open(async item=>{
      seen.push(item.id);
      if(item.id==='doc-2'&&fail)throw Error('测试中暂不可用');
      return {output:item};
    });
    assert.equal(queue.create('owner',body).task_id,task);
    await until(()=>queue.get('owner',task).status==='partial');
    assert.deepEqual(queue.status('owner',task).items.map(r=>r.attempts),[1,2,1]);
    assert.equal(queue.results('owner',task).results[2].ok,false);
    assert.throws(()=>queue.get('other',task),{statusCode:404});
    assert.deepEqual(queue.list('other').tasks,[]);
    fail=false;
    assert.equal(queue.retry('owner',task).waiting,1);
    await until(()=>queue.get('owner',task).status==='completed');
    assert.equal(queue.results('owner',task).results.length,3);
    assert.deepEqual(seen,['doc-0','doc-1','doc-1','doc-2','doc-2']);
    assert.throws(()=>queue.retry('owner',task),{statusCode:409});
    now+=7*86400000;
    assert.throws(()=>queue.get('owner',task),{statusCode:404});
    queue.prune();
    assert.equal(queue.list('owner').tasks.length,0);
    assert.equal(queue.db.prepare('SELECT count(*) AS n FROM task_items').get().n,0);
  }finally{await queue.close();}
});

test('取消任务中断在途请求，保留已完成项，取消前后不会误启动后续文章',async t=>{
  const dir=temp(t);
  let calls=0;
  const queue=new RewriteTasks(dir,async(item,defaults,signal)=>{
    if(++calls===2)await wait(10000,null,{signal});
    return {output:item};
  },{workers:1});
  try{
    const first=queue.create('me',{items:inputs(4)}).task_id;
    const second=queue.create('me',{items:inputs(2)}).task_id;
    assert.equal(queue.cancel('me',second).cancelled,2);
    await until(()=>calls===2);
    assert.equal(queue.get('me',first).running,1);
    assert.equal(queue.get('me',first).completed,1);
    assert.throws(()=>queue.retry('me',first),{statusCode:409});
    assert.equal(queue.cancel('me',first).cancelled,3);
    assert.equal(queue.cancel('me',first).status,'cancelled');
    await until(()=>!queue.active.size);
    assert.equal(calls,2);
    assert.deepEqual(queue.counts(),{active:0,pending:0});
    assert.deepEqual(queue.results('me',first).results.map(r=>r.status),['completed','cancelled','cancelled','cancelled']);
    assert.equal(queue.results('me',first,'doc-0').results[0].result.text,inputs(1)[0].text);
  }finally{await queue.close();}
});

test('网页停止后继续未完成项，保留单篇 ID 与历史文档，不重复处理成功项',async t=>{
  const owner='web:admin',seen=[];
  const queue=new RewriteTasks(temp(t),async(input,defaults,signal,worker)=>{
    seen.push(input.id);
    if(!worker.documentId)worker.setDocument('saved-'+input.id);
    if(seen.length===2)await wait(10000,null,{signal});
    if(seen.length===3)assert.equal(worker.documentId,'saved-doc-1');
    return {output:{text:input.text,document_id:'saved-'+input.id}};
  });
  try{
    const task=queue.create(owner,{items:inputs(3)});
    await until(()=>seen.length===2);
    queue.cancel(owner,task.task_id);
    await until(()=>!queue.active.size);
    assert.equal(queue.retry(owner,task.task_id).waiting,2);
    await until(()=>queue.get(owner,task.task_id).completed===3);
    assert.deepEqual(seen,['doc-0','doc-1','doc-1','doc-2']);
    assert.equal(queue.item(owner,task.items[1].item_task_id).attempts,2);
    assert.equal(queue.item(owner,task.items[2].item_task_id).result.text,inputs(3)[2].text);
  }finally{await queue.close();}
});

test('管理页统一分页搜索、仅重试失败项、按需获取原文、原子清理与过期',async t=>{
  const dir=temp(t);
  let now=1_000_000,fail=true;
  const queue=new RewriteTasks(dir,async(item,defaults,signal)=>{
    if(item.id==='stop')await wait(12000,null,{signal});
    if(fail&&item.id==='bad')throw Error('不可用');
    return {output:{text:'改写结果'}};
  },{now:()=>++now});
  try{
    assert.equal(queue.managementList().total,0);
    const first=queue.create('sensitive-key-hash',{request_id:'verify-request',items:[{title:'第一份文稿',text:'原文私有'}]});
    for(let i=0;i<20;i++)queue.create('other',{items:inputs(1)});
    await until(()=>queue.managementList().counts.completed===21);
    const held=queue.create('web:admin',{items:[{id:'bad',text:'失败后重试'},{id:'stop',text:'停止原稿'},{id:'next',text:'下一篇'}]});
    await until(()=>queue.managementDetail(held.task_id).items[1].status==='running');
    const list=queue.managementList();
    assert.equal(list.tasks.length,20);
    assert.equal(list.tasks[0].task_id,held.task_id);
    assert.equal(list.counts.waitingItems,1);
    assert.equal(queue.managementList({page:2}).tasks.length,2);
    assert.equal(queue.managementList({source:'web'}).total,1);
    assert.equal(queue.managementList({source:'api'}).total,21);
    assert.equal(queue.managementList({q:'verify-request'}).tasks[0].task_id,first.task_id);
    assert.equal(queue.managementList({q:'一份文稿'}).total,1);
    assert.equal(queue.managementList({q:held.items[1].item_task_id}).total,1);
    assert.equal(queue.managementList({q:'%'}).total,0);
    assert.equal(queue.managementList({status:'running'}).total,1);
    assert.throws(()=>queue.managementList({source:'test'}),{statusCode:400});
    assert.doesNotMatch(JSON.stringify(queue.managementList({q:'verify-request'})),/sensitive-key|原文私有|改写结果/);
    assert.equal(queue.managementItem(first.task_id,0).original,'原文私有');
    assert.equal(queue.managementItem(held.task_id,1).original,'停止原稿');
    assert.throws(()=>queue.removeFinished([first.task_id,held.task_id]),{statusCode:409});
    assert.equal(queue.managementDetail(first.task_id).completed,1);
    queue.cancel('web:admin',held.task_id);
    await until(()=>!queue.active.size);
    fail=false;
    queue.retry('web:admin',held.task_id,{resume:false});
    await until(()=>!queue.managementDetail(held.task_id).waiting&&!queue.active.size);
    assert.deepEqual(queue.managementDetail(held.task_id).items.map(item=>item.attempts),[2,1,0]);
    assert.deepEqual(queue.removeFinished([first.task_id]).removed,[first.task_id]);
    assert.throws(()=>queue.managementDetail(first.task_id),{statusCode:404});
    assert.equal(queue.db.prepare('SELECT count(*) AS n FROM task_sources WHERE task_id=?').get(first.task_id).n,0);
    now+=8*86400000;
    assert.equal(queue.managementList().total,0);
    assert.throws(()=>queue.managementItem(held.task_id,0),{statusCode:404});
    queue.prune();
    assert.equal(queue.db.prepare('SELECT count(*) AS n FROM task_sources').get().n,0);
  }finally{await queue.close();}
});

test('异步改写 API 支持 100 篇、部分取回、鉴权和去重，共享片段并发',async t=>{
  const home=temp(t);
  const key='mock-only-local-async-task-integration-key';
  const env={XIAOYU_HOME:home,XIAOYU_API_KEY:key,XIAOYU_TRUST_LAN:'true',XIAOYU_LAN_CODE:'',XIAOYU_SETUP_CODE:'',XIAOYU_PUBLIC_URL:''};
  const original=Object.fromEntries(Object.keys(env).map(name=>[name,process.env[name]]));
  Object.assign(process.env,env);
  writeFileSync(join(home,'config.json'),JSON.stringify({channels:[{id:'one',model:'internal-deployment',purpose:'rewrite',maxConcurrency:3,baseUrl:'http://mock.test/v1'}]}));
  const {app,lan}=await import('../server/index.js?task-test');
  t.mock.method(app.server,'address',()=>({port:5678,address:'0.0.0.0'}));
  await lan.start();
  const path='/api/v1/rewrite/tasks';
  const request=(suffix='',payload,headers={},ip='192.168.2.20')=>app.inject({
    method:payload===undefined?'GET':'POST',url:path+suffix,payload,remoteAddress:ip,
    headers:{host:'desk.home:5678',authorization:'Bearer '+key,...headers},
  });
  const gate=Promise.withResolvers();
  let count=0,active=0,peak=0;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const text=JSON.parse(options.body).messages.at(-1).content;
    peak=Math.max(peak,++active);
    count++;
    if(text.includes('第1篇'))await gate.promise;
    await wait(1);
    active--;
    return new Response('data: '+JSON.stringify({choices:[{delta:{content:text},finish_reason:'stop'}],usage:{completion_tokens:10}})+'\n\ndata: [DONE]\n\n');
  });
  try{
    const body={request_id:'repeatable',format:'text',items:inputs(100)};
    body.items[0].saveToHistory=true;
    body.items[0].text=Array(4).fill(body.items[0].text).join('\n');
    for(const bad of [{items:[]},{items:inputs(101)},{items:[...inputs(1),...inputs(1)]},{items:[null]}]){
      assert.equal((await request('',bad)).statusCode,400);
    }
    assert.equal((await request('',body,{authorization:''})).statusCode,401);
    assert.equal((await request('',body,{},'203.0.113.6')).statusCode,403);
    const res=await request('',body);
    assert.equal(res.statusCode,202);
    const task=res.json();
    const id='/'+task.task_id;
    assert.equal(task.total,100);
    assert.equal(task.waiting,100);
    assert.equal(new Set(task.items.map(item=>item.item_task_id)).size,100);
    assert.ok(task.items.every((item,i)=>item.id===body.items[i].id&&item.status==='waiting'));
    const itemPath=i=>'/items/'+task.items[i].item_task_id;
    assert.equal((await request(itemPath(0),undefined,{authorization:''})).statusCode,401);
    assert.equal((await request(id+'/events',undefined,{authorization:''})).statusCode,401);
    assert.equal((await request('/items/'+task.task_id+'.101')).statusCode,404);
    assert.equal(res.headers.location,path+id);
    assert.equal((await request('',body)).json().task_id,task.task_id);
    assert.equal((await request('',{...body,items:inputs(3)})).statusCode,409);
    const second=await request('',{items:inputs(3)});
    assert.equal(second.statusCode,202);
    const id2='/'+second.json().task_id;
    for(const [suffix,payload] of [['',undefined],[id,undefined],[id+'/results',undefined],[id+'/cancel',{}],[id+'/retry',{}]]){
      assert.equal((await request(suffix,payload,{authorization:'Bearer wrong'})).statusCode,401);
    }
    await until(()=>count===7); // 两个任务的第二篇都已进入等待模拟响应的阶段。
    const status=(await request(id)).json();
    assert.equal(status.running,1);
    assert.equal(status.waiting,98);
    assert.equal(status.items[1].status,'running');
    const pending=(await request(itemPath(1))).json();
    assert.equal(pending.status,'running');
    assert.equal(pending.result,undefined);
    assert.equal(pending.progress.total,1);
    assert.equal((await request(itemPath(99))).json().status,'waiting');
    const single=(await request(itemPath(0))).json();
    assert.equal(single.task_id,task.task_id);
    assert.equal(single.progress.percent,100);
    assert.equal(single.result.text,body.items[0].text);
    assert.ok(!JSON.stringify(status).includes('按原来的顺序'));
    const early=await request(id+'/results');
    assert.equal(early.headers['cache-control'],'no-store');
    assert.equal(early.json().results.length,1);
    const row=early.json().results[0];
    assert.equal(row.result.text,body.items[0].text);
    assert.equal(row.result.speed.output_tokens,40);
    assert.ok(row.result.document_id);
    assert.equal((await request(id+'/results?id=doc-1')).json().results[0].status,'running');
    assert.equal((await request(id+'/results?id=unknown')).statusCode,404);
    assert.equal((await request(id+'/retry',{})).statusCode,409);
    assert.equal((await request(id2+'/cancel',{})).json().status,'cancelled');
    assert.equal((await request()).json().tasks.length,2);
    const streaming=request(id+'/events').then(r=>r);
    await wait(50);
    gate.resolve();
    await until(async()=> (await request(id)).json().status==='completed');
    const all=(await request(id+'/results')).json();
    assert.deepEqual(all.results.map(row=>row.id),body.items.map(item=>item.id));
    assert.ok(!JSON.stringify(all).includes('internal-deployment'));
    assert.equal(peak,3);
    assert.equal(count,105);
    const adminPath='/api/admin/tasks';
    const archived=(await app.inject(adminPath+id+'/items/0')).json();
    assert.equal(archived.original,body.items[0].text);
    assert.equal(archived.result.document_id,row.result.document_id);
    assert.equal((await app.inject(adminPath+id+'/items/1')).json().original,body.items[1].text);
    assert.equal((await app.inject(adminPath+id2+'/items/2')).json().original,inputs(3)[2].text);
    assert.equal((await request(itemPath(1))).json().original,undefined);
    const stream=await streaming;
    assert.match(stream.headers['content-type'],/^text\/event-stream/);
    assert.match(stream.body,/^event: progress\ndata: /);
    assert.match(stream.body,/event: done\ndata: /);
    assert.ok(!stream.body.includes('按原来的顺序'));
    const final=JSON.parse(stream.body.split('event: done\ndata: ').at(-1));
    assert.equal(final.completed,100);
    assert.equal(final.items[0].item_task_id,task.items[0].item_task_id);
    assert.match((await request(id+'/events')).body,/^event: done/);
    assert.equal((await request('/unknown')).statusCode,404);
    assert.equal((await request(id+'/cancel',{})).json().status,'completed');
    const spec=openApiDocument.paths[path];
    assert.ok(spec.post.responses[202]);
    assert.equal(openApiDocument.components.schemas.RewriteTaskRequest.properties.items.maxItems,100);
    assert.equal(openApiDocument.components.schemas.RewriteBatchRequest.properties.items.maxItems,50);
  }finally{
    gate.resolve();
    await app.close();
    for(const [name,value] of Object.entries(original)){
      if(value===undefined)delete process.env[name];else process.env[name]=value;
    }
  }
});
