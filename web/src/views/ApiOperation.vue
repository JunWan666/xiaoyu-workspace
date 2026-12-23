<script setup>
import {computed,nextTick,onUnmounted,ref,toRefs,watch} from 'vue';
import {Bug,CheckCircle2,ChevronDown,CircleAlert,Copy,FileText,LoaderCircle,Maximize2,Minimize2,Play,RotateCcw,Server,Square} from 'lucide-vue-next';
import ApiCode from './ApiCode.vue';
import ApiJson from './ApiJson.vue';
import ApiManual from './ApiManual.vue';
import TaskProgress from './TaskProgress.vue';
import {copyText} from '../ui.js';
import {codeExample} from '../apiReference.js';

const {tab,spec,apiKey,auth,keyRequired,model}=defineProps({tab:Object,spec:Object,apiKey:String,auth:Boolean,keyRequired:Boolean,model:String});
const emit=defineEmits(['inspect','task']);
const active=computed(()=>tab.op);
const base=window.location.origin;
const isTask=computed(()=>tab.op.slug.startsWith('tasks'));
// 每个已打开的接口保留一份调试状态。API Key 只从页面读取，不写入标签数据。
if(!tab.state.initialized)Object.assign(tab.state,{
  initialized:true,itemId:'',articleTaskId:'',language:'curl',draft:undefined,elapsed:0,status:'',result:'',
  failed:false,actual:false,responseMode:'items',taskData:null,responseHeaders:[],responseBytes:0,outputTab:'body',
});
const {taskId,itemId,articleTaskId,language,draft,elapsed,status,result,failed,actual,responseMode,taskData,
  responseHeaders,responseBytes,outputTab}=toRefs(tab.state);
const inputTab=ref('body'),lineNumbers=ref(null);
const debug=computed(()=>tab.debug);
const editArea=ref(null),resultArea=ref(null);
const running=ref(false),validation=ref(''),expanded=ref(''),failuresOnly=ref(false);
const taskAction=computed(()=>active.value?.id);
const operation=computed(()=>active.value.operation);
const batch=computed(()=>active.value?.slug==='batch');
const submitting=computed(()=>isTask.value&&taskAction.value==='submitRewriteTask');
const multi=computed(()=>submitting.value||batch.value);
const needsId=computed(()=>active.value?.path.includes('{task_id}'));
const articleTask=computed(()=>active.value?.path.includes('{item_task_id}'));
const taskEvents=computed(()=>isTask.value&&taskAction.value==='streamRewriteTask');
const taskResults=computed(()=>isTask.value&&taskAction.value==='getRewriteResults');
const chat=computed(()=>active.value?.slug==='chat');
const request=computed(()=>operation.value?.requestBody?.content?.['application/json']);
const success=computed(()=>(operation.value?.responses?.[200]||operation.value?.responses?.[202])?.content);
const endpointPath=computed(()=>{
  const path=(active.value?.path||'').replace('{task_id}',encodeURIComponent(taskId.value.trim())||'{task_id}')
    .replace('{item_task_id}',encodeURIComponent(articleTaskId.value.trim())||'{item_task_id}');
  return path+(taskResults.value&&itemId.value?'?id='+encodeURIComponent(itemId.value):'');
});
const endpointBase=computed(()=>base+endpointPath.value);
const authLabel=computed(()=>keyRequired?'Bearer API Key':active.value.operation.security?.length?'本机免密':'可信内网免密');
function mode(value){
  expanded.value='';
  tab.debug=value;
}
function expand(panel){
  expanded.value=expanded.value===panel?'':panel;
}
let controller;
defineExpose({busy:running,expanded,collapse:()=>expanded.value='',prepare});
const initial=computed(()=>{
  const example=request.value?.example;
  if(!example)return '';
  return JSON.stringify(chat.value?{...example,model}:example,null,2);
});
const requestBody=computed({
  get:()=>draft.value??initial.value,
  set:value=>{draft.value=value;validation.value='';},
});
const parsed=computed(()=>{
  if(!request.value)return {};
  try{return JSON.parse(requestBody.value);}catch{return null;}
});
const validBody=computed(()=>parsed.value&&typeof parsed.value==='object'&&!Array.isArray(parsed.value));
const optionName=computed(()=>chat.value?'stream':'saveToHistory');
function toggleOption(){
  const key=optionName.value;
  requestBody.value=JSON.stringify({...parsed.value,[key]:parsed.value[key]!==true},null,2);
}
const streaming=computed(()=>taskEvents.value||chat.value&&parsed.value?.stream===true);
const example=computed(()=>streaming.value?success.value?.['text/event-stream']?.example:
  JSON.stringify(success.value?.['application/json']?.example,null,2));
