<script setup>
import {computed,nextTick,onMounted,onUnmounted,ref,watch} from 'vue';
import {useRoute,useRouter} from 'vue-router';
import {ArrowLeft,ChevronLeft,ChevronRight,Copy,FileJson,House,KeyRound,LoaderCircle,PanelLeftClose,PanelLeftOpen,ShieldCheck,X} from 'lucide-vue-next';
import SecretInput from '../SecretInput.vue';
import KeyReceipt from '../KeyReceipt.vue';
import ApiCatalog from './ApiCatalog.vue';
import ApiOperation from './ApiOperation.vue';
import {api,loginRequired} from '../api.js';
import {copyText} from '../ui.js';
import {apiOperations} from '../apiReference.js';

const {workspace:w}=defineProps({workspace:Object});
const emit=defineEmits(['close']);
const route=useRoute(),router=useRouter();
const base=window.location.origin;
const spec=ref(null),error=ref(''),loading=ref(true),account=ref(null),apiKey=ref('');
const operations=computed(()=>apiOperations(spec.value));
const active=computed(()=>operations.value.find(op=>op.href===route.path.replace(/\/$/,'')));
const security=computed(()=>(active.value||operations.value[0])?.operation.security);
const trustedNoKey=computed(()=>security.value?.length===0);
const keyRequired=computed(()=>!trustedNoKey.value&&security.value?.every(item=>item.bearerApiKey));
const accessLabel=computed(()=>trustedNoKey.value?'可信局域网免密调用':keyRequired.value?'调用需填写 API Key':'本机默认免密调用');
const apiAuth=computed(()=>keyRequired.value||(!trustedNoKey.value&&!!apiKey.value.trim()));
const tabs=ref([]),strip=ref(null),viewer=ref(null),lastTask=ref('');
const canScrollLeft=ref(false),canScrollRight=ref(false);
function checkStrip(){
  const el=strip.value;
  if(!el)return;
  canScrollLeft.value=el.scrollLeft>1;
  canScrollRight.value=el.scrollLeft+el.clientWidth<el.scrollWidth-1;
}
let observer;
watch(strip,el=>{
  observer?.disconnect();
  if(!el)return;
  observer=new ResizeObserver(checkStrip);
  observer.observe(el);
});
watch(()=>tabs.value.length,checkStrip,{flush:'post'});
const current=computed(()=>tabs.value.find(tab=>tab.op.id===active.value?.id));
const running=computed(()=>!!viewer.value?.busy);
const compact=window.matchMedia('(max-width:900px)');
const mobile=ref(compact.matches),collapsed=ref(false),drawer=ref(false);
const showTree=computed(()=>mobile.value?drawer.value:!collapsed.value);
function layout(){mobile.value=compact.matches;drawer.value=false;}
function toggleTree(){
  if(mobile.value)drawer.value=!drawer.value;
  else collapsed.value=!collapsed.value;
}
function back(){
  if(drawer.value)drawer.value=false;
  else if(viewer.value?.expanded)viewer.value.collapse();
  else emit('close');
}
defineExpose({busy:running,back});
watch(active,async op=>{
  if(op&&!current.value){
    tabs.value.push({op,state:{taskId:lastTask.value},debug:route.query.view==='debug'});
  }
  drawer.value=false;
  await nextTick();
  strip.value?.querySelector('[aria-current="page"]')?.scrollIntoView({block:'nearest',inline:'nearest'});
},{immediate:true});
async function select(op){
  drawer.value=false;
  if(op?.id!==active.value?.id)await router.push(op?.href||'/api-docs');
}
async function close(tab){
  if(running.value)return;
  const index=tabs.value.indexOf(tab);
  if(index<0)return;
  if(tab===current.value){
    await select((tabs.value[index+1]||tabs.value[index-1])?.op);
    if(tab===current.value)return;
  }
  tabs.value.splice(index,1);
}
function scrollTabs(direction){
  strip.value?.scrollBy({left:direction*strip.value.clientWidth*.75,behavior:'smooth'});
}
async function inspect(id,options={}){
  const target=operations.value.find(op=>op.id===id);
  if(!target||running.value)return;
  await select(target);
  if(active.value!==target)return;
  current.value.debug=true;
  await nextTick();
  await viewer.value?.prepare(options);
}
async function loadSpec(){
  loading.value=true;error.value='';
  try{
    const res=await fetch('/openapi.json',{cache:'no-store'});
    if(!res.ok)throw Error('读取 OpenAPI 文档失败（'+res.status+'）');
    spec.value=await res.json();
    if(!operations.value.length||route.params.endpoint&&!active.value)throw Error('接口文档缺少当前接口。');
  }catch(e){error.value=e.message||'读取 OpenAPI 文档失败。';}
  finally{loading.value=false;}
}
onMounted(()=>{
  loadSpec();
  compact.addEventListener('change',layout);
  if(loginRequired.value&&!w.remoteDesk){
    api.auth().then(state=>account.value=state).catch(()=>{account.value={unavailable:true};});
  }
});
onUnmounted(()=>{observer?.disconnect();compact.removeEventListener('change',layout);});
</script>

