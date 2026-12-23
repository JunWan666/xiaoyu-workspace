import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkApiAccess,isLoopbackAddress} from '../server/core/api-access.js';
import {openApiDocument} from '../server/core/openapi.js';
import Fastify from 'fastify';
import {availableAddresses,installLan} from '../server/core/lan.js';
import {readServerSlots} from '../server/core/llm.js';

test('局域网网卡只列出私网 IPv4 且物理网卡在前',()=>{
  const ipv4=address=>({family:'IPv4',address});
  const rows=availableAddresses({
    'VMware adapter':[ipv4('192.168.12.1')],loopback:[ipv4('127.0.0.1')],
    ethernet:[ipv4('10.1.1.128'),ipv4('203.0.113.2'),{family:'IPv6',address:'::1'}],
  });
  assert.deepEqual(rows.map(r=>r.address),['10.1.1.128','192.168.12.1']);
});

test('局域网登录仅授权写作、读取渠道状态，退出立即失效',async t=>{
  const app=Fastify();
  t.after(()=>app.close());
  const code='writing-desk-test-only-012345';
  const fileKey='managed-key-for-test-only-00000000001';
  const lan=installLan(app,{envCode:code,managedLanKey:()=>fileKey,loadConfig:()=>({}),saveConfig:()=>assert.fail('不能更改托管设置')});
  t.mock.method(app.server,'address',()=>({port:5678,address:'0.0.0.0'}));
  app.get('/api/docs',async()=>[]);
  app.post('/api/channels',async()=>({}));
  app.delete('/api/docs/:id',async()=>({}));
  app.get('/api/channels/status',async()=>({}));
  await lan.start();
  const access=key=>lan.apiAccess({ip:'192.168.10.14',headers:{authorization:'Bearer '+key}});
  assert.equal(access(fileKey),null);
  assert.equal(access(code).status,401);
  const call=(method,url,cookie,payload)=>app.inject({url,method,payload,remoteAddress:'192.168.10.14',
    headers:{host:'192.168.10.32:5678',...(cookie?{cookie}:{})}});
  assert.equal((await call('GET','/api/access')).json().authenticated,false);
  assert.equal((await call('GET','/api/docs')).statusCode,401);
  const login=await call('POST','/api/access/login',null,{code});
  assert.equal(login.statusCode,200);
  const header=login.headers['set-cookie'];
  assert.match(header,/HttpOnly; SameSite=Strict/);
  const cookie=header.split(';')[0];
  assert.equal((await call('GET','/api/access',cookie)).json().authenticated,true);
  assert.equal((await call('GET','/api/docs',cookie)).statusCode,200);
  assert.equal((await call('GET','/api/channels/status',cookie)).statusCode,200);
  assert.equal((await call('POST','/api/channels',cookie,{})).statusCode,403);
  assert.equal((await call('DELETE','/api/docs/demo',cookie)).statusCode,403);
  assert.equal((await call('GET','/api/access/settings',cookie)).statusCode,403);
  assert.equal((await call('POST','/api/access/logout',cookie,{})).statusCode,200);
  assert.equal((await call('GET','/api/docs',cookie)).statusCode,401);
});

test('本机开关使用实际服务端口，配置不存访问码明文，不覆盖渠道',async t=>{
  const app=Fastify();
  t.after(()=>app.close());
  let state={channels:[{id:'test'}]};
  const address='10.0.0.6';
  const lan=installLan(app,{loadConfig:()=>state,saveConfig:v=>state=v,interfaces:()=>[{address,name:'eth0'}]});
  t.mock.method(app.server,'address',()=>({port:5678,address:'0.0.0.0'}));
  await lan.start();
  const change=payload=>app.inject({url:'/api/access/settings',method:'PUT',payload});
  assert.equal((await change({enabled:true,address:'0.0.0.0'})).statusCode,400);
  const enabled=(await change({enabled:true,address})).json();
  assert.equal(enabled.enabled,true);
  assert.equal(enabled.port,5678);
  assert.equal(enabled.code.length,32);
  assert.equal(enabled.apiMode,'generated');
  assert.ok(enabled.apiKey.length>=32);
  const access=(key,ip='192.168.10.14',localAddress=address)=>lan.apiAccess({ip,raw:{socket:{localAddress}},headers:{authorization:key?'Bearer '+key:''}});
  assert.equal(access(enabled.apiKey),null);
  assert.equal(access(enabled.code).status,401);
  assert.equal(access('').status,401);
  assert.equal(access('','127.0.0.1'),null);
  assert.equal(access(enabled.apiKey,'203.0.113.42').status,503);
  assert.equal(access(enabled.apiKey,'192.168.10.14','10.0.0.7').status,503);
  assert.ok(!JSON.stringify(state).includes(enabled.apiKey));
  assert.equal(JSON.stringify(state).includes(enabled.code),false);
  assert.ok(state.lan.hash);
  assert.equal((await app.inject('/api/access/settings')).json().code,undefined);
  assert.equal((await app.inject('/api/access/settings')).json().apiKey,undefined);
  const rotated=(await change({enabled:true,address,rotate:true})).json();
  assert.notEqual(rotated.code,enabled.code);
  assert.equal(access(enabled.apiKey),null);
  const oldHash=state.lan.hash;
  const refreshed=(await change({enabled:true,address,rotateApi:true})).json();
  assert.equal(state.lan.hash,oldHash);
  assert.equal(access(enabled.apiKey).status,401);
  assert.equal(access(refreshed.apiKey),null);
  assert.equal((await change({enabled:false})).json().enabled,false);
  assert.equal(access(refreshed.apiKey).status,503);
  assert.deepEqual(state,{channels:[{id:'test'}]});
});