const displayed=computed(()=>actual.value?result.value:example.value);
const batchRows=computed(()=>{
  if(!batch.value||!displayed.value)return [];
  try{const data=JSON.parse(displayed.value);return Array.isArray(data.results)?data.results:[];}catch{return [];}
});
const successCount=computed(()=>batchRows.value.filter(row=>row.ok).length);
const visibleRows=computed(()=>failuresOnly.value?batchRows.value.filter(row=>!row.ok):batchRows.value);
watch(actual,()=>{failuresOnly.value=false;});
const lineCount=computed(()=>Math.min(5000,requestBody.value.split('\n').length));
const headerRows=computed(()=>[
  ...(auth?[['Authorization','Bearer ••••••••']]:[]),
  ...(request.value?[['Content-Type','application/json']]:[]),
]);
const mediaType=computed(()=>request.value?'application/json':needsId.value||articleTask.value?'路径和查询参数':'无请求体');
const snippet=computed(()=>codeExample(language.value,{
  url:debug.value?endpointBase.value:base+active.value.path,method:active.value.method,
  body:debug.value?requestBody.value:initial.value,auth,stream:debug.value?streaming.value:taskEvents.value,
}));
const batchLimit=computed(()=>spec.components.schemas[submitting.value?'RewriteTaskRequest':'RewriteBatchRequest'].properties.items.maxItems);
const batchSize=computed(()=>Array.isArray(parsed.value?.items)?parsed.value.items.length:null);
function resetResponse(){
  taskData.value=null;responseHeaders.value=[];responseBytes.value=0;outputTab.value='body';
  actual.value=false;status.value='';result.value='';elapsed.value=0;failed.value=false;
  responseMode.value='items';failuresOnly.value=false;
}
watch(()=>apiKey,()=>{validation.value='';});
function switchToTasks(){
  emit('inspect','submitRewriteTask',{body:requestBody.value});
}
function inspectTask(action,id,article=''){
  emit('inspect',action,{id,article,send:true});
}
async function prepare({id,article='',send=false,body}){
  if(body!==undefined)requestBody.value=body;
  if(id!==undefined)taskId.value=id;
  itemId.value=article;
  inputTab.value='body';
  resetResponse();
  await nextTick();
  if(send)await tryRequest();
}
const confirmCancel=()=>confirm('确认取消这个任务？未完成的文章将停止处理，已完成的结果会保留。');
function formatRequest(){
  try{requestBody.value=JSON.stringify(JSON.parse(requestBody.value),null,2);}
  catch{validation.value='JSON 格式有误，请检查引号、括号和逗号。';}
}
function validate(){
  if(articleTask.value&&!/^[\da-f-]{36}\.[1-9]\d{0,2}$/i.test(articleTaskId.value.trim()))return '请填写完整的文章任务 ID。';
  if(needsId.value&&!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(taskId.value.trim()))return '请填写提交时返回的任务 ID。';
  if(request.value){
    if(!validBody.value)return '请填写有效的 JSON 对象。';
    if(multi.value&&(!batchSize.value||batchSize.value>batchLimit.value)){
      return '每批必须包含 1 至 '+batchLimit.value+' 篇文章。'+(batchSize.value>batchLimit.value?
        '当前 '+batchSize.value+' 篇，至少拆成 '+Math.ceil(batchSize.value/batchLimit.value)+' 批。':'请检查 items 数组。');
    }
    if(new Blob([requestBody.value]).size>20*1024*1024)return '请求体超过 20 MiB，请减少篇数或缩短正文。';
  }
  if(keyRequired&&!apiKey.trim())return '请先填写 API Key，再发送请求。';
  return '';
}
async function tryRequest(){
  if(!active.value||running.value)return;
  inputTab.value='body';
  validation.value=validate();
  if(validation.value){
    if(validation.value.includes('API Key'))document.getElementById('docs-api-key')?.focus();
    else if(articleTask.value)document.getElementById('item-task-id')?.focus();
    else if(needsId.value)document.getElementById('task-id')?.focus();
    else editArea.value?.focus();
    return;
  }
  if(isTask.value&&taskAction.value==='cancelRewriteTask'&&!confirmCancel())return;
  expanded.value='';
  resetResponse();
  running.value=true;actual.value=true;
  controller=new AbortController();
  const start=performance.now();
  const update=()=>{elapsed.value=Math.round(performance.now()-start);};
  const timer=setInterval(update,200);
  const headers={};
  if(auth&&apiKey.trim())headers.Authorization='Bearer '+apiKey.trim();
  if(request.value)headers['Content-Type']='application/json';
  try{
    const res=await fetch(endpointBase.value,{method:active.value.method,headers,
      body:request.value?requestBody.value:undefined,signal:controller.signal});
    status.value='HTTP '+res.status;
    responseHeaders.value=Array.from(res.headers).filter(([name])=>!['authorization','set-cookie','cookie'].includes(name));
    failed.value=!res.ok;
    if(res.body&&res.headers.get('content-type')?.includes('text/event-stream')){
      const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer='';
      for(;;){
        const {done,value}=await reader.read();
        if(done)break;
        responseBytes.value+=new Blob([value]).size;
        if(!taskEvents.value){result.value+=value;continue;}
        // 状态是完整快照。调试时只显示最新事件，避免长期订阅占用大量内存。
        const blocks=(buffer+value).split(/\r?\n\r?\n/);
        buffer=blocks.pop();
        for(const block of blocks)if(block.startsWith('event:'))result.value=block;
      }
    }else{
      const raw=await res.text();
      responseBytes.value=new Blob([raw]).size;
      try{
        const data=JSON.parse(raw);
        result.value=JSON.stringify(data,null,2);
        if(isTask.value&&res.ok){
          if(data.task_id){taskId.value=data.task_id;emit('task',data.task_id);}
          if(!articleTask.value)taskData.value=data;
        }
      }
      catch{result.value=raw||'（空响应）';}
    }
  }catch(e){
    failed.value=true;
    status.value=controller.signal.aborted?'已取消':'请求失败';
    result.value=controller.signal.aborted?(isTask.value?'已停止等待。若任务已受理，请从最近任务中查询。':'请求已取消，已写入历史的文章会保留。'):e.message;
  }finally{
    update();clearInterval(timer);running.value=false;controller=null;
    if(resultArea.value&&window.innerWidth<1100)resultArea.value.scrollIntoView({block:'nearest'});
  }
}
onUnmounted(()=>controller?.abort());
</script>