<template>
  <main class="api-page" aria-label="API 文档">
    <header class="api-heading">
      <button class="icon tree-toggle" :aria-label="showTree?'收起接口目录':'展开接口目录'" :aria-expanded="showTree" :title="showTree?'收起接口目录':'展开接口目录'" @click="toggleTree">
        <PanelLeftClose v-if="showTree"/><PanelLeftOpen v-else/>
      </button>
      <h1>API 文档</h1>
      <span v-if="spec" class="version">OpenAPI {{spec.openapi}}</span>
      <div class="credentials" v-if="spec">
        <span class="server-url" :title="accessLabel"><ShieldCheck/>{{accessLabel}}</span>
        <SecretInput v-if="!trustedNoKey" id="docs-api-key" label="API Key" v-model="apiKey" autocomplete="off" :disabled="running"
          :placeholder="keyRequired?'请输入 API Key':'API Key（可选）'" aria-label="API Key" title="自动添加 Bearer 前缀，密钥仅在当前页面使用"/>
        <template v-if="!w.remoteDesk">
          <KeyReceipt v-if="loginRequired&&account?.apiMode==='account'" :disabled="running" :state="account" @migrated="account.apiKeyCopyable=true"/>
          <RouterLink :to="loginRequired?'/settings/security':'/settings/network'" :aria-label="loginRequired?'管理 API Key':'局域网访问设置'" :title="loginRequired?'管理 API Key':'局域网访问设置'"><KeyRound/></RouterLink>
        </template>
      </div>
      <a class="openapi-link" href="/openapi.json" target="_blank" rel="noreferrer" aria-label="OpenAPI JSON" title="OpenAPI JSON"><FileJson/><span>OpenAPI JSON</span></a>
      <button class="back" :disabled="running" @click="emit('close')"><ArrowLeft/>返回创作</button>
    </header>
    <div v-if="loading" class="api-message"><LoaderCircle/>正在读取接口文档…</div>
    <div v-else-if="error" class="api-message" role="alert">{{error}}<button class="secondary" @click="loadSpec">重新加载</button></div>
    <div v-else class="page-body">
      <button v-if="mobile&&drawer" class="shade" aria-label="关闭目录" @click="drawer=false"></button>
      <ApiCatalog v-if="showTree" :operations="operations" :active="active" @select="select"/>
      <div class="api-main" :inert="mobile&&drawer">
        <nav class="tabs" aria-label="已打开的文档">
          <button class="scroll" :disabled="!canScrollLeft" aria-label="向左滚动标签" @click="scrollTabs(-1)"><ChevronLeft/></button>
          <div class="tab-strip" ref="strip" @scroll="checkStrip" @wheel.prevent="strip.scrollLeft+=$event.deltaY||$event.deltaX">
            <button class="tab-home" :aria-current="!active?'page':undefined" @click="select(null)"><House/>首页</button>
            <div class="tab" v-for="tab in tabs" :key="tab.op.id" :class="{selected:tab===current}" @auxclick.middle.prevent="close(tab)">
              <button :aria-current="tab===current?'page':undefined" :title="tab.op.path" @click="select(tab.op)">{{tab.op.title}}</button>
              <button class="tab-close" :disabled="running" :aria-label="'关闭'+tab.op.title" @click="close(tab)"><X/></button>
            </div>
          </div>
          <button class="scroll" :disabled="!canScrollRight" aria-label="向右滚动标签" @click="scrollTabs(1)"><ChevronRight/></button>
        </nav>
        <ApiOperation v-if="current" :key="current.op.id" ref="viewer" :tab="current" :spec="spec" :api-key="apiKey"
          :auth="apiAuth" :key-required="keyRequired" :model="w.channel?.routeName||w.generalChannels?.[0]?.model||'YOUR_MODEL'"
          @inspect="inspect" @task="lastTask=$event"/>
        <div v-else class="api-home">
          <div class="title"><h2>{{spec.info.title}}</h2><span>v{{spec.info.version}}</span></div>
          <div class="base-line">
            <button title="复制服务地址" aria-label="复制服务地址" @click="copyText(base,'已复制服务地址')">{{base}}<Copy/></button>
            <button title="复制 OpenAPI 地址" aria-label="复制 OpenAPI 地址" @click="copyText(base+'/openapi.json','已复制 OpenAPI 地址')">/openapi.json<Copy/></button>
          </div>
          <p class="guide">批量处理文章时，先<RouterLink to="/api-docs/tasks">提交异步任务</RouterLink>，再用批次 ID <RouterLink to="/api-docs/tasks/events">订阅实时进度</RouterLink>，用文章任务 ID <RouterLink to="/api-docs/tasks/item">取回单篇结果</RouterLink>。</p>
          <div class="index-title"><h3>接口总览</h3><span>{{operations.length}} 个接口</span></div>
          <div class="summary-table">
            <div class="heading"><span>请求方式</span><span>接口名称</span><span>请求路径</span><span>说明</span></div>
            <div v-for="op in operations" :key="op.id" class="summary-entry">
              <RouterLink :to="op.href" class="operation-row">
                <b :class="op.method">{{op.method}}</b><strong>{{op.title}}</strong><code>{{op.path}}</code><span>{{op.hint}}</span>
              </RouterLink>
              <button :aria-label="'复制'+op.title+'地址'" :title="'复制 '+base+op.path" @click="copyText(base+op.path,'已复制接口地址')"><Copy/></button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </main>
