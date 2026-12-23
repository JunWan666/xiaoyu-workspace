import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkApiAccess,isLoopbackAddress} from '../server/core/api-access.js';
import {openApiDocument} from '../server/core/openapi.js';
import Fastify from 'fastify';
import {mkdtempSync,rmSync,existsSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {availableAddresses,installLan} from '../server/core/lan.js';
import {readServerSlots} from '../server/core/llm.js';

// 从正式入口注册路由，临时目录隔离文档和渠道。使用 Fastify 注入连接地址，不对外监听。
test('可信局域网开关对工作台与外部接口使用同一来源边界',async t=>{
  const home=mkdtempSync(join(tmpdir(),'xiaoyu-access-'));
  const variables=['XIAOYU_HOME','XIAOYU_TRUST_LAN','XIAOYU_API_KEY','XIAOYU_LAN_CODE','XIAOYU_SETUP_CODE','XIAOYU_PUBLIC_URL'];
  const previous=variables.map(name=>[name,process.env[name]]);
  t.after(()=>{
    for(const [name,value] of previous){
      if(value===undefined)delete process.env[name];else process.env[name]=value;
    }
    rmSync(home,{recursive:true,force:true});
  });
  process.env.XIAOYU_HOME=home;
  const key='test-only-api-key-for-lan-checks-12345';
  const host='desk.home:5678';
  const privateIP='192.168.10.11';
  const publicIP='203.0.113.7';
  let instance=0;
  async function create(t,flag,{secret='',code='',bind='0.0.0.0',setup='',publicUrl=''}={}){
    if(flag===undefined)delete process.env.XIAOYU_TRUST_LAN;
    else process.env.XIAOYU_TRUST_LAN=flag;
    process.env.XIAOYU_API_KEY=secret;
    process.env.XIAOYU_LAN_CODE=code;
    process.env.XIAOYU_SETUP_CODE=setup;
    process.env.XIAOYU_PUBLIC_URL=publicUrl;
    const {app,lan}=await import('../server/index.js?access='+ ++instance);
    t.after(()=>app.close());
    t.mock.method(app.server,'address',()=>({port:5678,address:bind}));
    await lan.start();
    return (url,{ip=privateIP,method='GET',headers={},payload}={})=>app.inject({
      url,method,remoteAddress:ip,headers:{host,...headers},payload,
    });
  }
  const bearer={authorization:'Bearer '+key};
  const owner={local:true,enabled:true,authenticated:true};
  const checkSpec=async(call,required)=>{
    const spec=(await call('/openapi.json')).json();
    assert.equal(spec.servers[0].url,'http://'+host);
    for(const methods of Object.values(spec.paths)){
      for(const operation of Object.values(methods)){
        assert.deepEqual(operation.security,required?[{bearerApiKey:[]}]:[]);
      }
    }
  };
  await t.test('未设置、空值和非白名单值仍要求授权',async t=>{
    for(const flag of [undefined,'','0','no','yes','false','on','true1','  01 ']){
      const call=await create(t,flag);
      const access=await call('/api/access',{headers:{'x-forwarded-for':'127.0.0.1'}});
      assert.deepEqual(access.json(),{local:false,enabled:false,authenticated:false});
      assert.equal((await call('/api/channels')).statusCode,403);
      assert.equal((await call('/v1/models')).statusCode,503);
      assert.equal((await call('/api/access',{ip:'127.0.0.1',headers:{host:'127.0.0.1:5678'}})).json().local,true);
      await checkSpec(call,true);
    }
    const call=await create(t,'off',{secret:key});
    assert.equal((await call('/v1/models',{headers:bearer})).statusCode,200);
    assert.equal((await call('/v1/models',{ip:publicIP,headers:bearer})).statusCode,403);
  });
  await t.test('只绑定回环时拒绝启动，开关优先于网页登录码，支持多种内网地址',async t=>{
    for(const bind of ['127.0.0.1','::1','::ffff:127.0.0.1']){
      await assert.rejects(create(t,'true',{bind}),/XIAOYU_TRUST_LAN.*HOST/);
    }
    const call=await create(t,' TrUe ',{code:'unused'});
    for(const ip of ['10.2.3.4','172.16.0.1','172.31.255.254',privateIP,'::ffff:192.168.1.20','127.0.0.1','::1']){
      const res=await call('/api/access',{ip,headers:{'x-forwarded-for':publicIP}});
      assert.deepEqual(res.json(),owner);
      assert.equal((await call('/v1/models',{ip})).statusCode,200);
    }
    assert.deepEqual((await call('/api/access',{headers:{host:'192.168.10.32:5678'}})).json(),owner);
    const settings=(await call('/api/access/settings')).json();
    assert.equal(settings.trustLan,true);
    assert.equal(settings.enabled,true);
    assert.equal(settings.managed,true);
    assert.equal(settings.apiMode,'trusted');
    assert.equal((await call('/api/access/settings',{method:'PUT',payload:{enabled:false}})).statusCode,409);
    assert.equal((await call('/api/access/login',{method:'POST',payload:{code:'unused'}})).statusCode,401);
    assert.ok(!existsSync(join(home,'data','lan-api.key')));
    await checkSpec(call,false);
  });
  await t.test('免密管理渠道、探活、文档操作与改写，跨站写入被拒绝',async t=>{
    const call=await create(t,' 1 ');
    t.mock.method(globalThis,'fetch',async(url,options)=>{
      assert.equal(new URL(url).hostname,'mock.service');
      if(url.endsWith('/props'))return Response.json({total_slots:8});
      const body=JSON.parse(options.body);
      if(!body.stream)return Response.json({choices:[{message:{content:'OK'}}]});
      const content=body.messages.at(-1).content;
      return new Response('data: '+JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
    });
    const write=(url,payload,method='POST')=>call(url,{method,payload,headers:{origin:'http://'+host}});
    const channel={name:'测试渠道',baseUrl:'http://mock.service/v1',purpose:'rewrite',model:'demo',maxConcurrency:4};
    for(const headers of [{origin:'https://other.example'},{'sec-fetch-site':'cross-site'}]){
      assert.equal((await call('/api/channels',{method:'POST',payload:channel,headers})).statusCode,403);
      assert.equal((await call('/api/v1/rewrite',{method:'POST',payload:{text:'测试'},headers})).statusCode,403);
    }
    const created=await write('/api/channels',channel);
    assert.equal(created.statusCode,200);
    const id=created.json().id;
    assert.equal((await call('/api/channels')).json()[0].id,id);
    assert.equal((await write('/api/channels/'+id,{maxConcurrency:8},'PUT')).json().maxConcurrency,8);
    assert.equal((await write('/api/channels/slots',channel)).json().slots,8);
    assert.equal((await write('/api/channels/test',channel)).json().ok,true);
    const models=await call('/v1/models');
    assert.equal(models.json().data[0].id,'rewrite');
    assert.equal(models.headers['access-control-allow-origin'],undefined);
    const text='在浏览器里打开工作台，检查当前渠道状态。';
    assert.equal((await write('/api/v1/rewrite',{text})).json().text,text);
    assert.equal((await write('/api/v1/rewrite/batch',{items:[{text}]})).json().results[0].ok,true);
    assert.equal((await write('/v1/chat/completions',{model:'rewrite',messages:[{role:'user',content:text}]})).json().object,'chat.completion');
    const doc=(await write('/api/docs',{text})).json();
    assert.equal((await write('/api/docs/'+doc.id,{title:'新名称'},'PATCH')).json().title,'新名称');
    assert.equal((await call('/api/docs/'+doc.id,{method:'DELETE'})).statusCode,200);
    assert.equal((await call('/api/channels/'+id,{method:'DELETE'})).statusCode,200);
  });
  await t.test('两个批量请求同时提交时各自逐篇执行，共享渠道排队并返回独立速度',async t=>{
    const call=await create(t,'true');
    const post=(path,payload)=>call(path,{method:'POST',payload});
    const channel=(await post('/api/channels',{name:'批量测试',baseUrl:'http://batch.test/v1',model:'test',purpose:'rewrite',maxConcurrency:2})).json();
    const trace=[],finished=new Map();
    const {promise,resolve}=Promise.withResolvers();
    let active=0,peak=0;
    t.mock.method(globalThis,'fetch',async(url,options)=>{
      const body=JSON.parse(options.body);
      const text=body.messages.at(-1).content;
      const id=text.slice(0,2);
      trace.push({id,prior:finished.get(id[0]+'甲')||0});
      peak=Math.max(peak,++active);
      await promise;
      await new Promise(r=>setTimeout(r,12));
      active--;
      finished.set(id,(finished.get(id)||0)+1);
      const frames=[{choices:[{delta:{content:text},finish_reason:'stop'}]},{usage:{completion_tokens:10},choices:[]}];
      return new Response(frames.map(f=>'data: '+JSON.stringify(f)+'\n\n').join('')+'data: [DONE]\n\n');
    });
    const path='/api/v1/rewrite/batch';
    const batch=group=>post(path,{items:['甲','乙'].map(name=>({
      id:group+name,format:'text',text:Array.from({length:5},(_,i)=>group+name+'第'+i+'段需要逐条核对这些内容。').join('\n')
    }))});
    const status=async()=>(await call('/api/channels/status')).json();
    const jobs=Promise.all([batch('一'),batch('二')]);
    try{
      let state;
      for(let i=0;i<100;i++){
        state=await status();
        if(state.rewrite.waiting===2)break;
        await new Promise(r=>setTimeout(r,5));
      }
      assert.deepEqual(state.rewrite,{active:2,capacity:2,waiting:2});
      assert.deepEqual(state.batches,{active:2,pending:2});
      assert.equal(state.articles.api,2);
    }finally{resolve();}
    for(const result of await jobs){
      const items=result.json().results;
      assert.equal(items.length,2);
      for(const row of items){
        assert.ok(row.ok);
        assert.equal(row.result.speed.output_tokens,50);
        assert.equal(row.result.speed.estimated,false);
        assert.ok(row.result.speed.tokens_per_second>0);
      }
    }
    assert.equal(trace.length,20);
    assert.equal(peak,2);
    assert.ok(trace.filter(x=>x.id.endsWith('乙')).every(x=>x.prior===5));
    const state=await status();
    assert.deepEqual(state.batches,{active:0,pending:0});
    assert.equal(state.rewrite.waiting,0);
    assert.equal(state.rewrite.active,0);
    assert.ok(state.rewriteSpeed.tokensPerSecond>0);
    assert.equal(state.rewriteSpeed.estimated,false);
    assert.equal((await post(path,{items:Array.from({length:51},()=>({text:'a'}))})).statusCode,400);
    await call('/api/channels/'+channel.id,{method:'DELETE'});
  });
  await t.test('批量同步返回，100 篇整批拒绝，开启历史后第一篇可在第二篇结束前查到',async t=>{
    const call=await create(t,'true');
    const post=(path,payload)=>call(path,{method:'POST',payload});
    const channel=(await post('/api/channels',{name:'历史验证',baseUrl:'http://batch.test/v1',model:'test',purpose:'rewrite',maxConcurrency:1})).json();
    const second=Promise.withResolvers(),release=Promise.withResolvers();
    let returned=false,calls=0;
    t.mock.method(globalThis,'fetch',async(url,options)=>{
      const content=JSON.parse(options.body).messages.at(-1).content;
      if(++calls===2){
        second.resolve();
        await release.promise;
      }
      return new Response('data: '+JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
    });
    const path='/api/v1/rewrite/batch';
    const items=Array.from({length:100},(_,i)=>({id:'doc-'+i,title:'批次校验'+i,text:'第'+i+'篇文章需要按输入顺序处理。'}));
    const history=async()=>(await call('/api/docs')).json().filter(d=>d.title.startsWith('批次校验'));
    try{
      assert.equal((await post(path,{items})).statusCode,400);
      assert.equal(calls,0);
      const job=post(path,{saveToHistory:true,items:items.slice(0,2)}).then(res=>{returned=true;return res.json();});
      try{
        await Promise.race([second.promise,job]);
        assert.equal(returned,false);
        assert.deepEqual((await history()).map(d=>d.title),['批次校验0']);
        assert.equal(returned,false);
      }finally{release.resolve();}
      const {results}=await job;
      assert.deepEqual(results.map(r=>[r.id,r.index,r.ok]),[['doc-0',0,true],['doc-1',1,true]]);
      assert.ok(results.every(r=>r.result.document_id&&r.result.version_id));
      assert.equal((await history()).length,2);
    }finally{
      await call('/api/channels/'+channel.id,{method:'DELETE'});
      for(const doc of await history())await call('/api/docs/'+doc.id,{method:'DELETE'});
    }
  });
  await t.test('显式 API 密钥优先，管理界面仍免登录，公网及非私有 IPv4 始终拒绝',async t=>{
    for(const secret of ['',key]){
      const call=await create(t,'true',{secret});
      assert.deepEqual((await call('/api/access')).json(),owner);
      assert.equal((await call('/api/channels')).statusCode,200);
      assert.equal((await call('/api/access/settings')).json().apiMode,secret?'environment':'trusted');
      await checkSpec(call,!!secret);
      if(secret){
        for(const ip of [privateIP,'::1']){
          assert.equal((await call('/v1/models',{ip})).statusCode,401);
          assert.equal((await call('/v1/models',{ip,headers:{authorization:'Bearer wrong'}})).statusCode,401);
          assert.equal((await call('/v1/models',{ip,headers:bearer})).statusCode,200);
          assert.equal((await call('/api/v1/rewrite',{ip,method:'POST',payload:{text:'测试'}})).statusCode,401);
        }
      }
      for(const ip of [publicIP,'::ffff:203.0.113.7','172.32.0.1','100.64.0.1','169.254.1.1','fd00::1','2001:db8::1']){
        const headers={...bearer,'x-forwarded-for':privateIP,host:'127.0.0.1:5678'};
        for(const url of ['/','/api/access','/api/channels','/api/access/settings','/v1/models','/openapi.json']){
          assert.equal((await call(url,{ip,headers})).statusCode,403,ip+' '+url);
        }
        assert.equal((await call('/api/v1/rewrite',{ip,headers,method:'POST',payload:{text:'测试'}})).statusCode,403);
      }
    }
  });
  await t.test('管理员初始化、穿透域名、会话与 API 独立鉴权、持久化和关闭恢复',async t=>{
    const setup='temporary-setup-code-for-tests';
    const publicUrl='https://desk.example.org';
    const credentials={username:'编辑',password:'only for test 2468'};
    const config=()=>readFileSync(join(home,'config.json'),'utf8');
    let call=await create(t,'true',{setup,publicUrl});
    const post=(path,payload,headers={})=>call('/api/access/'+path,{method:'POST',payload,headers:{origin:publicUrl,...headers}});
    const update=(payload,cookie)=>call('/api/access/auth',{method:'PUT',payload,headers:{origin:publicUrl,cookie}});
    const cookie=res=>res.headers['set-cookie'].split(';')[0];
    const apiHeaders=token=>({authorization:'Bearer '+token});
    const access=(await call('/api/access')).json();
    assert.ok(access.setupRequired&&access.loginRequired&&!access.authenticated);
    for(const url of ['/api/channels','/api/docs','/api/genres','/api/access/auth','/api/access/settings','/openapi.json','/v1/models']){
      assert.equal((await call(url)).statusCode,401,url);
    }
    assert.equal((await post('setup',{...credentials,setupCode:'incorrect'})).statusCode,401);
    assert.equal((await post('setup',{...credentials,setupCode:setup,password:'short'})).statusCode,400);
    assert.equal((await post('setup',{...credentials,setupCode:setup},{origin:'https://another.example'})).statusCode,403);
    const res=await post('setup',{...credentials,setupCode:setup});
    assert.equal(res.statusCode,200,res.body);
    const session=cookie(res);
    assert.match(res.headers['set-cookie'],/HttpOnly; SameSite=Strict; Max-Age=43200; Secure/);
    const apiKey=res.json().apiKey;
    assert.ok(apiKey.length>=32);
    for(const value of [credentials.password,setup,apiKey,session])assert.ok(!config().includes(value));
    const auth={cookie:session};
    const copy=(pw,sessionId,extra={})=>update({action:'copy',currentPassword:pw,...extra},sessionId);
    const copyHeaders={method:'PUT',payload:{action:'copy',currentPassword:credentials.password}};
    assert.equal((await call('/api/access/auth',{...copyHeaders,headers:apiHeaders(apiKey)})).statusCode,401);
    assert.equal((await call('/api/access/auth',{...copyHeaders,headers:{...auth,origin:'https://another.example'}})).statusCode,403);
    assert.equal((await copy('wrong-password',session)).statusCode,401);
    const copied=await copy(credentials.password,session);
    assert.equal(copied.statusCode,200);
    assert.equal(copied.headers['cache-control'],'no-store');
    assert.equal(copied.json().apiKey,apiKey);
    const security=(await call('/api/access/auth',{headers:auth})).json();
    assert.equal(security.apiKeyCopyable,true);
    assert.equal(security.encryptedKey,undefined);
    assert.equal(security.apiKey,undefined);
    assert.ok(JSON.parse(config()).auth.encryptedKey);
    assert.equal((await copy('',session)).statusCode,401);
    assert.equal((await post('setup',{...credentials,setupCode:setup},auth)).statusCode,409);
    assert.equal((await call('/api/access',{headers:auth})).json().local,true);
    assert.equal((await call('/api/channels',{headers:auth})).statusCode,200);
    assert.equal((await call('/api/channels',{headers:apiHeaders(apiKey)})).statusCode,401);
    const webPath='/api/batch/tasks',apiPath='/api/v1/rewrite/tasks';
    const submit={method:'POST',payload:{items:[{id:'sample',text:''}]}};
    assert.equal((await call(webPath,{...submit,headers:apiHeaders(apiKey)})).statusCode,401);
    assert.equal((await call(webPath,{...submit,headers:{...auth,origin:'https://another.example'}})).statusCode,403);
    const web=await call(webPath,{...submit,headers:{...auth,origin:publicUrl}});
    assert.equal(web.statusCode,202);
    const tid=web.json().task_id,articlePath='/items/'+web.json().items[0].item_task_id;
    const manager='/api/admin/tasks';
    const apiBatch=await call(apiPath,{...submit,headers:apiHeaders(apiKey)});
    assert.equal(apiBatch.statusCode,202);
    const apiId=apiBatch.json().task_id;
    for(const [suffix,method] of [['','GET'],['/'+tid,'GET'],['/'+tid+'/items/0','GET'],['/'+tid+'/results','GET'],['/'+tid+'/retry','POST'],['/'+tid+'/cancel','POST'],['/remove','POST']]){
      const payload=method==='POST'?{ids:[tid]}:undefined;
      assert.equal((await call(manager+suffix,{headers:apiHeaders(apiKey),method,payload})).statusCode,401);
      assert.equal((await call(manager+suffix,{headers:{...auth,origin:'https://another.example'},method,payload})).statusCode,403);
    }
    const adminList=await call(manager,{headers:auth});
    assert.equal(adminList.statusCode,200);
    assert.equal(adminList.headers['cache-control'],'no-store');
    assert.ok(adminList.json().tasks.some(t=>t.source==='web'&&t.task_id===tid));
    assert.ok(adminList.json().tasks.some(t=>t.source==='api'&&t.task_id===apiId));
    for(const word of ['owner','reader','fingerprint',apiKey])assert.ok(!adminList.body.includes(word));
    assert.equal((await call(manager+'/'+apiId+'/items/0',{headers:auth})).statusCode,200);
    for(const suffix of ['/'+tid,articlePath,'/'+tid+'/events']){
      assert.equal((await call(webPath+suffix)).statusCode,401);
      assert.equal((await call(apiPath+suffix,{headers:auth})).statusCode,401);
      assert.equal((await call(apiPath+suffix,{headers:apiHeaders(apiKey)})).statusCode,200);
      assert.equal((await call(webPath+suffix,{headers:auth})).statusCode,200);
    }
    assert.ok(!(await call(apiPath,{headers:apiHeaders(apiKey)})).json().tasks.some(task=>task.task_id===tid));
    assert.equal((await call(apiPath+'/'+tid+'/cancel',{method:'POST',headers:apiHeaders(apiKey)})).statusCode,404);
    assert.equal((await call('/api/access/settings',{headers:auth})).json().loginRequired,true);
    assert.equal((await call('/api/config',{headers:auth})).json().auth,undefined);
    assert.equal((await call('/api/access/auth',{headers:auth})).json().apiHash,undefined);
    assert.equal((await call('/api/access/auth',{headers:auth})).json().passwordHash,undefined);
    assert.equal((await call('/api/channels',{ip:publicIP,headers:{...auth,'x-forwarded-for':privateIP}})).statusCode,403);
    for(const ip of [privateIP,'127.0.0.1','::1']){
      assert.equal((await call('/api/docs',{ip})).statusCode,401);
      assert.equal((await call('/v1/models',{ip,headers:auth})).statusCode,401);
      assert.equal((await call('/v1/models',{ip,headers:apiHeaders(apiKey)})).statusCode,200);
      for(const path of ['/v1/chat/completions','/api/v1/rewrite','/api/v1/rewrite/batch']){
        assert.equal((await call(path,{ip,method:'POST',payload:{},headers:auth})).statusCode,401);
      }
    }
    for(const headers of [auth,apiHeaders(apiKey)]){
      const spec=(await call('/openapi.json',{headers})).json();
      assert.equal(spec.servers[0].url,'/');
      assert.deepEqual(spec.paths['/v1/models'].get.security,[{bearerApiKey:[]}]);
    }
    const second=await post('login',credentials,{origin:'https://'+host});
    assert.equal(second.statusCode,200);
    assert.equal((await post('login',{code:'unused'})).statusCode,401);
    assert.equal((await update({action:'disable',currentPassword:'wrong'},session)).statusCode,401);
    const next={username:'管理员',password:'new password for tests'};
    const edit=await update({action:'edit',currentPassword:credentials.password,...next},session);
    assert.equal(edit.statusCode,200);
    for(const old of [session,cookie(second)]){
      assert.equal((await call('/api/docs',{headers:{cookie:old}})).statusCode,401);
    }
    assert.equal((await post('login',credentials)).statusCode,401);
    assert.equal((await call('/v1/models',{headers:apiHeaders(apiKey)})).statusCode,200);
    const currentPassword=next.password;
    assert.equal((await copy(credentials.password,cookie(edit))).statusCode,401);
    assert.equal((await copy(currentPassword,cookie(edit))).json().apiKey,apiKey);
    assert.ok(!config().includes(apiKey));
    const rotate=await update({action:'rotate',currentPassword},cookie(edit));
    const fresh=rotate.json().apiKey;
    assert.ok(fresh&&fresh!==apiKey);
    assert.equal((await call(apiPath+articlePath,{headers:apiHeaders(fresh)})).statusCode,404);
    assert.equal((await call(webPath+articlePath,{headers:{cookie:cookie(edit)}})).statusCode,200);
    assert.equal((await copy(currentPassword,cookie(edit))).json().apiKey,fresh);
    assert.equal((await call('/v1/models',{headers:apiHeaders(apiKey)})).statusCode,401);
    assert.equal((await call('/v1/models',{headers:apiHeaders(fresh)})).statusCode,200);
    assert.equal((await post('logout',{},{cookie:cookie(edit)})).statusCode,200);
    assert.equal((await call('/api/docs',{headers:{cookie:cookie(edit)}})).statusCode,401);
    assert.equal((await copy(currentPassword,cookie(edit))).statusCode,401);
    call=await create(t,'true',{publicUrl});
    const restored=cookie(await post('login',next));
    assert.equal((await copy(currentPassword,restored)).json().apiKey,fresh);
    const old=JSON.parse(config());
    delete old.auth.encryptedKey;
    writeFileSync(join(home,'config.json'),JSON.stringify(old));
    call=await create(t,'true',{publicUrl});
    const legacy=cookie(await post('login',next));
    assert.equal((await copy(currentPassword,legacy)).statusCode,409);
    assert.equal((await copy(currentPassword,legacy,{existingKey:apiKey})).statusCode,400);
    assert.equal((await call('/v1/models',{headers:apiHeaders(fresh)})).statusCode,200);
    assert.equal((await copy(currentPassword,legacy,{existingKey:fresh})).json().apiKey,fresh);
    assert.equal((await copy(currentPassword,legacy)).json().apiKey,fresh);
    assert.ok(!config().includes(fresh));
    assert.ok(JSON.parse(config()).auth.encryptedKey);
    call=await create(t,'true',{setup,publicUrl,secret:key});
    assert.equal((await call('/api/access')).json().setupRequired,false);
    assert.equal((await call('/v1/models',{headers:apiHeaders(fresh)})).statusCode,401);
    assert.equal((await call('/v1/models',{headers:bearer})).statusCode,200);
    const again=cookie(await post('login',next));
    assert.equal((await copy(currentPassword,again)).statusCode,409);
    assert.equal((await update({action:'rotate',currentPassword},again)).statusCode,409);
    assert.equal((await update({action:'disable',currentPassword},again)).statusCode,200);
    assert.equal(JSON.parse(config()).auth.encryptedKey,undefined);
    // 关闭登录后穿透域名不再是有效来源。即便是本机同源，也不能复制。
    assert.equal((await copy(currentPassword,again)).statusCode,403);
    assert.equal((await call('/api/access/auth',{...copyHeaders,headers:{origin:'http://'+host}})).statusCode,409);
    assert.deepEqual((await call('/api/access')).json(),owner);
    assert.equal((await call('/v1/models')).statusCode,401);
    call=await create(t,'true',{publicUrl});
    assert.equal((await call('/v1/models')).statusCode,200);
    const enable=pw=>call('/api/access/auth',{method:'PUT',payload:{action:'enable',currentPassword:pw}});
    assert.equal((await enable('wrong')).statusCode,401);
    const enabled=await enable(currentPassword);
    assert.equal(enabled.statusCode,200);
    assert.notEqual(enabled.json().apiKey,fresh);
    assert.equal((await call('/v1/models',{headers:apiHeaders(fresh)})).statusCode,401);
    for(let i=0;i<6;i++)assert.equal((await post('login',{username:'编辑',password:'wrong'})).statusCode,401);
    assert.equal((await post('login',next)).statusCode,429);
  });
  await t.test('开启登录后单独开关局域网，重启保留访问范围，回环正常且密钥不变',async t=>{
    const credentials={username:'管理员',password:'new password for tests'};
    let call=await create(t,'true');
    const ip='127.0.0.1';
    const login=async()=>{
      const result=await call('/api/access/login',{method:'POST',ip,payload:credentials});
      assert.equal(result.statusCode,200);
      return {cookie:result.headers['set-cookie'].split(';')[0]};
    };
    let headers=await login();
    const read=async()=>(await call('/api/access/settings',{ip,headers})).json();
    const change=(enabled,extra={})=>call('/api/access/settings',{ip,method:'PUT',headers,payload:{enabled,...extra}});
    const state=await read();
    assert.equal(state.enabled,true);
    assert.equal(state.managed,false);
    assert.equal(state.selectable,false);
    assert.equal((await call('/api/access/settings',{ip,method:'PUT',payload:{enabled:false}})).statusCode,401);
    assert.equal((await change(true,{rotate:true})).statusCode,400);
    assert.equal((await change(true,{rotateApi:true})).statusCode,400);
    const rotated=await call('/api/access/auth',{ip,method:'PUT',headers,payload:{action:'rotate',currentPassword:credentials.password}});
    const bearer={authorization:'Bearer '+rotated.json().apiKey};
    assert.equal((await call('/v1/models',{headers:bearer})).statusCode,200);
    const off=await change(false);
    assert.equal(off.statusCode,200);
    assert.equal(off.json().enabled,false);
    assert.equal(off.json().loginRequired,true);
    assert.equal((await call('/api/channels',{ip,headers})).statusCode,200);
    assert.equal((await call('/v1/models',{ip,headers:bearer})).statusCode,200);
    assert.equal((await call('/v1/models',{ip})).statusCode,401);
    for(const url of ['/','/settings/network','/api/access','/api/channels','/v1/models','/openapi.json']){
      assert.equal((await call(url,{headers:{...headers,...bearer,'x-forwarded-for':ip}})).statusCode,403,url);
    }
    assert.equal((await call('/api/v1/rewrite',{method:'POST',headers:bearer,payload:{text:'测试'}})).statusCode,403);
    assert.equal((await call('/api/access/login',{method:'POST',payload:credentials})).statusCode,403);
    call=await create(t,'true');
    headers=await login();
    assert.equal((await read()).enabled,false);
    assert.equal((await call('/v1/models',{headers:bearer})).statusCode,403);
    const on=(await change(true)).json();
    assert.equal(on.enabled,true);
    assert.equal(on.code,undefined);
    assert.equal(on.apiKey,undefined);
    assert.equal((await call('/api/channels')).statusCode,401);
    assert.equal((await call('/v1/models')).statusCode,401);
    assert.equal((await call('/v1/models',{headers:bearer})).statusCode,200);
    assert.equal((await call('/v1/models',{ip:publicIP,headers:bearer})).statusCode,403);
    const lanLogin=await call('/api/access/login',{method:'POST',payload:credentials});
    assert.equal(lanLogin.statusCode,200);
    const remote={cookie:lanLogin.headers['set-cookie'].split(';')[0]};
    assert.equal((await call('/api/access/settings',{headers:remote})).json().remote,true);
    assert.equal((await call('/api/access/settings',{method:'PUT',headers:remote,payload:{enabled:false}})).statusCode,200);
    assert.equal((await call('/api/docs',{headers:remote})).statusCode,403);
    call=await create(t,'',{bind:ip});
    headers=await login();
    assert.equal((await read()).selectable,true);
    assert.equal((await read()).enabled,false);
    assert.equal((await change(true,{address:'0.0.0.0'})).statusCode,400);
    assert.equal((await call('/api/docs',{headers})).statusCode,403);
  });
});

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
  app.get('/api/admin/tasks',async()=>({}));
  app.post('/api/admin/tasks/remove',async()=>({}));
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
  assert.equal((await call('GET','/api/admin/tasks',cookie)).statusCode,403);
  assert.equal((await call('POST','/api/admin/tasks/remove',cookie,{})).statusCode,403);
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
