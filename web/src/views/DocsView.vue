<script setup>
import { onMounted, ref, computed, watch } from 'vue';
import {useRoute,useRouter} from 'vue-router';
import { FileText, Trash2, Pencil, ArrowLeft, ChevronRight, Download } from 'lucide-vue-next';
import { api } from '../api.js';
import { dateText, versionName, count, bandClass, scoreText, recordedTemplate, notify } from '../ui.js';
import WorkspacePage from '../WorkspacePage.vue';
const {workspace:w}=defineProps({workspace:Object});
const emit=defineEmits(['close']);
const route=useRoute(),router=useRouter();
function back(){
  if(!route.params.id)return emit('close');
  if(window.history.state?.back==='/documents')router.back();
  else router.replace('/documents');
}
const operation=ref(''),busy=computed(()=>!!operation.value);
defineExpose({back,busy});
const docs = ref([]), detail = ref(null), query = ref(''), loading = ref(true);
const filtered = computed(() => docs.value.filter(d => d.title.toLowerCase().includes(query.value.toLowerCase())));
const selected=ref(new Set());
const available=computed(()=>filtered.value.filter(d=>!w.batch.currentIds.includes(d.id)));
const chosen=computed(()=>available.value.filter(d=>selected.value.has(d.id)));
const all=computed(()=>available.value.length>0&&available.value.length===chosen.value.length);
const issue=ref('');
function selectAll(){
  selected.value=new Set(all.value?[]:available.value.map(d=>d.id));
}
// 搜索条件改变后清除隐藏的勾选，避免继续操作看不到的文档。
watch(available,rows=>{
  const visible=new Set(rows.map(d=>d.id));
  for(const id of selected.value)if(!visible.has(id))selected.value.delete(id);
});
let loadId=0;
async function list() {
  const id=++loadId;
  try {
    const rows=await api.docs();
    if(id===loadId)docs.value=rows;
  }catch(e){if(id===loadId)notify(e.message,true);}
  finally { if(id===loadId)loading.value = false; }
}
watch(()=>w.batch.revision,list);
async function rename(d) {
  const title = prompt('文档名称', d.title)?.trim();
  if (!title || title === d.title) return;
  try{
    await api.rename(d.id, title);
    d.title = title;
    if (d.id === w.doc?.id) { w.title = title; w.doc.title = title; }
  }catch(e){notify(e.message,true);}
}
async function remove(items) {
  if(busy.value||w.remoteDesk||!items.length)return;
  const targets=items.slice();
  const names=targets.slice(0,3).map(d=>'「'+d.title.slice(0,36)+'」').join('、');
  const description=targets.length===1?names:names+(targets.length>3?'等':'')+'共 '+targets.length+' 篇文档';
  if(!confirm('确认删除'+description+'及全部版本？此操作无法撤销。'))return;
  const failed=[];
  issue.value='';
  try{
    for(const [i,d] of targets.entries()){
      operation.value='正在删除 '+(i+1)+' / '+targets.length;
      try{
        if(w.batch.currentIds.includes(d.id))throw Error('批量改写中');
        await api.delDoc(d.id);
        selected.value.delete(d.id);
        if(d.id===w.doc?.id){
          const text=w.dirty?w.draft:'';
          w.draft='';
          w.reset(text);
        }
      }catch(e){failed.push(d.title+'（'+e.message+'）');}
    }
    await list();
    if(failed.length)issue.value='有 '+failed.length+' 篇未删除。'+failed.slice(0,3).join('、');
    else notify('已删除 '+targets.length+' 篇文档');
  }finally{operation.value='';}
}
async function download(){
  if(busy.value||!chosen.value.length)return;
  const targets=chosen.value.slice();
  operation.value='正在打包';
  issue.value='';
  try{
    const {zipSync,strToU8}=await import('fflate');
    const files=Object.create(null);
    for(const [i,d] of targets.entries()){
      operation.value='正在打包 '+(i+1)+' / '+targets.length;
      const doc=await api.doc(d.id);
      const latest=doc.versions.at(-1);
      const name=doc.title.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,90)||'未命名';
      const ext=latest.humanize?.format==='markdown'||latest.humanize?.genre==='tutorial'?'md':'txt';
      files[String(i+1).padStart(2,'0')+'-'+name+'-V'+doc.versions.length+'.'+ext]=strToU8(latest.text);
    }
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([zipSync(files)],{type:'application/zip'}));
    a.download='文档历史-最新版本.zip';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1500);
  }catch(e){issue.value='打包失败，'+e.message;}
  finally{operation.value='';}
}
function checkRow(d){
  if(busy.value||w.batch.currentIds.includes(d.id))return;
  if(selected.value.has(d.id))selected.value.delete(d.id);
  else selected.value.add(d.id);
}
watch(()=>route.params.id,async(id,previous,onCleanup)=>{
  let stale=false;
  onCleanup(()=>{stale=true;});
  detail.value=null;
  if(!id||route.name!=='docs')return;
  try{
    const doc=await api.doc(id);
    if(!stale)detail.value=doc;
  }catch(error){
    if(stale)return;
    notify(error.message,true);
    router.replace('/documents');
  }
},{immediate:true});
onMounted(list);
</script>
<template>
  <WorkspacePage title="文档历史" :busy="busy" @back="emit('close')">
    <div class="fields versions" v-if="detail">
      <div class="inline"><button @click="back"><ArrowLeft />返回</button><b>{{ detail.title }}</b></div>
      <article v-for="(v,i) in [...detail.versions].reverse()" :key="v.id" class="item">
        <div class="inline">
          <span class="version">V{{ detail.versions.length - i }}</span>
          <b>{{ versionName(v) }}</b>
          <span v-if="v.score" :class="bandClass(v.score.band)">{{ scoreText(v.score) }}</span>
          <span class="grow"></span><small>{{ dateText(v.createdAt) }}</small>
        </div>
        <p class="excerpt">{{ v.text }}</p>
        <small v-if="v.humanize">{{ v.humanize.model }} · {{ recordedTemplate(v.humanize) }}</small>
        <div class="inline actions">
          <small>{{ count(v.text) }} 字</small><span class="grow"></span>
          <button v-if="v.parentId" @click="w.openDocument(detail,v,true)">用作原文</button>
          <button class="secondary" @click="w.openDocument(detail,v)">打开版本</button>
        </div>
      </article>
    </div>
    <p v-else-if="route.params.id">正在加载文档…</p>
    <div v-else class="fields history">
      <div class="inline filters">
        <input v-model="query" :disabled="busy" type="search" aria-label="搜索文档" placeholder="搜索文档名称">
        <small>共 {{ filtered.length }} 篇</small>
      </div>
      <div v-if="filtered.length" role="group" aria-label="批量操作" class="inline selection-bar">
        <label class="inline select-all">
          <input type="checkbox" :checked="all" :indeterminate="!!chosen.length&&!all" :disabled="busy||!available.length" @change="selectAll">
          {{query?'全选搜索结果':'全选'}}
        </label>
        <span v-if="chosen.length" class="selected-count">已选 {{chosen.length}} 篇</span>
        <span class="grow"></span>
        <small v-if="operation" role="status">{{operation}}</small>
        <button v-if="chosen.length" :disabled="busy" @click="selected.clear()">取消选择</button>
        <button class="secondary" :disabled="busy||!chosen.length" title="下载每篇文档的最新版本正文" @click="download"><Download/>下载最新版本</button>
        <button v-if="!w.remoteDesk" class="danger" :disabled="busy||!chosen.length" @click="remove(chosen)"><Trash2/>批量删除</button>
      </div>
      <p v-if="issue" role="alert" class="issue">{{issue}}</p>
      <p v-if="!filtered.length">{{ loading ? '正在加载…' : query ? '没有找到相关文档' : '暂无文档。保存、扫描或改写后，可以在这里查看版本。' }}</p>
      <div v-for="d in filtered" :key="d.id" class="inline doc-row" :class="{selected:selected.has(d.id)}">
        <input type="checkbox" :aria-label="'选择文档 '+d.title" :disabled="busy||w.batch.currentIds.includes(d.id)" :checked="selected.has(d.id)" @change="checkRow(d)">
        <button class="doc-link" :disabled="busy||w.batch.currentIds.includes(d.id)" @click="router.push({name:'docs',params:{id:d.id}})"><FileText />
          <span><b>{{ d.title }}</b><small>{{w.batch.currentIds.includes(d.id)?'批量改写中 · ':''}}{{ d.versionCount }} 个版本 · {{ dateText(d.updatedAt || d.createdAt) }}</small></span>
          <ChevronRight />
        </button>
        <button v-if="!w.remoteDesk" :disabled="busy||w.batch.currentIds.includes(d.id)" class="icon" aria-label="重命名" @click="rename(d)"><Pencil /></button>
        <button v-if="!w.remoteDesk" :disabled="busy||w.batch.currentIds.includes(d.id)" class="icon danger" aria-label="删除文档" @click="remove([d])"><Trash2 /></button>
      </div>
    </div>
  </WorkspacePage>