</template>

<style scoped>
.api-page{height:100dvh;display:flex;flex-direction:column;min-width:0;background:#fff;color:#263e4b}
.api-heading,.credentials,.api-heading a,.server-url,.api-message,.tabs,.tab-strip,.tab,.title,.base-line,.index-title,.summary-entry{display:flex;align-items:center;gap:10px;min-width:0}
.api-heading{min-height:var(--bar);border-bottom:1px solid var(--line);padding:10px 18px 10px 12px}
.api-heading h1{font-size:18px;white-space:nowrap}
.version,.title>span,.index-title span{color:#69808d;font-size:12px}
.api-heading a,.api-home a{color:#047765;text-decoration:none;gap:5px;font-size:13px}
.api-heading a:hover,.guide a:hover{text-decoration:underline}
.credentials{margin-left:auto;gap:9px;padding-right:10px;border-right:1px solid var(--line)}
.credentials :deep(.copy-success){display:none}
.credentials :deep(.copy-key){font-size:12px;padding:5px 8px;min-height:32px}
.credentials :deep(.secret-input){width:clamp(150px,15vw,255px);flex:1}
.credentials :deep(input){background:#fafcfc;border:1px solid #d7e1e5;border-radius:6px;font-size:13px;padding:6px 10px;outline-color:var(--accent)}
.credentials a{padding:5px;flex:none}
.server-url{color:#067760;gap:5px;font-size:12px;white-space:nowrap}
.server-url svg{width:15px}
.back{font-size:13px}
.api-message{margin:auto}
.page-body{display:flex;flex:1;min-height:0;min-width:0;position:relative}
.catalog{width:clamp(212px,16.5vw,280px);flex:none}
.api-main{display:flex;flex-direction:column;min-width:0;flex:1;min-height:0}
.tabs{padding-top:6px;background:#f5f8f9;border-bottom:1px solid var(--line);gap:2px}
.tab-strip{gap:4px;overflow-x:auto;scrollbar-width:none;flex:1}
.tab,.tab-home{flex:none;border-radius:5px 5px 0 0;gap:2px;background:#f8fafb;border:1px solid var(--line);border-bottom:none;height:36px;white-space:nowrap}
.tabs button{font-size:13px;min-height:28px;border-radius:4px}
.tabs .tab-home{gap:6px;padding-inline:15px}
.tab button:first-child{padding:3px 6px 3px 13px}
.tab svg,.tab-home svg,.summary-entry svg,.base-line svg{height:14px;width:14px}
.tabs .tab-close{min-height:22px;width:22px;margin-right:5px;padding:2px}
.tabs .tab-close:hover{background:#edf1f3}
.tabs .scroll{padding:4px;width:28px}
.tabs .scroll:disabled{opacity:.24}
.tab.selected,.tab-home[aria-current]{background:white;box-shadow:inset 0 2px var(--accent)}
.tabs [aria-current]{color:#047360;font-weight:600}
.api-home{overflow:auto;min-height:0;min-width:0;scrollbar-width:thin;padding:22px clamp(18px,2vw,38px)}
.title h2{font-size:21px}
.title>span{background:#edf3f5;padding:1px 7px;border-radius:4px}
.base-line{flex-wrap:wrap;margin:7px 0 14px;gap:4px 18px}
.base-line button{padding:0;min-height:26px;white-space:normal;overflow-wrap:anywhere;font:13px ui-monospace,Consolas,monospace}
.guide{border-left:3px solid var(--accent);background:#f0f9f6;padding:11px 14px;font-size:13px;line-height:1.8;color:#455e67}
.guide a{font-weight:600;padding:0 3px}
.index-title{margin:19px 0 10px}
.index-title h3{margin:0;font-size:16px}
.summary-table{border-radius:6px;overflow:hidden;border:1px solid var(--line)}
.heading,.summary-entry .operation-row{font-size:13px;display:grid;flex:1;min-width:0;grid-template-columns:75px 132px minmax(0,1fr) minmax(170px,27%);gap:9px;padding:11px 14px;align-items:center;color:#324c58}
.heading{background:#f6f9fa;font-weight:600;padding-right:52px;color:#586e7a}
.summary-entry{border-top:1px solid var(--line);gap:0}
.summary-entry:hover{background:#f4faf8}
.summary-entry strong{font-weight:550}
.summary-entry code{font:13px/1.5 ui-monospace,Consolas,monospace;overflow-wrap:anywhere}
.summary-entry span{color:#546c78}
.summary-entry button{padding:6px;margin-right:8px;color:#71838b}
.summary-entry b{font:700 11px/22px Arial,sans-serif;width:50px;text-align:center;border-radius:4px;color:#037561;background:#def5ec}
.summary-entry b.GET{color:#246692;background:#e7f3ff}
@media(max-width:1280px){
  .version{display:none}
  .summary-entry .operation-row,.heading{grid-template-columns:62px 112px minmax(0,1fr) 23%;padding-inline-start:11px}
  .summary-entry code{font-size:12px}
}
@media(max-width:1100px){
  .api-heading{gap:6px;padding-inline:7px}
  .openapi-link span,.heading span:last-child,.operation-row span{display:none}
  .heading,.summary-entry .operation-row{grid-template-columns:60px 110px minmax(0,1fr)}
}
@media(max-width:900px){
  .catalog{position:absolute;left:0;top:0;bottom:0;width:min(286px,88vw);z-index:3;box-shadow:6px 0 16px #3149501f}
  .shade{position:absolute;inset:0;z-index:2;border-radius:0;background:#19384344}
  .shade:hover:enabled{background:#19384344}
  .api-heading{flex-wrap:wrap;min-height:0;padding:5px 10px;gap:4px}
  .api-heading h1{font-size:16px;margin-right:auto}
  .credentials{order:2;width:100%;border:none;padding:2px 0 4px;gap:5px}
  .credentials :deep(.secret-input){max-width:315px;margin-left:auto}
  .openapi-link span{display:inline}
  .api-home{padding:15px}
}
@media(max-width:760px){
  .api-page{height:calc(100dvh - 50px)}
  .title h2{font-size:17px}
  .summary-entry .operation-row{grid-template-columns:55px minmax(0,1fr);gap:5px;align-items:start}
  .summary-entry code{grid-row:2;grid-column:1/-1}
  .heading{display:none}
  .summary-entry:first-of-type{border-top:0}
  .api-home{padding:12px}
  .openapi-link,.back{font-size:12px;gap:3px;padding:4px}
  .server-url:has(+.secret-input){display:none}
  .credentials :deep(.secret-input){margin-left:0}
}
@media(max-width:370px){.openapi-link span{display:none}}
</style>