<template>
  <div class="api-detail">
    <nav aria-label="接口视图" class="modes">
      <button :aria-pressed="!debug" :disabled="running" @click="mode(false)"><FileText/>文档</button>
      <button :aria-pressed="debug" @click="mode(true)"><Bug/>调试</button>
    </nav>
    <div v-if="!debug" class="op-body">
      <ApiManual :op="active" :spec="spec" :initial="initial" :auth="authLabel" @debug="mode(true)">
        <template #guide>
          <details v-if="batch" class="batch-guide">
            <summary><ChevronDown/>100 篇怎么提交？怎样知道哪篇已完成？</summary>
            <div>
              <p><b>推荐使用异步任务</b> 一次提交 100 篇，立即获取任务 ID，随时查看进度并取回已完成的正文。<button :disabled="running" @click="switchToTasks">将当前请求带到异步任务</button></p>
              <p><b>按批取结果</b> 至少分两批，每批最多 {{batchLimit}} 篇。为每篇指定唯一的 <code>id</code>。各批独立返回，HTTP 200 也可能包含失败项。请检查 <code>results[].ok</code>，成功取 <code>result.text</code>，失败看 <code>error.message</code>。</p>
              <p><b>逐篇取结果</b> 在客户端排队调用 <RouterLink to="/api-docs/rewrite">单篇改写</RouterLink>，可先同时提交 2～4 篇。哪篇先返回就先保存，再补下一篇。不同请求共用渠道容量。</p>
              <p><b>在网页查看</b> 开启「保存到历史」并填写不同的 <code>title</code>。每篇成功后可在新标签页打开 <a href="/documents" target="_blank" rel="noopener">文档历史</a> 查看，刷新列表获取最新记录。调试页须保持连接，断开后未完成的任务会中止。对应参数为 <code>saveToHistory: true</code>。</p>
            </div>
          </details>
        </template>
        <ApiCode v-model="language" :snippet="snippet"/>
      </ApiManual>
    </div>
    <div v-else class="op-body console" :class="{expanded}">
      <div class="send-row">
        <b :class="active.method">{{active.method}}</b>
        <code :title="endpointBase">{{endpointBase}}</code>
        <button class="icon" aria-label="复制接口地址" :title="'复制 '+endpointBase" @click="copyText(endpointBase,'已复制接口地址')"><Copy/></button>
        <button v-if="running" class="stop" @click="controller.abort()"><Square/>{{isTask?'停止等待':'取消请求'}}</button>
        <button v-else class="primary" @click="tryRequest" title="发送请求 · Ctrl + Enter"><Play/>发送</button>
      </div>
      <section v-show="!expanded||expanded==='request'" class="panel request-block" :class="{short:!request}">
        <div class="panel-head">
          <div class="switcher">
            <button :aria-pressed="inputTab==='body'" @click="inputTab='body'">请求参数</button>
            <button :aria-pressed="inputTab==='headers'" @click="inputTab='headers'">请求头</button>
          </div>
          <small>{{mediaType}}</small>
          <div v-if="request" class="tools">
            <button :disabled="running" @click="formatRequest">格式化</button>
            <button class="icon" :disabled="running" title="恢复请求示例" aria-label="恢复请求示例" @click="requestBody=initial;resetResponse()"><RotateCcw/></button>
            <button class="icon" title="复制请求 JSON" aria-label="复制请求 JSON" @click="copyText(requestBody,'已复制请求 JSON')"><Copy/></button>
            <button class="icon" :disabled="running" :title="expanded?'收起请求':'展开请求'" :aria-label="expanded?'收起请求':'展开请求'" @click="expand('request')"><Minimize2 v-if="expanded"/><Maximize2 v-else/></button>
          </div>
        </div>
        <div v-if="inputTab==='headers'" class="headers">
          <div v-for="[key,value] of headerRows" :key="key"><b>{{key}}</b><code>{{value}}</code></div>
          <p v-if="!headerRows.length">当前接口无需额外请求头。</p>
        </div>
        <div v-else-if="request" class="input-body">
          <pre ref="lineNumbers" class="numbers" aria-hidden="true">{{Array.from({length:lineCount},(_,n)=>n+1).join('\n')}}</pre>
          <textarea wrap="off" @scroll="lineNumbers.scrollTop=$event.target.scrollTop" :key="active.path" ref="editArea" v-model="requestBody" class="request-editor" spellcheck="false"
            aria-label="请求 JSON" :readonly="running" :aria-invalid="!!validation" @keydown.ctrl.enter.prevent="tryRequest" @keydown.meta.enter.prevent="tryRequest"/>
        </div>
        <div class="task-inputs" v-else-if="articleTask">
          <label for="item-task-id">文章任务 ID</label>
          <input id="item-task-id" v-model="articleTaskId" placeholder="粘贴 item_task_id" :disabled="running" @input="validation='';resetResponse()" @keydown.enter.prevent="tryRequest">
          <small>从批量改写列表或提交响应中复制。完成后可直接读取 result.text。</small>
        </div>
        <div class="task-inputs" v-else-if="needsId">
          <label for="task-id">任务 ID</label>
          <input id="task-id" v-model="taskId" placeholder="输入提交时返回的 task_id" :disabled="running" @input="validation='';resetResponse()" @keydown.enter.prevent="tryRequest">
          <small v-if="taskEvents">只显示最新一条 SSE 事件。停止等待不会取消任务。</small>
          <template v-if="taskResults">
            <label for="task-article">文章 ID <small>可选</small></label>
            <input id="task-article" v-model="itemId" placeholder="留空获取全部已结束文章" :disabled="running" @input="validation='';resetResponse()" @keydown.enter.prevent="tryRequest">
          </template>
          <p v-else>也可以从「最近任务」中选择，无需手动输入。</p>
        </div>
        <div class="no-body" v-else>
          <Server/><b>无需请求体</b>
          <p v-if="isTask">点击「发送」查询最近任务，选择一条记录查看逐篇进度。</p>
          <p v-else>点击「发送」，查看当前可用模型的 <code>id</code>。</p>
        </div>

        <div class="request-actions">
          <span v-if="validation" role="alert" class="error">{{validation}}</span>
          <span v-else-if="running"><LoaderCircle class="spin"/>{{batch?'等待整批完成':'正在请求'}} · {{(elapsed/1000).toFixed(1)}} 秒</span>
          <span v-else-if="multi">本次 {{batchSize??'—'}} / {{batchLimit}} 篇</span>
          <span v-else-if="!request&&!isTask">仅查询已启用的渠道</span>
          <label v-if="request&&!running&&!validation" class="inline option" :title="chat?'stream':'saveToHistory，单篇设置优先'">
            <button type="button" role="switch" class="switch" :aria-checked="parsed?.[optionName]===true" :aria-label="chat?'流式响应':'保存到历史'"
              :disabled="!validBody" @click="toggleOption"><i/></button>{{chat?'流式响应':'保存到历史'}}
          </label>

          <button v-if="batch&&validation&&batchSize>batchLimit&&batchSize<=100" class="primary" @click="switchToTasks">改用异步任务</button>
          <template v-if="isTask&&!running">
            <button v-if="!submitting" @click="emit('inspect','submitRewriteTask')">新建任务</button>
            <button v-if="taskAction!=='listRewriteTasks'" @click="inspectTask('listRewriteTasks','')">最近任务</button>
            <button v-if="submitting" @click="emit('inspect','getRewriteTask',{id:taskId})">按 ID 查询</button>
          </template>
        </div>
      </section>
      <section v-show="!expanded||expanded==='response'" class="panel response-block" ref="resultArea" :key="active.path">
        <div class="panel-head">
          <div class="switcher" role="group" aria-label="响应内容">
            <button :aria-pressed="outputTab==='body'&&actual" :disabled="!status&&!running" @click="actual=true;outputTab='body'">实际响应</button>
            <button :aria-pressed="outputTab==='body'&&!actual" :disabled="running" @click="actual=false;outputTab='body'">响应示例</button>
            <button :aria-pressed="outputTab==='headers'" :disabled="!responseHeaders.length" @click="outputTab='headers'">响应头</button>
            <button :aria-pressed="outputTab==='code'" @click="outputTab='code'">代码示例</button>
          </div>
          <div v-if="outputTab==='body'" class="tools">
            <button v-if="actual&&taskData" @click="responseMode=responseMode==='items'?'json':'items'">{{responseMode==='items'?'原始 JSON':'任务视图'}}</button>
            <button v-if="batchRows.length" @click="responseMode=responseMode==='items'?'json':'items'">{{responseMode==='items'?'原始 JSON':'逐篇查看'}}</button>
            <button class="icon" title="复制响应" aria-label="复制响应" :disabled="!displayed" @click="copyText(displayed,'已复制响应')"><Copy/></button>
            <button class="icon" :disabled="running" :title="expanded?'收起响应':'展开响应'" :aria-label="expanded?'收起响应':'展开响应'" @click="expand('response')"><Minimize2 v-if="expanded"/><Maximize2 v-else/></button>
          </div>
        </div>
        <div v-if="outputTab==='headers'" class="headers">
          <div v-for="[key,value] in responseHeaders" :key="key"><b>{{key}}</b><code>{{value}}</code></div>
        </div>
        <div v-else-if="outputTab==='code'" class="code-slot"><ApiCode v-model="language" :snippet="snippet"/></div>
        <div v-else-if="actual&&running&&!result" class="no-body" role="status">
          <LoaderCircle class="spin"/><b>{{batch?'正在按顺序处理本批文章':'正在等待服务响应'}}</b>
          <p>{{batch?'所有文章处理结束后，才能查看每篇结果。':'收到响应后会在这里显示。'}}</p>
        </div>
        <TaskProgress v-else-if="actual&&taskData&&responseMode==='items'" :data="taskData" :api-key="apiKey" @inspect="inspectTask"/>
        <div v-else-if="batchRows.length&&responseMode==='items'" class="batch-results" :key="String(actual)+failuresOnly">
          <div v-for="item of visibleRows" :key="item.index" class="batch-item">
            <div><code>{{item.id}}</code>
              <button v-if="item.ok" class="icon" title="复制本篇结果" :aria-label="'复制 '+item.id+' 的结果'" @click="copyText(item.result.text,'已复制本篇结果')"><Copy/></button>
              <span :class="item.ok?'success':'error'"><CheckCircle2 v-if="item.ok"/><CircleAlert v-else/>{{item.ok?'成功':'失败'}}</span>
            </div>
            <p>{{item.ok?item.result.text:item.error.message}}</p>
          </div>
        </div>
        <ApiJson v-else :class="{error:actual&&failed}" :value="displayed"/>
        <div v-if="outputTab==='body'" class="response-foot" role="status">
          <span v-if="actual" :class="failed?'error':'success'">{{status||'请求中'}} · {{elapsed}} ms · {{responseBytes.toLocaleString()}} B</span>
          <span v-else>示例数据<template v-if="!batch">，点击「发送」查看实际响应</template></span>
          <button v-if="responseMode==='items'&&batchRows.length>successCount" class="filter-errors" :aria-pressed="failuresOnly"
            @click="failuresOnly=!failuresOnly">{{failuresOnly?'查看全部':'只看失败'}}</button>
          <span v-if="batchRows.length">成功 {{successCount}} · 失败 {{batchRows.length-successCount}}</span>
        </div>
      </section>

    </div>
  </div>