test('已部署的 API Key 保持优先，开启网页不会产生第二把密钥',async t=>{
  const app=Fastify();t.after(()=>app.close());
  const envKey='local-env-key-integration-test-00001';
  const address='10.1.1.20';
  const lan=installLan(app,{envKey,loadConfig:()=>({channels:[]}),saveConfig:()=>{},interfaces:()=>[{address}]});
  t.mock.method(app.server,'address',()=>({port:5678,address:'0.0.0.0'}));
  await lan.start();
  const enable=rotateApi=>app.inject({url:'/api/access/settings',method:'PUT',payload:{enabled:true,address,rotateApi}});
  const out=(await enable(false)).json();
  assert.equal(out.apiMode,'environment');
  assert.ok(!out.apiKey&&!JSON.stringify(out).includes(envKey));
  const req={ip:'10.1.1.21',raw:{socket:{localAddress:address}},headers:{authorization:'Bearer '+envKey}};
  assert.equal(lan.apiAccess(req),null);
  assert.equal(lan.apiAccess({...req,ip:'127.0.0.1',headers:{}}).status,401);
  assert.equal((await enable(true)).statusCode,400);
});

test('旧局域网设置可独立补发 API Key，服务重启后继续使用且原网页访问码不变',async t=>{
  const address='10.1.1.23';
  const hash='1'.repeat(64);
  let state={lan:{address,hash},channels:[]};
  async function instance(){
    const app=Fastify();t.after(()=>app.close());
    const lan=installLan(app,{loadConfig:()=>state,saveConfig:v=>state=v,interfaces:()=>[{address}]});
    t.mock.method(app.server,'address',()=>({port:5678,address:'0.0.0.0'}));
    await lan.start();
    return {app,lan};
  }
  const {app}=await instance();
  assert.equal((await app.inject('/api/access/settings')).json().apiMode,'missing');
  const res=await app.inject({url:'/api/access/settings',method:'PUT',payload:{enabled:true,address,rotateApi:true}});
  const issued=res.json();
  assert.equal(issued.apiMode,'generated');
  assert.equal(issued.code,null);
  assert.equal(state.lan.hash,hash);
  const second=await instance();
  assert.equal(second.lan.apiAccess({ip:'10.1.1.5',raw:{socket:{localAddress:address}},headers:{authorization:'Bearer '+issued.apiKey}}),null);
  assert.equal((await second.app.inject('/api/access/settings')).json().apiKey,undefined);
});

test('llama-server 读取槽位保留代理路径，不包含其他服务配置',async t=>{
  let payload={total_slots:64,default_generation_settings:{n_ctx:1024},path:'unused'};
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,'http://runtime/llama/props');
    assert.equal(options.redirect,'error');
    return Response.json(payload);
  });
  const ch={baseUrl:'http://runtime/llama/v1/'};
  assert.deepEqual(await readServerSlots(ch),{ok:true,slots:64,context:1024});
  payload={total_slots:128};
  assert.deepEqual(await readServerSlots(ch),{ok:true,slots:128,context:null});
  payload={total_slots:-1};
  assert.equal((await readServerSlots(ch)).ok,false);
});

test('Public API requires a bearer key off-device and compares configured keys',()=>{
  assert.equal(isLoopbackAddress('127.0.0.1'),true);
  assert.equal(isLoopbackAddress('::1'),true);
  assert.equal(isLoopbackAddress('::ffff:127.0.0.1'),true);
  assert.equal(isLoopbackAddress('192.168.1.20'),false);
  assert.equal(checkApiAccess({remote:false,secret:''}),null);
  assert.match(checkApiAccess({remote:true,secret:''}).message,/XIAOYU_API_KEY/);
  assert.equal(checkApiAccess({remote:true,secret:'too-short',authorization:'Bearer too-short'}).status,503);
  const secret='long-test-secret-0123456789012345';
  assert.equal(checkApiAccess({remote:true,secret,authorization:'Bearer '+secret}),null);
  assert.equal(checkApiAccess({remote:false,secret,authorization:'Bearer wrong-key'}).status,401);
});

test('OpenAPI document describes chat completion, single rewrite, batch, and optional bearer security',()=>{
  assert.equal(openApiDocument.openapi,'3.1.0');
  assert.ok(openApiDocument.paths['/v1/models']);
  assert.ok(openApiDocument.paths['/v1/chat/completions']);
  assert.ok(openApiDocument.paths['/api/v1/rewrite']);
  assert.ok(openApiDocument.paths['/api/v1/rewrite/batch']);
  assert.deepEqual(openApiDocument.paths['/v1/chat/completions'].post.security,[{}, {bearerApiKey:[]}]);
  assert.equal(openApiDocument.components.schemas.RewriteBatchRequest.properties.items.maxItems,50);
});
