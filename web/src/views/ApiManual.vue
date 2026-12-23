<script setup>
import {computed,ref} from 'vue';
import {Copy,Play} from 'lucide-vue-next';
import {schemaFields,statusNotes} from '../apiReference.js';
import {copyText} from '../ui.js';
import ApiFields from './ApiFields.vue';
import ApiJson from './ApiJson.vue';
const {op,spec,initial,auth}=defineProps({op:Object,spec:Object,initial:String,auth:String});
defineEmits(['debug']);
const operation=op.operation;
const endpoint=window.location.origin+op.path;
const request=operation.requestBody?.content?.['application/json'];
const success=(operation.responses[200]||operation.responses[202]).content;
const requestFields=[
  ...(operation.parameters||[]).map(p=>({name:p.name,location:p.in,type:p.schema.type,description:p.description,required:p.required,parents:[]})),
  ...schemaFields(spec,request?.schema),
];
const responseFields=schemaFields(spec,op.id==='streamRewriteTask'?spec.components.schemas.RewriteTaskStatus:success['application/json']?.schema,true);
const responseType=ref(Object.keys(success)[0]);
const example=computed(()=>{
  const data=success[responseType.value]?.example;
  return typeof data==='string'?data:JSON.stringify(data,null,2);
});
const codes=Object.entries(operation.responses).map(([code,info])=>({
  code,description:code==='404'&&op.slug.startsWith('tasks')?'任务不存在、已过期或无权读取。':statusNotes[code]||info.description,
  schema:info.content?.['application/json']?.schema?.$ref?.split('/').at(-1)||Object.keys(info.content||{})[0]||'—',
}));
function copyDocument(){
  const fields=rows=>rows.map(r=>'- '+r.name+' ('+r.type+(r.required?'，必填':'')+') '+r.description).join('\n');
  const doc=['# '+op.title,op.method+' '+endpoint,operation.description,'## 请求参数',fields(requestFields)||'无需请求参数',
    initial&&'~~~json\n'+initial+'\n~~~','## 响应状态',codes.map(c=>'- '+c.code+' '+c.description).join('\n'),
    '## 响应参数',fields(responseFields),'## 响应示例','~~~\n'+example.value+'\n~~~'].filter(Boolean).join('\n\n');
  copyText(doc,'已复制 Markdown 接口文档');
}
</script>

<template>
  <article class="manual">
    <div class="doc-title">
      <h2>{{op.title}}</h2>
      <button @click="copyDocument"><Copy/>复制文档</button>
      <button title="复制接口地址" aria-label="复制接口地址" @click="copyText(endpoint,'已复制接口地址')"><Copy/>复制地址</button>
      <button class="try" @click="$emit('debug')"><Play/>去调试</button>
    </div>
    <div class="doc-path" :class="op.method"><b>{{op.method}}</b><code>{{op.path}}</code></div>
    <div class="media-types">
      <span>请求类型 <code>{{request?'application/json':'无请求体'}}</code></span>
      <span>响应类型 <code>{{Object.keys(success).join(' / ')}}</code></span>
      <span>鉴权 <code>{{auth}}</code></span>
    </div>
    <p class="description">{{operation.description}}</p>
    <slot name="guide"/>
    <ApiFields :rows="requestFields" title="请求参数"/>
    <section v-if="initial">
      <h3>请求示例<button @click="copyText(initial,'已复制请求示例')"><Copy/>复制</button></h3>
      <ApiJson :value="initial"/>
    </section>
    <section class="statuses">
      <h3>响应状态</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>状态码</th><th>说明</th><th>Schema</th></tr></thead>
          <tbody><tr v-for="row in codes" :key="row.code">
            <td><code :class="{ok:row.code.startsWith('2')}">{{row.code}}</code></td><td>{{row.description}}</td><td>{{row.schema}}</td>
          </tr></tbody>
        </table>
      </div>
    </section>
    <ApiFields :rows="responseFields" title="响应参数" response/>
    <section class="response-example">
      <h3>响应示例
        <select v-if="Object.keys(success).length>1" v-model="responseType" aria-label="响应示例类型">
          <option v-for="(_,type) in success" :key="type">{{type}}</option>
        </select>
        <button @click="copyText(example,'已复制响应示例')"><Copy/>复制</button>
      </h3>
      <ApiJson :value="example"/>
    </section>
    <slot/>
  </article>
</template>

<style scoped>
.manual{min-width:0}
.doc-title,.doc-path,.media-types,h3{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.doc-title h2{margin-right:auto;font-size:19px;font-weight:600}
button{color:#057665;font-weight:400;font-size:13px;gap:5px;padding:4px 8px;min-height:30px}
button svg{width:14px;height:14px}
.try{background:#e8f7f3;border:1px solid #cae9e1;border-radius:6px}
.doc-path{flex-wrap:nowrap;border-radius:5px;overflow:hidden;background:#eaf8f3;margin:13px 0;color:#17513f}
.doc-path b{color:#fff;background:#078675;width:75px;padding:8px 0;align-self:stretch;text-align:center;flex:none}
.doc-path.GET{background:#edf6ff;color:#194d79}
.GET b{background:#2376b8}
.doc-path code{padding:5px 8px;overflow-wrap:anywhere;font:14px ui-monospace,Consolas,monospace}
.media-types{font-size:13px;color:#637783;gap:6px 36px}
.media-types code{color:#25445a;margin-left:5px;overflow-wrap:anywhere;font:13px ui-monospace,Consolas,monospace}
.description{font-size:14px;line-height:1.75;color:#435c67;margin-top:12px}
section,.manual :deep(.schema){margin-top:22px}
h3{margin:0 0 10px 0;font-size:15px;line-height:21px;border-left:3px solid var(--accent);padding-left:9px}
h3 button{margin-left:auto;min-height:20px;padding:0 6px}
select{font-size:12px;background:white;border:1px solid var(--line);border-radius:4px}
.table-wrap,pre{border-radius:5px;border:1px solid var(--line);overflow:auto}
table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:13px;color:#435c68}
th,td{text-align:left;padding:9px 12px;overflow-wrap:anywhere}
th{font-weight:550;background:#f6f9fa}
th:first-child{width:15%}
th:last-child{width:24%}
td{border-top:1px solid var(--line)}
td code{color:#9e4a35}
td code.ok{color:#047564}
pre{white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.65 ui-monospace,Consolas,monospace;color:#23455a;padding:14px 18px;background:#f8fafc;max-height:420px;scrollbar-width:thin}
@media(max-width:760px){
  .doc-title{gap:4px}
  .doc-title h2{font-size:17px;width:100%}
  button{font-size:12px;padding:3px 6px}
  .doc-path b{width:55px}
  .doc-path code{padding-left:0;font-size:12px}
  th,td{font-size:12px;padding:7px}
  th:first-child{width:20%}
  .description{font-size:13px}
  pre{padding:10px;font-size:12px}
}
</style>
