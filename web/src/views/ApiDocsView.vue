<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import {useRoute} from 'vue-router';
import { BookOpen, Braces, Check, Copy, Download, Play, ShieldCheck, Wifi } from 'lucide-vue-next';
import WorkspacePage from '../WorkspacePage.vue';
import SecretInput from '../SecretInput.vue';
import { copyText } from '../ui.js';
import {loginRequired} from '../api.js';

const props=defineProps({workspace:Object});
const w=props.workspace;
defineEmits(['close']);
const spec=ref(null),error=ref(''),loading=ref(true);
const route=useRoute();
const endpoints={'GET /v1/models':'models','POST /api/v1/rewrite':'rewrite','POST /api/v1/rewrite/batch':'batch'};
const link=key=>endpoints[key]?'/api-docs/'+endpoints[key]:'/api-docs';
const requestBody=ref(''),responseBody=ref(''),responseStatus=ref(''),apiKey=ref(''),running=ref(false),language=ref('curl');
const base=window.location.origin;
const methods=['GET','POST','PUT','DELETE','PATCH'];
const operations=computed(()=>{
  const out=[];
  for(const [path,item] of Object.entries(spec.value?.paths||{}))for(const method of methods){
    const operation=item[method.toLowerCase()];
    if(operation)out.push({path,method,operation,key:method+' '+path,group:operation.tags?.[0]||'其他接口'});
  }
  return out;
});
const active=computed(()=>operations.value.find(x=>link(x.key)===route.path.replace(/\/$/,''))||operations.value[0]);
defineExpose({busy:running});
const trustedNoKey=computed(()=>active.value?.operation.security?.length===0);
const keyRequired=computed(()=>active.value?.operation.security?.every(s=>s.bearerApiKey)&&!trustedNoKey.value);
function resolveSchema(schema){
  if(!schema?.$ref)return schema||{};
  const path=schema.$ref.replace(/^#\//,'').split('/');
  return path.reduce((value,key)=>value?.[key],spec.value)||{};
}
const requestFields=computed(()=>{
  const schema=resolveSchema(active.value?.operation?.requestBody?.content?.['application/json']?.schema),rows=[];
  function visit(node,prefix='',depth=0){
    node=resolveSchema(node);
    const required=new Set(node.required||[]);
    for(const [key,raw] of Object.entries(node.properties||{})){
      const prop=resolveSchema(raw),name=prefix+key;
      let type=prop.type||raw.$ref?.split('/').at(-1)||'object';
      if(prop.type==='array'){
        const item=resolveSchema(prop.items);
        type='array'+(item.type==='object'||item.properties?'':'<'+(item.type||'object')+'>');
      }
      const description=[prop.description,prop.enum?('可选值：'+prop.enum.join(' / ')):''].filter(Boolean).join(' ');
      rows.push({name,type,required:required.has(key),description});
      if(depth<2&&prop.properties)visit(prop,name+'.',depth+1);
      if(depth<2&&prop.type==='array'&&resolveSchema(prop.items).properties)visit(prop.items,name+'[].',depth+1);
    }
  }
  if(schema.properties)visit(schema);
  return rows;
});
const groups=computed(()=>{
  const map=new Map();
  for(const item of operations.value){if(!map.has(item.group))map.set(item.group,[]);map.get(item.group).push(item)}
  return [...map.entries()];
});
const methodClass=method=>method.toLowerCase();
const endpointBase=computed(()=>base+active.value?.path);
function model(){return w.channel?.routeName||w.generalChannels?.[0]?.model||'YOUR_MODEL'}
function exampleFor(item){
  const raw=item?.operation?.requestBody?.content?.['application/json']?.example;
  if(!raw)return '';
  return JSON.stringify({...raw,...(Object.hasOwn(raw,'model')?{model:item.path.startsWith('/api/v1/rewrite')?'rewrite':model()}:{})},null,2);
}
watch(active,item=>{requestBody.value=exampleFor(item);responseBody.value='';responseStatus.value='';},{immediate:true});
async function loadSpec(){
  loading.value=true;error.value='';
  try{const res=await fetch('/openapi.json',{cache:'no-store'});if(!res.ok)throw Error('读取 OpenAPI 文档失败（'+res.status+'）');spec.value=await res.json();}
  catch(e){error.value=e.message||'读取 OpenAPI 文档失败。'}
  finally{loading.value=false;}
}
function requestOptions(){
  const item=active.value,headers={Accept:'application/json'};
  if(apiKey.value.trim())headers.Authorization='Bearer '+apiKey.value.trim();
  const options={method:item.method,headers};
  if(item.operation.requestBody){
    headers['Content-Type']='application/json';
    options.body=requestBody.value;
  }
  return options;
}
async function tryRequest(){
  if(!active.value||running.value)return;
  if(active.value.operation.requestBody){try{JSON.parse(requestBody.value)}catch(e){responseStatus.value='JSON 无效';responseBody.value=e.message;return}}
  running.value=true;responseBody.value='';responseStatus.value='';
  try{
    const res=await fetch(endpointBase.value,requestOptions());
    const text=await res.text();
    let output=text;
    try{output=JSON.stringify(JSON.parse(text),null,2)}catch{}
    responseStatus.value=res.status+' '+res.statusText;
    responseBody.value=output||'(空响应)';
  }catch(e){responseStatus.value='请求失败';responseBody.value=e.message||String(e);}
  finally{running.value=false;}
}
const snippets=computed(()=>{
  const item=active.value;if(!item)return {};
  const url=endpointBase.value,body=requestBody.value||'{}',token='YOUR_API_KEY';
  const pythonPayload=JSON.stringify(body);
  const omitKey=trustedNoKey.value;
  return {
    curl:`curl -X ${item.method} '${url}' \\\n  ${omitKey?'':`-H 'Authorization: Bearer ${token}' \\\n  `}-H 'Content-Type: application/json'${item.operation.requestBody?` \\\n  -d '${body.replaceAll("'","'\\''")}'`:''}`,
    javascript:`const response = await fetch('${url}', {\n  method: '${item.method}',\n  headers: {\n    ${omitKey?'':`Authorization: 'Bearer ${token}',\n    `}'Content-Type': 'application/json'\n  }${item.operation.requestBody?`,\n  body: JSON.stringify(${body})`:''}\n});\nconst result = await response.json();`,
    python:`import json\nimport requests\n\nresponse = requests.${item.method.toLowerCase()}(\n    '${url}'${omitKey?'':`,\n    headers={'Authorization': 'Bearer ${token}'}`}${item.operation.requestBody?`,\n    json=json.loads(${pythonPayload})`:''}\n)\nprint(response.json())`,
  };
});
const snippet=computed(()=>snippets.value[language.value]||'');
function copyOpenApi(){return copyText(base+'/openapi.json','已复制 OpenAPI 文档地址');}
onMounted(loadSpec);
</script>

<template>
  <WorkspacePage title="API 文档" :busy="running" @back="$emit('close')">
    <template #actions>
      <a class="openapi-link" href="/openapi.json" target="_blank" rel="noreferrer"><Download/>OpenAPI JSON</a>
      <button class="secondary" @click="copyOpenApi"><Copy/>复制地址</button>
    </template>

    <div v-if="loading" class="api-message">正在读取接口文档…</div>
    <div v-else-if="error" class="api-message error">{{error}}</div>
    <template v-else>
      <section class="api-intro">
        <div class="intro-copy">
          <div class="badges"><span>OpenAPI {{spec.openapi}}</span><span>{{spec.info.version}}</span></div>
          <h2>小鱼写作台 API</h2>
          <p>把现有模型渠道接入应用、脚本和自动化流程。基础聊天接口兼容 OpenAI Chat Completions，文章改写接口额外提供体裁、格式和保护规则。</p>
        </div>
        <div class="server-url"><small>当前服务</small><code>{{base}}</code><span><i/>{{trustedNoKey?'可信局域网免密调用':keyRequired?'调用需填写 API Key':'本机接口已就绪'}}</span></div>
      </section>

      <div class="api-grid">
        <aside class="api-menu" aria-label="API 端点">
          <div v-if="trustedNoKey" class="api-key"><ShieldCheck/><span><b>免密调用</b><small>当前地址无需 API Key。仅限可信内网使用。</small></span></div>
          <div v-else class="api-key"><ShieldCheck/><span>
            <label for="docs-api-key"><b>访问凭证</b></label>
            <small>填写工作台提供的 API Key，程序会自动加上 Bearer 前缀。</small>
            <SecretInput id="docs-api-key" label="API Key" v-model="apiKey" autocomplete="off" :disabled="running"
              :placeholder="keyRequired?'请输入 API Key':'本机默认可留空'" aria-label="API Key"/>
          </span></div>
          <section v-for="[group,items] in groups" :key="group">
            <h3>{{group}}</h3>
            <button v-for="item in items" :key="item.key" class="endpoint-link" :class="{active:active===item}"
              @click="$router.push(link(item.key))"><span :class="['verb',methodClass(item.method)]">{{item.method}}</span><code>{{item.path}}</code></button>
          </section>
          <details class="remote-help">
            <summary><Wifi/>局域网调用 API</summary>
            <p>在「设置 → 局域网访问」中查看 Base URL 和认证方式。网页访问码只用于登录。</p>
            <p>OpenAI 客户端的 Base URL 以 <code>/v1</code> 结尾。单篇和批量改写使用 <code>/api/v1/rewrite</code> 和 <code>/api/v1/rewrite/batch</code>。</p>
          </details>
        </aside>

        <main v-if="active" class="api-detail">
          <header class="operation-head">
            <div><span :class="['verb',methodClass(active.method)]">{{active.method}}</span><code class="path">{{active.path}}</code></div>
            <h2>{{active.operation.summary}}</h2>
            <p>{{active.operation.description||''}}</p>
          </header>
          <div class="doc-block" v-if="active.operation.requestBody">
            <h3><BookOpen/>请求 JSON</h3>
            <p class="field-note">{{active.operation.requestBody.required?'请求体为必填项。':'请求体为可选项。'}}可编辑下面的示例，再用当前渠道直接调用。</p>
            <div v-if="requestFields.length" class="param-wrap">
              <table><thead><tr><th>字段</th><th>类型</th><th>要求</th><th>说明</th></tr></thead>
                <tbody><tr v-for="field in requestFields" :key="field.name"><td><code>{{field.name}}</code></td><td>{{field.type}}</td><td>{{field.required?'必填':'可选'}}</td><td>{{field.description||'—'}}</td></tr></tbody>
              </table>
            </div>
            <textarea v-model="requestBody" class="request-editor" spellcheck="false" aria-label="请求 JSON"/>
          </div>
          <div class="doc-block" v-else>
            <h3><BookOpen/>请求参数</h3><p>此接口不需要请求体。</p>
          </div>
          <div class="request-actions">
            <button class="primary" :disabled="running" @click="tryRequest"><Play/>{{running?'请求中…':'在线调试'}}</button>
            <span>请求地址 <code>{{endpointBase}}</code></span>
          </div>
          <div class="doc-block response-block">
            <h3>响应{{responseStatus?' · '+responseStatus:''}}</h3>
            <pre>{{responseBody||'运行请求后，响应会显示在这里。'}}</pre>
          </div>
          <div class="doc-block code-sample">
            <div class="sample-head"><h3>代码示例</h3><div role="tablist" aria-label="代码语言">
              <button v-for="[id,label] in [['curl','Shell'],['javascript','Node.js'],['python','Python']]" :key="id" :aria-selected="language===id" @click="language=id">{{label}}</button>
            </div></div>
            <pre>{{snippet}}</pre>
          </div>
          <div class="doc-block security-note">
            <h3><ShieldCheck/>认证与部署</h3>
            <p v-if="loginRequired">已开启登录鉴权。在「设置 → 登录与安全」中管理 API Key。包括本机在内的所有客户端都需发送 <code>Authorization: Bearer &lt;API Key&gt;</code>，网页登录状态不能代替密钥。</p>
            <p v-else>本机默认免 Key。启用 <code>XIAOYU_TRUST_LAN</code> 后，私有 IPv4 设备也可免密调用。若显式配置 <code>XIAOYU_API_KEY</code>，所有客户端均需发送 <code>Authorization: Bearer &lt;API Key&gt;</code>。普通访问码模式下，请使用独立的局域网 API Key。</p>
          </div>
        </main>
      </div>
    </template>
  </WorkspacePage>
</template>

<style scoped>
.api-intro{display:grid;grid-template-columns:minmax(0,1fr) minmax(220px,.45fr);gap:22px;align-items:center;margin-bottom:18px;padding:22px 24px;border:1px solid #dfe8e9;border-radius:15px;background:#fff}
.badges{display:flex;gap:7px;margin-bottom:9px}.badges span{padding:2px 8px;border-radius:6px;background:#eff6f4;color:#397166;font-size:11px}
.intro-copy h2{font-size:22px;margin-bottom:5px}.intro-copy p,.field-note,.operation-head p,.security-note p{color:#637580;line-height:1.65}
.server-url{display:grid;gap:5px;min-width:0;padding:12px 14px;background:#f5f8f9;border-radius:10px}.server-url small{font-size:12px}.server-url code{overflow-wrap:anywhere}.server-url span{display:flex;align-items:center;gap:7px;color:#09836f;font-size:12px}.server-url i{width:7px;height:7px;border-radius:50%;background:#17ae7c}
.api-grid{display:grid;grid-template-columns:minmax(220px,270px) minmax(0,1fr);gap:18px;align-items:start}
.api-menu,.api-detail{min-width:0;border:1px solid #dfe8e9;border-radius:14px;background:#fff;overflow:hidden}
.api-menu{position:sticky;top:14px;padding:13px}.api-menu section{display:grid;gap:4px;margin:16px 0}.api-menu section h3{margin:0 0 4px;padding:0 7px;color:#71808a;font-size:12px;font-weight:650}
.api-key{display:grid;grid-template-columns:20px minmax(0,1fr);gap:9px;padding:10px;background:#f5f8f9;border-radius:9px;color:#4d636f}.api-key>span{display:grid;grid-template-columns:minmax(0,1fr);gap:5px}.api-key b{font-size:13px}.api-key small{font-size:11px;line-height:1.5}.api-key :deep(input){padding:8px 9px;border:1px solid var(--line);border-radius:7px;background:#fff;font-size:13px}
.endpoint-link{display:grid;grid-template-columns:44px minmax(0,1fr);justify-content:start;gap:8px;width:100%;min-height:36px;padding:5px 7px;text-align:left}.endpoint-link code{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px}.endpoint-link.active{background:#e9f7f3;color:#067b68}.verb{display:inline-flex;align-items:center;justify-content:center;min-width:43px;padding:2px 5px;border-radius:4px;font-size:10px;font-weight:750;letter-spacing:.2px}.verb.get{color:#1676b8;background:#e9f4fd}.verb.post{color:#07836c;background:#e5f6ef}.verb.put{color:#b36b0a;background:#fff5e1}.verb.delete{color:#b44343;background:#fff0ed}.path{overflow-wrap:anywhere;font-size:13px}
.api-detail{padding:22px 24px}.operation-head{padding-bottom:18px;border-bottom:1px solid var(--line)}.operation-head>div{display:flex;align-items:center;gap:10px;margin-bottom:9px}.operation-head h2{margin:0 0 5px;font-size:20px}.doc-block{padding:17px 0;border-bottom:1px solid #edf1f2}.doc-block h3{display:flex;align-items:center;gap:7px;margin:0 0 8px;font-size:14px}.doc-block h3 .lucide{width:16px;height:16px;color:#087c69}.field-note{margin-bottom:9px;font-size:12px}
.request-editor{width:100%;min-height:220px;resize:vertical;padding:12px;border:1px solid #dfe7e8;border-radius:9px;background:#12191d;color:#e6f0ed;font:12px/1.6 ui-monospace,SFMono-Regular,Consolas,monospace;tab-size:2}
.param-wrap{max-height:220px;overflow:auto;margin:9px 0 12px;border:1px solid #e4ebec;border-radius:8px}.param-wrap table{width:100%;border-collapse:collapse;font-size:11px}.param-wrap th,.param-wrap td{padding:7px 8px;border-bottom:1px solid #edf1f2;text-align:left;vertical-align:top}.param-wrap th{position:sticky;top:0;background:#f4f7f8;color:#61737e;font-weight:650}.param-wrap td:first-child{white-space:nowrap}.param-wrap td:last-child{color:#667883}
.request-actions{display:flex;align-items:center;gap:15px;padding:14px 0}.request-actions .primary{min-height:37px}.request-actions>span{min-width:0;color:#697983;font-size:12px;overflow-wrap:anywhere}.request-actions code{color:#263f49}
.response-block pre,.code-sample>pre{max-height:330px;overflow:auto;padding:13px;border-radius:9px;background:#12191d;color:#d8e8e4;font:12px/1.6 ui-monospace,SFMono-Regular,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
.sample-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:9px}.sample-head h3{margin:0}.sample-head [role=tablist]{display:flex;gap:2px;padding:3px;border-radius:8px;background:#f0f4f4}.sample-head button{min-height:28px;padding:3px 8px;font-size:11px}.sample-head button[aria-selected=true]{background:#fff;color:var(--accent);box-shadow:0 1px 3px #102d3914}
.security-note{border:0}.security-note p{font-size:12px}.remote-help{padding:9px 7px;border-top:1px solid #edf1f2}.remote-help summary{display:flex;align-items:center;gap:6px;color:#475d68;font-size:12px;cursor:pointer}.remote-help summary .lucide{width:15px;height:15px}.remote-help p{margin:8px 0;color:#647782;font-size:11px;line-height:1.55}.remote-help pre{padding:8px;border-radius:6px;background:#172127;color:#e1eeea;font-size:10px;white-space:pre-wrap}.api-message{padding:16px;border-radius:9px;background:#fff}.api-message.error{color:#b5433f}
@media(max-width:860px){.api-grid{grid-template-columns:minmax(190px,230px) minmax(0,1fr);gap:12px}.api-detail{padding:18px}.api-intro{grid-template-columns:1fr}}
@media(max-width:650px){.api-grid{grid-template-columns:1fr}.api-menu{position:static}.api-menu section{grid-template-columns:repeat(2,minmax(0,1fr))}.api-menu section h3{grid-column:1/-1}.api-key{grid-template-columns:20px minmax(0,1fr)}.request-actions{align-items:flex-start;flex-direction:column}.api-detail{padding:14px}}
</style>
