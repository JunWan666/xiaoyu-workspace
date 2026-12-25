import { writingInstructions,writingOptions } from '../shared/writing-options.js';
import { formatModes,formatRules } from '../shared/format-options.js';
import {normalizeChannel,normalizeDefaults,groupChannels,selectGroup,creationConcurrency,rewriteAlias} from '../shared/channels.js';
import {sharedChannels} from './core/rewrite-privacy.js';
import {router} from './core/router.js';
import {monitorOutput} from './core/throughput.js';
import {RewriteTasks} from './core/rewrite-tasks.js';
import {proofread,rephraseIssue} from './core/proofread.js';
// index.js — Fastify 服务端：API + SSE 改写流 + 静态 SPA（web/dist）
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DOCS_DIR, loadConfig, saveConfig, managedLanKey, getChannel, listDocs, getDoc, saveDoc, createDoc, addVersion, getVersion, newId } from './store.js';
import { plainText, scoreBand, validShares } from '../shared/text.js';
import { scan } from './core/scan.js';
import { detectGenre, resolveWritingType } from './core/genre.js';
import { segmentMessages } from './core/segment-rewrite.js';
import { adviseSegments,reviewSegments,repairSegments } from './core/segment-advisor.js';
import { isRewriteChannel, segmentLevels, segmentParams, segmentDefault, levels, defaultLevel, compactProse, supportsOutline, batchLimit, isDeepSeek, segmentChecks } from '../shared/rewrite.js';
import { buildMessages } from './core/humanize.js';
import { validateReport, reportRanges } from '../shared/detection-report.js';
import { prepareReview, decideParagraph, suggestParagraph } from './core/paragraph-review.js';
import { rewriteMarkdown } from './core/markdown.js';
import { createEditReview, reviewWhole } from './core/edit-review.js';
import { reviewVersion } from './core/review.js';
import { PRESETS, resolvePrompt } from './core/prompts.js';
import { listChannelModels, testChannel, chatStream, readServerSlots } from './core/llm.js';
import { installLan } from './core/lan.js';
import { openApiDocument } from './core/openapi.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'web', 'dist');

const app = Fastify({ logger: false, trustProxy:false, bodyLimit: 20 * 1024 * 1024 });
const lan=installLan(app,{loadConfig,saveConfig,managedLanKey,
  trustLan:/^(?:1|true)$/i.test(process.env.XIAOYU_TRUST_LAN?.trim() || ''),
  setupCode:process.env.XIAOYU_SETUP_CODE?.trim(),publicUrl:process.env.XIAOYU_PUBLIC_URL?.trim(),
  envCode:process.env.XIAOYU_LAN_CODE?.trim(),envKey:process.env.XIAOYU_API_KEY?.trim()});

