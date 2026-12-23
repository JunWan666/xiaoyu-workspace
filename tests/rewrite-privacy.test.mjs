import {test} from 'node:test';
import assert from 'node:assert/strict';
import {publicRewriteRecord,sharedChannels} from '../server/core/rewrite-privacy.js';
import {migrateSegmentPreferences} from '../web/src/migrateWorkspace.js';
import {openApiDocument} from '../server/core/openapi.js';
import {chatStream} from '../server/core/llm.js';

test('改写部署名称不进入共享列表、记录和节点明细，通用渠道仍可选择',()=>{
  const service={id:'internal-id',purpose:'rewrite',model:'internal-backend',name:'internal-node',
    baseUrl:'http://internal-host/v1',apiKey:'internal-value',enabled:true,maxConcurrency:4};
  const shared=sharedChannels([service,{...service,enabled:false},
    {id:'general',purpose:'general',model:'editor',name:'校对',enabled:true}]);
  assert.deepEqual(shared.map(c=>c.model),['rewrite','editor']);
  const request={channelId:service.id,channelName:service.name,elapsedMs:98};
  const record={...request,model:service.model,template:{id:'internal',name:'internal-template'},
    internal:{strength:7,fixedPrompt:true},editReview:{unit:'internal-title'},
    timing:{requests:[request,{...request,channelId:'internal-other'},request]}};
  const view=publicRewriteRecord(record);
  assert.doesNotMatch(JSON.stringify({shared,view}),/internal/);
  assert.equal(view.segmented.strength,7);
  assert.equal(view.model,'rewrite');
  assert.deepEqual(view.timing.requests.map(r=>r.channelName),['节点 1','节点 2','节点 1']);
  assert.equal(view.timing.requests[0].elapsedMs,98);
  assert.deepEqual(publicRewriteRecord(view),view);
  assert.equal(record.model,service.model);
  assert.equal(record.internal.strength,7);
});

test('旧草稿按参数结构迁移强度和开关，保留原稿，不沿用部署标识',()=>{
  const old={draft:'保留我的草稿',channelId:'internal-id',managedName:'internal-title',
    customEnabled:true,customFixedPrompt:false,customStrength:9,customSafeFallback:true};
  assert.deepEqual(migrateSegmentPreferences(old),{draft:old.draft,segmentEnabled:true,segmentFixedPrompt:false,segmentStrength:9,segmentSafeFallback:true});
  const settings=openApiDocument.components.schemas.RewriteSettings.properties;
  assert.equal(settings.segmentStrength.maximum,10);
  assert.equal(settings.segmented.type,'boolean');
  assert.equal(openApiDocument.components.schemas.RewriteRequest.properties.model.default,'rewrite');
});

test('不直接转发上游报错中的内部地址和部署名称',async t=>{
  t.mock.method(globalThis,'fetch',async()=>new Response('data: {"error":{"message":"internal-backend failure"}}\n\n'));
  await assert.rejects(chatStream({baseUrl:'http://runtime',model:'internal-backend'},[],()=>{}),e=>
    !e.message.includes('internal-backend')&&e.message.includes('模型服务生成失败'));
});