</template>
<style scoped>
.history{gap:0}
.filters{justify-content:space-between;gap:12px;margin-bottom:16px}
.filters input[type=search]{max-width:420px}
.filters small{flex:none}
.selection-bar{position:sticky;top:0;z-index:1;flex-wrap:wrap;padding:9px 12px;gap:6px 12px;background:#f6fafa;border:1px solid var(--line);border-bottom:0;border-radius:12px 12px 0 0}
.selection-bar button{font-size:13px;min-height:32px;padding:5px 9px}
.select-all,input[type=checkbox]{cursor:pointer}
input[type=checkbox]{margin:0;width:16px;height:16px;flex:none;accent-color:var(--accent)}
.selected-count{font-size:13px;color:var(--accent)}
.selection-bar .danger:enabled,.history .issue{color:#b54435}
.history .issue{margin:0;padding:10px;background:#fff5f2}
.doc-row.selected{background:#edf9f5}
.doc-row{padding:10px 12px;background:white;border:1px solid var(--line)}
.doc-row+.doc-row{border-top:0}
.doc-row:last-of-type{border-bottom-left-radius:12px;border-bottom-right-radius:12px}
.doc-link span{grid-template-columns:minmax(0,1fr);gap:5px}
.doc-link small{white-space:normal}
.versions .inline{flex-wrap:wrap}
@media(max-width:560px){.selection-bar{padding:8px;gap:5px}.selection-bar button{padding:4px;font-size:12px}.doc-row{padding:7px 8px;gap:2px}.doc-link{gap:6px;padding:5px}.doc-link small{font-size:12px}.doc-link svg:last-child{display:none}}
</style>