</template>

<style scoped>
.api-detail{display:flex;flex:1;min-width:0;min-height:0}
.api-detail *{min-width:0}
.modes{display:flex;flex-direction:column;flex:none;width:85px;border-right:1px solid var(--line);padding-top:8px}
.modes button{border-radius:0;min-height:42px;gap:6px;font-size:13px}
.modes button[aria-pressed=true]{background:#eff9f6;box-shadow:inset -2px 0 var(--accent);font-weight:600;color:#037562}
.modes svg{width:16px}
.op-body{padding:18px clamp(16px,1.6vw,32px);overflow:auto;scrollbar-width:thin;flex:1}
.console{display:flex;flex-direction:column;gap:12px}
.send-row,.panel-head,.tools,.switcher,.request-actions,.response-foot,.batch-item>div,.batch-item span,.request-actions span,.batch-guide summary{display:flex;align-items:center;gap:8px}
.send-row{border:1px solid #d8e3e7;border-radius:5px;overflow:hidden;flex:none;gap:0}
.send-row b{background:#e2f6ef;color:#067361;align-self:stretch;padding:9px 16px;flex:none}
.send-row .GET{color:#1d689b;background:#eaf5ff}
.send-row code{font:13px/1.5 ui-monospace,Consolas,monospace;flex:1;padding:6px 12px;overflow-wrap:anywhere}
.send-row button{border-radius:0;align-self:stretch;flex:none}
.send-row button.primary{padding:5px 24px}
.panel{border:1px solid #dde6ea;display:flex;flex-direction:column;overflow:hidden;min-height:245px;flex:1;border-radius:6px}
.panel.short{flex:0 0 auto;min-height:0}
.console.expanded .panel{flex:1;min-height:365px}
.panel-head,.response-foot,.request-actions{flex:none;flex-wrap:wrap;padding-inline:12px}
.panel-head{min-height:42px;border-bottom:1px solid var(--line);gap:9px}
.panel-head small{font:12px ui-monospace,Consolas,monospace}
.tools{margin-left:auto;gap:2px}
.tools button,.switcher button{padding:5px 8px;min-height:28px;font-size:13px;border-radius:4px}
.switcher button{padding:7px 10px;min-height:41px;border-radius:0}
.switcher button[aria-pressed=true]{box-shadow:inset 0 -2px var(--accent);color:#067361;font-weight:600}
.tools .icon{padding:4px;min-width:27px}
.tools svg{width:15px;height:15px}
.input-body{display:flex;flex:1;min-height:0}
.panel pre,.request-editor{margin:0;padding:12px 15px;color:#244255;font:13px/22px ui-monospace,Consolas,monospace;tab-size:2}
.panel pre{white-space:pre-wrap;overflow-wrap:anywhere}
.panel .numbers{overflow:hidden;flex:none;padding-inline:12px;color:#8598a2;text-align:right;user-select:none;background:#f4f7f8;border-right:1px solid #e4eced}
.panel pre,.request-editor,.batch-results,.headers,.code-slot{flex:1;min-height:0;overflow:auto;scrollbar-width:thin}
.request-editor{width:100%;border:0;resize:none;outline-offset:-2px;outline-color:var(--accent);background:#fff;white-space:pre}
.request-editor[aria-invalid=true]{box-shadow:inset 0 0 0 1px #ce644f}
.request-actions,.response-foot{border-top:1px solid var(--line);padding-block:5px;min-height:39px;font-size:12px;color:#607783;gap:7px 13px}
.request-actions span,.response-foot span:first-child{margin-right:auto;overflow-wrap:anywhere}
.request-actions>button{min-height:26px;padding:2px 6px;font-size:13px}
.request-actions>button:not(.primary){color:#057463}
.headers{padding:10px 16px;overflow-wrap:anywhere}
.headers div{display:grid;grid-template-columns:32% minmax(0,1fr);padding:7px;border-bottom:1px solid var(--line);font-size:13px}
.code-slot{padding:10px 15px}
.code-slot :deep(.code-sample){margin:0}
.panel p,.batch-guide p{font-size:13px;color:#5d7380;line-height:1.7;overflow-wrap:anywhere}
.task-inputs{display:grid;gap:7px;padding:14px}
.task-inputs label{font-size:13px;font-weight:600}
.task-inputs input{padding:8px 12px;width:100%;font:13px/1.6 ui-monospace,Consolas,monospace;border:1px solid #d4e1e5;border-radius:5px;outline-color:var(--accent)}
.task-inputs small{font-size:12px}
.task-inputs p{margin-top:2px}
.batch-guide button{display:inline-flex;min-height:26px;padding:2px 6px;font-size:13px;color:#067562;text-decoration:underline}
.batch-guide a{color:#067562}
.batch-guide{margin-top:12px;background:#eef9f6;border-radius:9px;color:#046d5d;padding:9px 13px;font-size:13px}
.batch-guide summary{cursor:pointer;font-weight:550;list-style:none}
.batch-guide summary::-webkit-details-marker{display:none}
.batch-guide summary svg{transform:rotate(-90deg);width:15px}
.batch-guide[open] summary svg{transform:none}
.batch-guide p{margin-top:8px}
.batch-guide b{color:#284a48;margin-right:6px}
.batch-guide a{text-decoration:underline}

.request-actions .option{cursor:pointer;gap:6px}
.option button.switch{width:32px;height:19px}
.option button.switch i{top:3px;left:3px;width:13px;height:13px}
.option button.switch[aria-checked=true] i{transform:translateX(13px)}
.request-actions .stop{color:#b34939;background:#fff3f1}
.no-body{display:grid;align-content:center;justify-items:center;padding:18px;text-align:center;gap:7px}
.no-body>svg{color:var(--accent);width:24px;height:24px}
.batch-results{padding:0 15px}
.batch-item{padding:13px 0}
.batch-item+.batch-item{border-top:1px solid #edf1f2}
.batch-item>div{margin-bottom:6px}
.batch-item>div>code{margin-right:auto}
.batch-item .icon{min-width:22px;min-height:22px;padding:2px}
.batch-item .icon svg{width:14px;height:14px}
.filter-errors{min-height:25px;padding:1px 5px;color:var(--accent);font-size:12px}
.filter-errors[aria-pressed=true]{background:var(--faint)}
.batch-item code{font-weight:600;color:#304857}
.batch-item p{white-space:pre-wrap}
.batch-item span{flex:none;font-size:12px;gap:5px}
.batch-item span svg{width:14px}
.success{color:#067561}
.error,.panel pre.error{color:#b54637}

.spin{animation:spin 1s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
@media(max-width:1100px){
  .modes{width:68px}
  .modes button{padding-inline:6px}
  .op-body{padding:14px}
}
@media(max-width:760px){
  .api-detail{flex-direction:column}
  .modes{flex-direction:row;width:100%;border-right:none;padding:0 10px;border-bottom:1px solid var(--line)}
  .modes button{min-height:36px;padding-inline:15px}
  .modes button[aria-pressed=true]{box-shadow:inset 0 -2px var(--accent);background:#fff}
  .op-body{padding:12px}
  .send-row{flex-wrap:wrap}
  .send-row code{font-size:12px;padding:6px}
  .send-row button.primary,.send-row b{padding:6px 9px}
  .send-row button.primary svg,.panel-head small{display:none}
  .switcher{gap:0;flex-wrap:wrap}
  .panel-head,.request-actions,.response-foot{gap:4px;padding-inline:6px}
  .tools button,.switcher button{font-size:12px;padding:4px}
  .panel pre,.request-editor{padding:8px;font-size:12px}
  .panel .numbers{padding-inline:6px}
  .panel{min-height:275px}
  .task-inputs{padding:10px}
  .panel-head{padding-block:3px}
  .switcher button{min-height:30px}
}
</style>