app.addHook('onRequest',async(req,reply)=>{
  if(!/^\/(?:v1|api\/v1)\//.test(req.url))return;
  if(lan.trustLan&&!lan.requiresKey(req))return;
  if(req.url.startsWith('/api/v1/rewrite/tasks')&&lan.anonymousTaskClient(req))return;
  reply.header('access-control-allow-origin','*');
  reply.header('access-control-allow-methods','GET, POST, OPTIONS');
  reply.header('access-control-allow-headers','Authorization, Content-Type');
  reply.header('access-control-max-age','600');
  if(req.method==='OPTIONS')return reply.code(204).send();
});

router.configure(loadConfig().channels);
// 按文章计数，另由 router 统计正在推理、等待的片段。批量只计算当前已开始的一篇。
const articles={api:0,web:0};
const batches={active:0,pending:0};
function unavailable(reply,id){
  return reply.code(409).send({code:'MODEL_INACTIVE',error:'改写渠道未配置、已停用或用途不符，请在渠道管理中选择可用模型。'});
}
const resolveChannel=(cfg,id)=>selectGroup(cfg.channels,'rewrite',id);
function resolveAdvisor(id,thinkingLevel){
  const channel=typeof id==='string' && id && selectGroup(loadConfig().channels,'general',id);
  if(!channel)throw Error('AI 辅助分段需要选择已启用的通用渠道，请在改写参数中重新选择。');
  return {...channel,thinkingLevel};
}

// ---------- 段落级 diff（LCS） ----------
function diffParagraphs(a, b) {
  const paragraphs = text => text.replace(/\r\n?/g, '\n').split(/\n(?:[ \t]*\n)+/);
  const A = paragraphs(a);
  const B = paragraphs(b);
  const m = A.length;
  const n = B.length;
  if (m * n > 12000000) return [{ t: 'del', text: a }, { t: 'add', text: b }];
  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--)
    for (let j = n - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const rows = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (A[i] === B[j]) {
      rows.push({ t: 'same', text: A[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rows.push({ t: 'del', text: A[i] });
      i++;
    } else {
      rows.push({ t: 'add', text: B[j] });
      j++;
    }
  }
  while (i < m) rows.push({ t: 'del', text: A[i++] });
  while (j < n) rows.push({ t: 'add', text: B[j++] });
  return rows;
}

// ---------- config / channels ----------
const publicChannel = ({apiKey,...channel}) => ({...normalizeChannel(channel),hasKey:Boolean(apiKey)});
const publicConfig = cfg => ({ port: cfg.port, channels: cfg.channels.map(publicChannel) });
app.get('/api/config', async () => publicConfig(loadConfig()));
app.put('/api/config', async (req, reply) => {
  const port = req.body?.port;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return reply.code(400).send({ error: '端口无效' });
  return publicConfig(saveConfig({ ...loadConfig(), port }));
});
app.get('/api/presets', async () => PRESETS);
app.get('/api/genres', async () => [
  { id: 'auto', name: '自动判定' },
  { id: 'article', name: '普通文章' },
  { id: 'tutorial', name: '技术教程' },
  { id: 'novel', name: '网文小说' },
  { id: 'essay', name: '散文随笔' },
]);

const openAiError=(reply,status,message,type=status===401?'authentication_error':status===429?'rate_limit_error':'invalid_request_error')=>
  reply.code(status).send({error:{message,type,code:null}});
async function apiGuard(req,reply){
  const failure=lan.apiAccess(req);
  if(failure)return openAiError(reply,failure.status,failure.message,failure.status===503?'service_unavailable_error':undefined);
}
function publicApiChannels(purpose){
  const channels=loadConfig().channels;
  return purpose?groupChannels(channels,purpose):[...groupChannels(channels,'rewrite'),...groupChannels(channels,'general')];
}
function publicApiModel(model,purpose){
  if(typeof model!=='string'||!model.trim())return {error:'model is required',status:400};
  const key=model.trim(),groups=publicApiChannels(purpose);
  const channel=key.toLowerCase()===rewriteAlias?groups.find(g=>g.purpose==='rewrite'):
    groups.find(g=>g.purpose==='general'&&g.members.some(c=>c.id===key))
    ||groups.find(g=>g.routeName===key&&g.isDefault)||groups.find(g=>g.routeName===key);
  return channel?{channel}:{error:'未找到已启用且用途匹配的模型，请在渠道管理中核对用途和模型名称。',status:404};
}
app.get('/openapi.json',async(req,reply)=>{
  const host=req.headers.host;
  const protocol=req.protocol==='https'?'https':'http';
  // 使用站点相对地址，避免 HTTPS 穿透时把密钥发送到后端的 HTTP 地址。
  const server=lan.loginRequired()?'/':host&&/^[a-z0-9.:[\]-]+(?::\d+)?$/i.test(host)?`${protocol}://${host}`:openApiDocument.servers[0].url;
  const required=lan.requiresKey(req);
  const security=required?[{bearerApiKey:[]}]:[];
  const paths=required||lan.trustLan?Object.fromEntries(Object.entries(openApiDocument.paths).map(([path,methods])=>[path,
    Object.fromEntries(Object.entries(methods).map(([method,op])=>[method,{...op,security}]))
  ])):openApiDocument.paths;
  return reply.header('cache-control','no-store').send({...openApiDocument,paths,servers:[{url:server,description:'当前小鱼写作台服务地址'}]});
});

app.get('/v1/models',{preHandler:apiGuard},async()=>({
  object:'list',
  data:[...new Set(publicApiChannels().map(c=>c.routeName).filter(Boolean))].map(id=>({
    id,object:'model',created:0,owned_by:'xiaoyu-workspace',
  })),
}));

function chatRequestError(body){
  if(!body||typeof body!=='object')return '请求体必须是 JSON 对象。';
  if(typeof body.model!=='string'||!body.model.trim())return 'model 是必填项。';
  if(body.stream!=null&&typeof body.stream!=='boolean')return 'stream 必须是布尔值。';
  if(!Array.isArray(body.messages)||!body.messages.length)return 'messages 必须至少包含一条消息。';
  for(const [i,message] of body.messages.entries()){
    if(!message||!['system','developer','user','assistant'].includes(message.role))return `messages[${i}].role 不受支持。`;
    if(typeof message.content!=='string')return `messages[${i}].content 必须是纯文本。`;
  }
  if(body.temperature!=null&&(!Number.isFinite(body.temperature)||body.temperature<0||body.temperature>2))return 'temperature 必须在 0 到 2 之间。';
  if(body.top_p!=null&&(!Number.isFinite(body.top_p)||body.top_p<0||body.top_p>1))return 'top_p 必须在 0 到 1 之间。';
  if(body.max_tokens!=null&&(!Number.isInteger(body.max_tokens)||body.max_tokens<1))return 'max_tokens 必须是正整数。';
  if(body.max_completion_tokens!=null&&(!Number.isInteger(body.max_completion_tokens)||body.max_completion_tokens<1))return 'max_completion_tokens 必须是正整数。';
  for(const key of ['presence_penalty','frequency_penalty'])if(body[key]!=null&&(!Number.isFinite(body[key])||body[key]<-2||body[key]>2))return `${key} 必须在 -2 到 2 之间。`;
  return '';
}
function completionReply(id,model,text,created=Math.floor(Date.now()/1000)){
  return {id,object:'chat.completion',created,model,choices:[{index:0,message:{role:'assistant',content:text},finish_reason:'stop'}]};
}
app.post('/v1/chat/completions',{preHandler:apiGuard},async(req,reply)=>{
  const body=req.body||{},problem=chatRequestError(body);
  if(problem)return openAiError(reply,400,problem);
  const selected=publicApiModel(body.model);
  if(selected.error)return openAiError(reply,selected.status,selected.error);
  const channel=selected.channel,id='chatcmpl-'+randomUUID(),created=Math.floor(Date.now()/1000);
  const requestedLimit=body.max_completion_tokens??body.max_tokens;
  const requestChannel=channel;
  const overrides={};
  if(body.temperature!=null)overrides.temperature=body.temperature;
  if(requestedLimit!=null)overrides.max_tokens=requestedLimit;
  for(const key of ['top_p','presence_penalty','frequency_penalty','seed'])if(Number.isFinite(body[key]))overrides[key]=body[key];
  if(typeof body.stop==='string'||(Array.isArray(body.stop)&&body.stop.every(x=>typeof x==='string')))overrides.stop=body.stop;
  const controller=new AbortController();
  reply.raw.once('close',()=>controller.abort());
  if(body.stream===true){
    reply.hijack();
    reply.raw.writeHead(200,{'content-type':'text/event-stream; charset=utf-8','cache-control':'no-cache','connection':'keep-alive','x-accel-buffering':'no'});
    try{
      await chatStream(requestChannel,body.messages,delta=>reply.raw.write('data: '+JSON.stringify({
        id,object:'chat.completion.chunk',created,model:channel.routeName,
        choices:[{index:0,delta:{content:delta},finish_reason:null}],
      })+'\n\n'),controller.signal,{overrides,sampling:isRewriteChannel(channel)?segmentLevels[segmentDefault-1]:null});
      if(!controller.signal.aborted){
        reply.raw.write('data: '+JSON.stringify({id,object:'chat.completion.chunk',created,model:channel.routeName,choices:[{index:0,delta:{},finish_reason:'stop'}]})+'\n\n');
        reply.raw.end('data: [DONE]\n\n');
      }
    }catch(error){
      if(!controller.signal.aborted){
        reply.raw.write('data: '+JSON.stringify({error:{message:String(error.message||error),type:'server_error',code:null}})+'\n\n');
        reply.raw.end('data: [DONE]\n\n');
      }
    }
    return;
  }
  try{
    const text=await chatStream(requestChannel,body.messages,()=>{},controller.signal,{overrides,sampling:isRewriteChannel(channel)?segmentLevels[segmentDefault-1]:null});
    return completionReply(id,channel.routeName,text,created);
  }catch(error){
    return openAiError(reply,502,String(error.message||error),'server_error');
  }
});

async function rewriteThroughWorkspace(input,defaults={},signal,worker){
  const body=input||{},settings={...(defaults?.settings||{}),...(body.settings||{})};
  const model=body.model??defaults?.model??rewriteAlias;
  const selected=publicApiModel(model,'rewrite');
  if(selected.error)throw Object.assign(new Error(selected.error),{statusCode:selected.status});
  if(typeof body.text!=='string'||!body.text.trim())throw Object.assign(new Error('text 必须是非空字符串。'),{statusCode:400});
  if(!worker?.web&&body.text.length>2_000_000)throw Object.assign(new Error('单篇正文最多 2,000,000 个 UTF-16 字符。'),{statusCode:413});
  const title=typeof body.title==='string'&&body.title.trim()?body.title.trim():`API 改写 ${new Date().toLocaleDateString('sv-SE')}`;
  const mdMode=settings.mdMode==='strip'?'strip':'keep';
  // 使用同一个执行函数，短期 API 请求不创建临时历史，也不缓存流式预览。
  const source={text:body.text,id:newId()};
  const payload={...settings,channelId:rewriteAlias,
    genre:body.genre??settings.genre??'auto',format:body.format??settings.format??'auto',mdMode};
  let webDoc;
  if(worker?.web){
    webDoc=worker.documentId?getDoc(worker.documentId):createDoc(title,body.text,mdMode,scan(body.text));
    if(!webDoc)throw Error('源文档已删除，请重新导入文件。');
    if(!worker.documentId)worker.setDocument(webDoc.id);
    rewritingDocs.set(webDoc.id,(rewritingDocs.get(webDoc.id)||0)+1);
  }
  let result;
  try{result=await executeRewrite({mdMode},source,payload,selected.channel,signal,null,worker);}
  finally{if(webDoc)releaseDocument(webDoc.id);}
  const {text,info,elapsedMs,speed,save}=result;
  signal?.throwIfAborted();
  const output={id:body.id||source.id,object:'rewrite.result',model:rewriteAlias,text,
    genre:info.genre,format:info.format,duration_ms:elapsedMs,
    ...(speed?{speed:{output_tokens:speed.tokens,tokens_per_second:speed.tokensPerSecond,estimated:speed.estimated}}:{})};
  if(webDoc||body.saveToHistory===true){
    const doc=webDoc?getDoc(webDoc.id):createDoc(title,body.text,mdMode,scan(body.text));
    if(!doc)throw Error('源文档已删除');
    const v=save(doc,doc.versions[0].id);
    output.document_id=doc.id;
    output.version_id=v.id;
  }
  return {output};
}
function publicRewriteError(reply,error){
  const status=Number.isInteger(error.statusCode)?error.statusCode:502;
  return openAiError(reply,status,String(error.message||error),status===401?'authentication_error':status===503?'service_unavailable_error':'server_error');
}

// 请求仅负责入队。客户端断开后由任务自己的 AbortController 控制后续改写。
const tasks=new RewriteTasks(path.dirname(DOCS_DIR),rewriteThroughWorkspace);
app.addHook('onReady',async()=>tasks.start());
app.addHook('onClose',async()=>tasks.close());
const taskPath='/api/v1/rewrite/tasks';
const webBatchPath='/api/batch/tasks';
const subscriptions=new Set();
app.addHook('preClose',async()=>{for(const end of subscriptions)end();});

// 订阅只观察任务。客户端断线不触发任务取消，重连先拿最新快照。
function taskEvents(owner,req,reply,web){
  const taskId=req.params.taskId;
  const initial=tasks.status(owner,taskId);
  reply.hijack();
  reply.raw.writeHead(200,{...reply.getHeaders(),'content-type':'text/event-stream; charset=utf-8',
    'cache-control':'no-store','x-accel-buffering':'no',connection:'keep-alive'});
  let previous='',lastSent=0,timer;
  function end(){
    clearInterval(timer);
    subscriptions.delete(end);
    if(!reply.raw.destroyed&&!reply.raw.writableEnded)reply.raw.end();
  }
  function publish(state){
    if(reply.raw.destroyed||reply.raw.writableEnded)return end();
    if(reply.raw.writableNeedDrain)return;
    const finished=!state.waiting&&!state.running;
    const data=JSON.stringify(state);
    if(data!==previous||finished){
      reply.raw.write('event: '+(finished?'done':'progress')+'\ndata: '+data+'\n\n');
      previous=data;
      lastSent=Date.now();
    }else if(Date.now()-lastSent>12000){
      reply.raw.write(': keep-alive\n\n');
      lastSent=Date.now();
    }
    if(finished)end();
  }
  timer=setInterval(()=>{
    try{
      const valid=web?lan.webTaskOwner(req)===owner:!lan.apiAccess(req)&&
        tasks.readOwner(lan.taskOwner(req),taskId,lan.taskReader(req))===owner;
      if(!valid||tasks.suspended)return end();
      publish(tasks.status(owner,taskId));
    }catch{end();}
  },350);
  subscriptions.add(end);
  reply.raw.once('close',end);
  publish(initial);
}

function taskRoute(method,suffix,handler){
  for(const web of [false,true]){
    const prefix=web?webBatchPath:taskPath;
    app.route({method,url:prefix+suffix,...(!web?{preHandler:apiGuard}:{}),handler:async(req,reply)=>{
      reply.header('cache-control','no-store');
      try{
        if(tasks.suspended)return openAiError(reply,503,'任务队列已暂停，请检查存储空间并重启服务。');
        let owner=web?lan.webTaskOwner(req):lan.taskOwner(req);
        if(!owner)return openAiError(reply,403,'请先登录工作台。');
        if(!web&&method==='GET'&&req.params.taskId){
          owner=tasks.readOwner(owner,req.params.taskId,lan.taskReader(req));
        }
        return handler(owner,req,reply,web);
      }catch(e){
        if(e.statusCode)return openAiError(reply,e.statusCode,e.message);
        return openAiError(reply,500,'无法访问任务数据，请检查存储空间和目录权限。','server_error');
      }
    }});
  }
}
taskRoute('POST','',(owner,req,reply,web)=>{
  const task=tasks.create(owner,req.body,web?lan.taskReader(req,true):null);
  reply.code(202).header('location',(web?webBatchPath:taskPath)+'/'+task.task_id);
  return task;
});
taskRoute('GET','',owner=>tasks.list(owner));
taskRoute('GET','/items/:itemTaskId',(owner,req,reply,web)=>
  tasks.item(owner,req.params.itemTaskId,web?null:lan.taskReader(req)));
taskRoute('GET','/:taskId',(owner,req)=>tasks.status(owner,req.params.taskId));
taskRoute('GET','/:taskId/events',taskEvents);
taskRoute('GET','/:taskId/results',(owner,req)=>{
  if(req.query.id!==undefined&&typeof req.query.id!=='string')throw Object.assign(Error('只可查询一个文章 id。'),{statusCode:400});
  return tasks.results(owner,req.params.taskId,req.query.id);
});
taskRoute('POST','/:taskId/cancel',(owner,req)=>tasks.cancel(owner,req.params.taskId));
taskRoute('POST','/:taskId/retry',(owner,req,reply)=>{
  const task=tasks.retry(owner,req.params.taskId);
  reply.code(202);
  return task;
});

// 统一任务管理属于工作台管理权限，独立于外部 API 的 Bearer 凭证和访客会话。
function adminTaskRoute(method,suffix,handler){
  app.route({method,url:'/api/admin/tasks'+suffix,handler:async(req,reply)=>{
    if(!lan.localOwner(req))return reply.code(403).send({error:'仅工作台管理员可管理任务。'});
    try{
      return handler(req);
    }catch(error){
      if(error.statusCode)return reply.code(error.statusCode).send({error:error.message});
      return reply.code(500).send({error:'读取或更新任务失败，请检查存储目录。'});
    }
  }});
}
adminTaskRoute('GET','',req=>({...tasks.managementList(req.query),suspended:!!tasks.suspended}));
adminTaskRoute('GET','/:id',req=>tasks.managementDetail(req.params.id));
adminTaskRoute('GET','/:id/items/:index',req=>{
  const item=tasks.managementItem(req.params.id,Number(req.params.index));
  if(item.original===null&&item.document_id){
    const doc=getDoc(item.document_id);
    item.original=doc?.versions[0]?.text??null;
  }
  return item;
});
adminTaskRoute('GET','/:id/results',({params:{id}})=>tasks.results(tasks.managementOwner(id),id));
adminTaskRoute('POST','/:id/cancel',({params:{id}})=>tasks.cancel(tasks.managementOwner(id),id));
adminTaskRoute('POST','/:id/retry',({params:{id}})=>tasks.retry(tasks.managementOwner(id),id,{resume:false}));
adminTaskRoute('POST','/remove',req=>tasks.removeFinished(req.body?.ids));

app.post('/api/v1/rewrite',{preHandler:apiGuard},async(req,reply)=>{
  const controller=new AbortController();
  reply.raw.once('close',()=>controller.abort());
  try{return (await rewriteThroughWorkspace(req.body,{},controller.signal)).output;}
  catch(error){return publicRewriteError(reply,error);}
});
app.post('/api/v1/rewrite/batch',{preHandler:apiGuard},async(req,reply)=>{
  const body=req.body||{};
  if(!Array.isArray(body.items)||body.items.length<1||body.items.length>50)return openAiError(reply,400,'items 必须包含 1 到 50 篇文章。');
  if(body.model!==undefined&&(typeof body.model!=='string'||!body.model.trim()))return openAiError(reply,400,'model 必须是非空字符串。');
  const results=[];
  const controller=new AbortController();
  reply.raw.once('close',()=>controller.abort());
  let remaining=body.items.length;
  batches.active++;
  batches.pending+=remaining;
  try{
    for(let index=0;index<body.items.length;index++){
      if(controller.signal.aborted)return;
      remaining--;
      batches.pending--;
      const item=body.items[index]||{},id=typeof item.id==='string'&&item.id?item.id:String(index+1);
      try{
        const {output}=await rewriteThroughWorkspace({...item,id,model:item.model||body.model,
          genre:item.genre??body.genre,format:item.format??body.format,
          saveToHistory:item.saveToHistory??body.saveToHistory,
          settings:{...(body.settings||{}),...(item.settings||{})}},body,controller.signal);
        results.push({id,index,ok:true,result:output});
      }catch(error){results.push({id,index,ok:false,error:{message:String(error.message||error),type:error.statusCode===400?'invalid_request_error':'server_error',code:error.statusCode===429?'rate_limit_exceeded':null}});}
    }
    return {object:'rewrite.batch',model:rewriteAlias,results};
  }finally{
    batches.active--;
    batches.pending-=remaining;
  }
});

// PATCH 风格的渠道更新保留未出现的字段，明确清空时移除旧值。
function applyChannelOptions(channel, fields) {
  for (const key of ['temperature', 'maxTokens']) {
    if (!Object.hasOwn(fields, key)) continue;
    const raw = fields[key];
    if (raw == null || (typeof raw === 'string' && !raw.trim())) {
      delete channel[key];
      continue;
    }
    const value = typeof raw === 'string' ? Number(raw) : raw;
    if (!Number.isFinite(value) || (key === 'maxTokens' && !Number.isInteger(value))) {
      const error = new Error(key === 'temperature' ? '温度应为数字' : '最大输出长度应为整数');
      error.statusCode = 400;
      throw error;
    }
    channel[key] = value;
  }
  return channel;
}

app.get('/api/channels', async (req,reply) => {
  reply.header('cache-control','no-store');
  const channels=loadConfig().channels.map(publicChannel);
  if(lan.localOwner(req))return channels;
  return sharedChannels(channels);
});
app.post('/api/proofread',(req,reply)=>handleProofread(req,reply,proofread));
app.post('/api/proofread/rephrase',(req,reply)=>handleProofread(req,reply,rephraseIssue));
async function handleProofread(req,reply,run){
  const body=req.body||{};
  const ch=selectGroup(loadConfig().channels,'general',body.channelId);
  if(!body.channelId||!ch)return reply.code(400).send({error:'请选择已启用的通用渠道。'});
  ch.thinkingLevel=body.thinkingLevel;
  const controller=new AbortController();
  reply.raw.once('close',()=>controller.abort());
  reply.header('cache-control','no-store');
  if(body.stream===true){
    let send;
    try{
      const report=await run(ch,body,controller.signal,(event,data)=>{
        if(controller.signal.aborted)return;
        send??=openEventStream(reply);
        send(event,data);
      });
      if(!controller.signal.aborted)send('done',report);
    }catch(e){
      if(controller.signal.aborted)return;
      if(!send)return reply.code(e.statusCode||502).send({error:e.message});
      send('error',{message:e.message});
    }finally{if(send)reply.raw.end();}
    return;
  }
  try{return await run(ch,body,controller.signal);}
  catch(e){if(!controller.signal.aborted)return reply.code(e.statusCode||502).send({error:e.message});}
}
app.get('/api/channels/status',async(req,reply)=>{
  reply.header('cache-control','no-store');
  const state=router.status(loadConfig().channels);
  if(!lan.localOwner(req))delete state.channels;
  const asyncBatches=tasks.counts();
  return {...state,articles:{...articles,total:articles.api+articles.web},
    batches:{active:batches.active+asyncBatches.active,pending:batches.pending+asyncBatches.pending}};
});

function saveChannel(req,reply){
  const cfg=loadConfig(),b=req.body||{},id=req.params.cid;
  const previous=id?getChannel(cfg,id):null;
  if(id&&!previous)return reply.code(404).send({error:'渠道不存在。'});
  const bad=error=>reply.code(400).send({error});
  const value=previous?normalizeChannel(previous):{id:newId(),purpose:'rewrite',enabled:true};
  for(const k of ['name','baseUrl','apiKey','model','purpose','maxConcurrency','isDefault','enabled']){
    if(Object.hasOwn(b,k))value[k]=b[k];
  }
  if(!previous && !b.purpose)value.purpose=normalizeChannel({model:b.model}).purpose;
  if(!['rewrite','general'].includes(value.purpose))return bad('请选择改写渠道或通用渠道。');
  if(Object.hasOwn(b,'maxConcurrency')&&(!Number.isSafeInteger(b.maxConcurrency)||b.maxConcurrency<1))return bad('并发上限请填写正整数。');
  if(typeof value.enabled!=='boolean'||(value.isDefault!=null&&typeof value.isDefault!=='boolean'))return bad('渠道状态应为布尔值。');
  for(const k of ['name','baseUrl','model']){
    if(typeof value[k]!=='string'||!value[k].trim())return bad('请填写渠道名称、地址和模型。');
    value[k]=value[k].trim();
  }
  if(typeof (value.apiKey??'')!=='string')return bad('请检查渠道密钥。');
  if(!URL.canParse(value.baseUrl))return bad('请填写完整的接口地址。');
  const url=new URL(value.baseUrl);
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)return bad('请使用不含账号、查询参数或片段的 HTTP 或 HTTPS 地址。');
  value.baseUrl=value.baseUrl.replace(/\/+$/,'');
  if(previous&&previous.baseUrl.replace(/\/+$/,'')!==value.baseUrl&&!b.apiKey)value.apiKey='';
  const ch=normalizeChannel(applyChannelOptions(value,b));
  const others=cfg.channels.filter(c=>c.id!==id).map(normalizeChannel);
  if(others.some(c=>c.purpose===ch.purpose&&c.baseUrl.replace(/\/+$/,'')===ch.baseUrl&&(ch.purpose==='rewrite'||c.model===ch.model)))return bad('该服务已经添加，请直接编辑并发上限。');
  cfg.channels=cfg.channels.map(c=>c.id===id?ch:normalizeChannel(c));
  if(!previous)cfg.channels.push(ch);
  normalizeDefaults(cfg.channels,ch.isDefault?ch.id:null);
  saveConfig(cfg);
  router.configure(cfg.channels);
  return publicChannel(ch);
}
app.post('/api/channels',async(req,reply)=>saveChannel(req,reply));
app.put('/api/channels/:cid',async(req,reply)=>saveChannel(req,reply));
app.delete('/api/channels/:cid',async req=>{
  const cfg=loadConfig();
  cfg.channels=normalizeDefaults(cfg.channels.filter(c=>c.id!==req.params.cid).map(normalizeChannel));
  saveConfig(cfg);
  router.configure(cfg.channels);
  return {ok:true};
});
// 未保存的渠道直接用表单参数。编辑时仅允许原接口沿用已保存的密钥。
function checkDraft(action) {
  return async (req, reply) => {
    const data = req.body || {};
    const bad = error => reply.code(400).send({ error });
    const baseUrl = typeof data.baseUrl === 'string' ? data.baseUrl.trim().replace(/\/+$/, '') : '';
    const model = typeof data.model === 'string' ? data.model.trim() : '';
    if (!URL.canParse(baseUrl)) return bad('请先填写完整的接口地址');
    const url = new URL(baseUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      return bad('请填写不含账号、查询参数或片段的 HTTP 或 HTTPS 接口地址');
    }
    if (action === testChannel && !model) return bad('请先选择或填写模型名称');
    let apiKey = typeof data.apiKey === 'string' ? data.apiKey.trim() : '';
    if (data.id && !apiKey) {
      const saved = getChannel(loadConfig(), data.id);
      if (!saved) return bad('渠道不存在，请刷新后重试');
      if (saved.baseUrl.replace(/\/+$/, '') === baseUrl) apiKey = saved.apiKey;
    }
    const channel = { baseUrl, apiKey, model };
    return action(action === testChannel ? applyChannelOptions(channel, data) : channel);
  };
}
app.post('/api/channels/models', checkDraft(listChannelModels));
app.post('/api/channels/slots', checkDraft(readServerSlots));
app.post('/api/channels/test', checkDraft(testChannel));
app.post('/api/channels/:cid/test', async (req) => {
  const ch = getChannel(loadConfig(), req.params.cid);
  if (!ch) return { error: 'no channel' };
  return testChannel(ch);
});

// ---------- docs ----------
const rewritingDocs=new Map();
function releaseDocument(id){
  const remaining=rewritingDocs.get(id)-1;
  if(remaining)rewritingDocs.set(id,remaining);
  else rewritingDocs.delete(id);
}
app.get('/api/docs', async () => listDocs());
app.post('/api/docs', async (req, reply) => {
  const { title, text, mdMode } = req.body || {};
  const content = mdMode === 'strip' ? plainText(text || '') : text;
  if (!content?.trim()) return reply.code(400).send({ error: '正文不能为空' });
  return createDoc(title, content, mdMode || 'keep', scan(content));
});
app.get('/api/docs/:id', async (req, reply) => {
  const doc = getDoc(req.params.id);
  if (!doc) return reply.code(404).send({ error: 'no doc' });
  for (const v of doc.versions) if (v.humanize && !v.humanize.unitRanges) {
    prepareReview(getVersion(doc,v.parentId),v);
  }
  return doc;
});
app.patch('/api/docs/:id', async (req, reply) => {
  const doc = getDoc(req.params.id);
  if (!doc) return reply.code(404).send({ error: '文档不存在' });
  if (!req.body?.title?.trim()) return reply.code(400).send({ error: '标题不能为空' });
  doc.title = req.body.title.trim();
  return saveDoc(doc);
});
app.delete('/api/docs/:id', async (req, reply) => {
  if(rewritingDocs.has(req.params.id))return reply.code(409).send({error:'文档正在改写，请完成或停止后再删除。'});
  if (!getDoc(req.params.id)) return reply.code(404).send({ error: '文档不存在' });
  const p = path.join(DOCS_DIR, `${req.params.id}.json`);
  if (fs.existsSync(p)) fs.unlinkSync(p);
  return { ok: true };
});

// ---------- scan / genre / score / versions / diff ----------
app.post('/api/docs/:id/scan', async (req, reply) => {
  const doc = getDoc(req.params.id);
  if (!doc) return reply.code(404).send({ error: 'no doc' });
  const v = getVersion(doc, req.body?.versionId);
  if (!v) return reply.code(404).send({ error: '版本不存在' });
  v.scan = scan(v.text);
  saveDoc(doc);
  return { versionId: v.id, scan: v.scan };
});
app.get('/api/docs/:id/genre', async (req, reply) => {
  const doc = getDoc(req.params.id);
  if (!doc) return reply.code(404).send({ error: 'no doc' });
  const v = getVersion(doc, req.query.versionId);
  if (!v) return reply.code(404).send({ error: '版本不存在' });
  return detectGenre(v.text);
});
app.post('/api/docs/:id/versions', async (req, reply) => {
  const doc = getDoc(req.params.id);
  if (!doc) return reply.code(404).send({ error: 'no doc' });
  const { text, parentId, label } = req.body || {};
  if (!text?.trim()) return reply.code(400).send({ error: '正文不能为空' });
  const parent = getVersion(doc, parentId);
  if (!parent) return reply.code(404).send({ error: '源版本不存在' });
  return addVersion(doc, { text, parentId: parent.id, label: label || `v${doc.versions.length + 1} 手动编辑`, scan: scan(text) });
});
// PDF 由浏览器解析，原件不经过服务器。仅给当前版本记录片段位置和分数。
app.put('/api/docs/:id/versions/:vid/report', async (req, reply) => {
  const doc = getDoc(req.params.id);
  const v = doc && getVersion(doc, req.params.vid);
  if (!v) return reply.code(404).send({ error: '原文版本不存在' });
  if (req.body?.segments === null) {
    delete v.report;
  } else {
    try {
      const report = validateReport(req.body?.segments, v.text.replace(/\r\n?/g, '\n'));
      v.report = { ...report, id: newId() };
    } catch (e) { return reply.code(400).send({ error: e.message }); }
  }
  saveDoc(doc);
  return { report: v.report ?? null };
});

app.post('/api/docs/:id/versions/:vid/score', async (req, reply) => {
  const doc = getDoc(req.params.id);
  if (!doc) return reply.code(404).send({ error: 'no doc' });
  const v = getVersion(doc, req.params.vid);
  if (!v) return reply.code(404).send({ error: '版本不存在' });
  const { aigc, shares } = req.body || {};
  const invalid = message => reply.code(400).send({ error: message });
  if (shares !== undefined && shares !== null && !validShares(shares)) return invalid('三项占比需在 0 到 100 之间，合计应为 100%');
  if (aigc !== undefined && aigc !== null && (!Number.isFinite(aigc) || aigc < 0 || aigc > 1)) return invalid('分数应在 0 到 1 之间');
  if (aigc === undefined && shares === undefined) return invalid('请填写检测结果');
  const next = { ...v.score, at: new Date().toISOString() };
  if (shares === null) delete next.shares;
  else if (shares) next.shares = { human: shares.human, suspect: shares.suspect, ai: shares.ai };
  if (aigc === null) {
    delete next.aigc;
    delete next.band;
  } else if (aigc !== undefined) {
    next.aigc = aigc;
    next.band = scoreBand(aigc);
    if (Array.isArray(req.body.segments)) next.segments = req.body.segments;
  }
  v.score = next.aigc == null && !next.shares ? null : next;
  saveDoc(doc);
  return v.score;
});
app.get('/api/docs/:id/diff', async (req, reply) => {
  const doc = getDoc(req.params.id);
  if (!doc) return reply.code(404).send({ error: 'no doc' });
  const from = getVersion(doc, req.query.from);
  const to = getVersion(doc, req.query.to);
  if (!from || !to) return reply.code(400).send({ error: 'need from&to' });
  return { rows: diffParagraphs(from.text, to.text) };
});

function openEventStream(reply) {
  reply.hijack();
  reply.raw.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  const send = (ev, data) => reply.raw.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`);
  return send;
}

// ---------- humanize（SSE 流式；done 时自动建版本+复扫） ----------
app.post('/api/docs/:id/versions/:vid/paragraph', async (req,reply) => {
  const doc = getDoc(req.params.id);
  const v = doc && getVersion(doc,req.params.vid);
  const source = v?.parentId && getVersion(doc,v.parentId);
  if (!source || !v.humanize) return reply.code(404).send({error:'找不到改写版本或原文。'});
  const body = req.body ?? {};
  if (!Number.isInteger(body.paragraph)) return reply.code(400).send({error:'请选择需要处理的段落。'});
  if (body.action === 'suggest') {
    const channel = resolveChannel(loadConfig(),body.channelId);
    if (!channel) return unavailable(reply,body.channelId);
    const controller = new AbortController();
    reply.raw.once('close',()=>controller.abort());
    let advisor;
    const checks=segmentChecks(body.segmentChecks,v.humanize.segmented?.assistance && body.segmentAdvisor!=null);
    if(body.segmented!==false && checks.semantic){
      try{advisor=resolveAdvisor(body.segmentAdvisor,body.thinkingLevel);}
      catch(e){return reply.code(400).send({error:e.message});}
    }
    const suggest=(onPreview,meter,progress)=>suggestParagraph(source,v,body,channel,controller.signal,onPreview,meter,
      advisor ? (pairs,clarify)=>{
        progress?.();
        return reviewSegments(advisor,pairs,controller.signal,checks.numbers,clarify);
      } : undefined,
      advisor && checks.clarify ? (rows,voice)=>{
        progress?.('repair');
        return repairSegments(advisor,rows,voice,controller.signal);
      } : undefined);
    if(body.stream===true){
      const send=openEventStream(reply);
      const monitor=monitorOutput(send,controller.signal);
      try {
        const candidate=await suggest(partial=>send('preview',{partial}),monitor.meter,stage=>send('review',{stage}));
        if(!controller.signal.aborted)send('done',{...candidate,speed:monitor.meter.summary()});
      }catch(e){
        if(!controller.signal.aborted)send('error',{message:e.message});
      }finally{monitor.stop();reply.raw.end();}
      return;
    }
    try { return await suggest(); }
    catch (e) { return reply.code(400).send({error:e.message}); }
  }
  let decision;
  try { decision = decideParagraph(source,v,body); }
  catch (e) { return reply.code(409).send({error:e.message}); }
  const {changed, text, scan:report, humanize, range} = decision;
  // 只确认保留不产生新版本。改动文字时另存一版，仍与同一原文对照，旧分数留在原版。
  let result = v;
  if (changed) {
    result = addVersion(doc, {parentId:source.id, text, scan:report, humanize,
      label:'v' + (doc.versions.length+1) + ' 段落修订'});
  } else {
    v.humanize = humanize;
    saveDoc(doc);
  }
  return {doc,versionId:result.id,range,changed};
});

app.post('/api/docs/:id/humanize', async (req, reply) => {
  const doc = getDoc(req.params.id);
  if (!doc) return reply.code(404).send({ error: 'no doc' });
  const b = req.body || {};
  const src = getVersion(doc, b.versionId);
  if (!src) return reply.code(404).send({ error: '源版本不存在' });
  const cfg = loadConfig();
  const ch = resolveChannel(cfg, b.channelId);
  if (!ch) return unavailable(reply,b.channelId);
  const controller=new AbortController();
  reply.raw.once('close',()=>controller.abort());
  let send;
  rewritingDocs.set(doc.id,(rewritingDocs.get(doc.id)||0)+1);
  try{
    const result=await executeRewrite(doc,src,b,ch,controller.signal,()=>{
      send=openEventStream(reply);
      return send;
    });
    if(controller.signal.aborted)return;
    const latest=getDoc(doc.id);
    if(!latest||!getVersion(latest,src.id))throw Error('源文档或版本已删除');
    const v=result.save(latest,src.id);
    send('done',{versionId:v.id,label:v.label,text:v.text,elapsedMs:result.elapsedMs,speed:result.speed,scan:v.scan});
  }catch(e){
    if(!send)return reply.code(e.statusCode||400).send({error:e.message});
    if(!controller.signal.aborted)send('error',{message:String(e.message||e)});
  }finally{
    releaseDocument(doc.id);
    controller.abort();
    if(send)reply.raw.end();
  }
});

async function executeRewrite(doc,src,b,ch,clientSignal,open,worker){
  const gdet = detectGenre(src.text);
  const requestedFormat=b.format??'auto';
  if(!formatModes.some(m=>m.id===requestedFormat))throw Object.assign(Error('改写模式无效'),{statusCode:400});
  const rules=formatRules(b.rules);
  const type=resolveWritingType(src.text,b.genre,requestedFormat,gdet.genre);
  const html=type==='html';
  const genre=html?'article':type;
  const mdMode=requestedFormat!=='auto'||html ? 'keep' : b.mdMode || doc.mdMode;
  // 识别出的教程和 HTML 与手动选择使用同一套保护规则，自动模式仍可继续识别下一篇。
  const format=requestedFormat==='auto' && mdMode!=='strip'
    ? (html?'html':type==='tutorial'?'markdown':'auto') : requestedFormat;
  const writing=writingOptions(b.writing);
  const extra=writingInstructions(type,writing,b.extra);
  const presetId=(type==='novel'?b.novelPreset:undefined) ?? b.presetId ?? 'base';
  let selection = null, ranges = null, reportScope = null;
  const normalized = src.text.replace(/\r\n?/g, '\n');
  // 文本框和 PDF 坐标都以 LF 为准，统一换回源版本中的偏移。
  const crlf = [];
  if (src.text.includes('\r\n')) {
    for (const m of src.text.matchAll(/\r\n/g)) crlf.push(m.index - crlf.length);
  }
  const originalOffset = index => {
    let lo = 0, hi = crlf.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (crlf[mid] < index) lo = mid + 1;
      else hi = mid;
    }
    return index + lo;
  };
  const originalRange = ({ start,end }) => ({ start:originalOffset(start), end:originalOffset(end) });
  if (b.selection != null) {
    const { start, end } = b.selection;
    if (mdMode === 'strip' || !Number.isInteger(start) || !Number.isInteger(end) ||
        start < 0 || end > normalized.length || end <= start || !normalized.slice(start, end).trim() ||
        [start, end].some(i => /[\uDC00-\uDFFF]/.test(normalized.charAt(i)))) {
      throw Object.assign(Error('选区无效，请选择保留原格式并重新选中正文'),{statusCode:400});
    }
    selection = originalRange(b.selection);
  }
  if (b.reportId != null) {
    if (!src.report || b.reportId !== src.report.id) throw Object.assign(Error('原文报告已变更，请刷新后再试。'),{statusCode:409});
    if (mdMode === 'strip') throw Object.assign(Error('按报告改写需要保留原格式。'),{statusCode:400});
    ranges = reportRanges(src.report.segments, b.selection).map(originalRange);
    if (!ranges.length) throw Object.assign(Error('当前范围没有黄红片段，无需改写。'),{statusCode:400});
    reportScope = { reportId:src.report.id, ranges, shares:src.report.shares };
  }
  const text = mdMode === 'strip' ? plainText(src.text) : src.text;
  if (!text.trim()) throw Object.assign(Error('没有可改写的正文'),{statusCode:400});
  const canSegment = isRewriteChannel(ch);
  if (b.segmented === true && !canSegment) throw Object.assign(Error('逐段模式需要改写渠道。'),{statusCode:400});
  const segmented = canSegment && b.segmented !== false ? {
    strength:b.segmentStrength ?? segmentDefault, extra,
    fixedPrompt:b.segmentFixedPrompt !== false,
    safeFallback:b.segmentSafeFallback === true,
  } : null;
  if (segmented && (!Number.isInteger(segmented.strength) || !segmentLevels[segmented.strength-1])) {
    throw Object.assign(Error('改写强度应为 1 到 10 的整数。'),{statusCode:400});
  }
  // 仅创作页明确指定的通用渠道可以接收分段请求，批量任务和对外 API 不继承此偏好。
  const advisor=open && segmented && b.segmentAdvisor!=null ? resolveAdvisor(b.segmentAdvisor,b.thinkingLevel) : null;
  if(segmented && open){
    segmented.checks=segmentChecks(b.segmentChecks,advisor);
    if(segmented.checks.free)segmented.safeFallback=false;
  }
  const outlineFirst = !html && !segmented && b.outlineFirst === true && supportsOutline(genre,b.intensity,presetId,mdMode === 'strip');
  const protect = format!=='auto' || html || !!segmented || outlineFirst || !!ranges || !!selection || mdMode !== 'strip' && (genre === 'tutorial' || gdet.genre === 'tutorial');
  if (!PRESETS.some(t => t.id === presetId)) throw Object.assign(Error('模板不存在'),{statusCode:400});
  const intensity = segmented ? Math.ceil(segmented.strength/2) : b.intensity ?? defaultLevel;
  const compact = b.compact ?? true;
  if (!Number.isInteger(intensity) || intensity < 1 || intensity > levels.length || typeof compact !== 'boolean') {
    throw Object.assign(Error('改写程度或排版设置无效'),{statusCode:400});
  }
  const template = segmented ? {id:'segmented',name:'逐段改写'} : intensity <= 2
    ? { id: 'proofread-' + intensity, name: levels[intensity - 1].unit + ' · ' + levels[intensity - 1].label }
    : resolvePrompt(genre, presetId);
  const review = createEditReview(intensity,segmented?.strength);
  const messages = segmented ? null : buildMessages({ text, genre, presetId, extra, intensity, compact, selection });
  const mode = protect ? 'markdown' : 'whole';
  const instructions = [], stages = [];
  // 外部 API 使用整个渠道池。网页批量改写明确传 0，普通创作任务默认串行。
  const segmentSlots=open?creationConcurrency(b.creationConcurrency,ch.slots):ch.slots;
  const concurrency = !protect ? 1 : segmented ? segmentSlots : batchLimit(ch.model,b.concurrency);
  const disableThinking = b.disableThinking === true && isDeepSeek(ch.model);
  const timing = {concurrency,disableThinking,requests:[]};

  clientSignal?.throwIfAborted();
  const send=open?.()||(()=>{});
  const origin=open||worker?.web?'web':'api';
  send('start', { genre, template, mode, intensity, compact, genreAuto: gdet.genre, genreReasons: gdet.reasons, channel:'改写渠道', model:rewriteAlias, presetId, concurrency });
  const t0 = Date.now();
  const controller = new AbortController();
  const onUnits=worker?(processed,total)=>Object.assign(worker.progress,{
    processed,total,percent:total?Math.min(99,Math.floor(processed*100/total)):0,
  }):undefined;
  if(!protect)onUnits?.(0,1);
  const monitor=monitorOutput(open?send:worker?(_,speed)=>Object.assign(worker.progress,speed):null,clientSignal);
  articles[origin]++;
  try {
    const emit = (delta, sourceEnd, tail=false) => send('chunk', { delta, sourceEnd, tail });
    const signal=clientSignal?AbortSignal.any([controller.signal,clientSignal]):controller.signal;
    async function timedChat(request, onDelta, stage, batch, partSignal) {
      const start = performance.now();
      const metrics = {stage,batch,startMs:Date.now()-t0};
      timing.requests.push(metrics);
      try {
        const activeSignal=partSignal ? AbortSignal.any([signal,partSignal]) : signal;
        const answer = await chatStream(ch,request,onDelta,activeSignal,{
          metrics,disableThinking,meter:monitor.meter,
          sampling:segmented ? segmentParams(segmented.strength,stage) : null,
        });
        metrics.characters = Array.from(answer).length;
        return answer;
      } catch (error) {
        metrics.failed = true;
        if (segmented && error.message==='fetch failed') throw new Error('无法连接改写模型，请检查渠道地址和推理服务。');
        throw error;
      } finally {
        metrics.elapsedMs = Math.round(performance.now()-start);
      }
    }
    const { full: rawText, retained, fallbackDetails = [], focus, outline, localStats, unitRanges } = protect
      ? await rewriteMarkdown(text, {
          html, format, rules, segmented, tutorial: template.id === 'tutorial', retryLight: b.retryLight === true, outlineFirst, concurrency,
          planSegments:advisor ? async bodies=>{
            send('progress',{stage:'segment-plan',processed:0,total:0});
            const advice=await adviseSegments(advisor,bodies,signal,segmented.checks);
            send('assistance',advice.summary);
            return advice;
          } : undefined,
          reviewSegments:advisor && segmented.checks.semantic ? (pairs,clarify)=>reviewSegments(advisor,pairs,signal,segmented.checks.numbers,clarify) : undefined,
          repairSegments:advisor && segmented.checks.semantic && segmented.checks.clarify
            ? (rows,voice)=>repairSegments(advisor,rows,voice,signal) : undefined,
          signal, emit, selection, reportRanges:ranges, compact, intensity, observe: review.observe, progress: data => send('progress', data),onUnits,
          preview: open ? data => send('preview', data) : undefined,
          previewInterval:open&&segmented&&concurrency===1?32:65,
          generate: (content, instruction, onDelta, stage = 'retry', batch,partSignal) => {
            instructions.push(instruction);
            stages.push(stage);
            if (segmented) return timedChat(segmentMessages(content,instruction),onDelta,stage,batch,partSignal);
            const system = stage === 'plan' ? instruction : messages[0].content + '\n\n' + instruction;
            return timedChat([
              { role: 'system', content: system },
              { role: 'user', content },
            ], onDelta, stage, batch);
          },
        })
      : { full: await timedChat(messages, emit, 'direct', 1), retained: [] };
    if(!protect)onUnits?.(1,1);
    timing.elapsedMs=Math.max(1,Math.round(performance.now()-monitor.meter.start));
    timing.speed=monitor.meter.summary(timing.elapsedMs);
    signal.throwIfAborted();
    const full = !protect && compact ? compactProse(rawText) : rawText;
    if (!full.trim()) throw new Error('LLM 返回空文本');
    if (selection) {
      const prefix = src.text.slice(0, selection.start);
      const suffix = src.text.slice(selection.end);
      if (full.length < prefix.length + suffix.length || !full.startsWith(prefix) || !full.endsWith(suffix)) {
        throw new Error('选区外文字发生变化，已中止保存');
      }
    }
    function save(latest,sourceId){
      const editReview = protect ? review.summarize() : reviewWhole(review, text, full);
      const sc = scan(full);
      return addVersion(latest, {
        parentId:sourceId,
        label: `v${latest.versions.length + 1} ${genre}改写`,
        text: full, scan: sc,
        humanize: {
          channelId:rewriteAlias, channelName:'改写渠道', model:rewriteAlias,
          temperature: ch.temperature ?? null, maxTokens: ch.maxTokens ?? null,
          genre:html?'html':genre, format,rules,mdMode, intensity, compact, selection, reportScope, editReview, retained, fallbackDetails, focus, outline, unitRanges, presetId,
          writing, extra: b.extra || '', createdAt: new Date().toISOString(), template, mode,
          ...(segmented ? {segmented:{
            strength:segmented.strength, fixedPrompt:segmented.fixedPrompt, safeFallback:segmented.safeFallback,
            checks:segmented.checks,
            ...segmentLevels[segmented.strength-1], ...localStats,
          }} : {}),
          timing, prompt: { system: segmented ? '' : messages[0].content, instructions, stages },
          checks: reviewVersion(src.text, full, sc, template.id, mode),
        },
      });
    }
    return {text:full,info:{genre:html?'html':genre,format},elapsedMs:Date.now()-t0,speed:timing.speed,save};
  }finally{
    monitor.stop();
    articles[origin]--;
    controller.abort();
  }
}

// ---------- 静态 SPA ----------
if (fs.existsSync(path.join(DIST, 'index.html'))) {
  await app.register(fastifyStatic, { root: DIST, prefix: '/' });
}
app.setNotFoundHandler((req, reply) => {
  if (req.url.startsWith('/api/')) return reply.code(404).send({ code: 'LOCAL_ROUTE_MISSING', error: '工作台接口不存在，请检查本地服务版本' });
  const isHtml = (req.raw.headers.accept || '').includes('text/html');
  if (!req.url.startsWith('/api/') && isHtml && fs.existsSync(path.join(DIST, 'index.html'))) {
    return reply.type('text/html').send(fs.readFileSync(path.join(DIST, 'index.html'), 'utf8'));
  }
  reply.code(404).type('text/html').send('<h3>小鱼写作台</h3><p>API 在跑，前端还没 build（npm run build）或走 vite dev (:5173)。</p>');
});

// 测试可以直接注入请求，使用与实际服务相同的路由和访问策略。
export {app,lan};
if(import.meta.main ?? (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url))){
  for(const event of ['SIGTERM','SIGINT'])process.once(event,()=>{void app.close();});
  const port = Number(process.env.PORT || loadConfig().port || 5678);
  await app.listen({ port, host: process.env.HOST || '127.0.0.1' });
  try{await lan.start();}catch(error){await app.close();throw error;}
  console.log(`[小鱼写作台] http://localhost:${app.server.address().port}`);
}
