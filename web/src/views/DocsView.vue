<script setup>
import { onMounted, ref, computed, watch } from 'vue';
import {useRoute,useRouter} from 'vue-router';
import { FileText, Trash2, Pencil, ArrowLeft, ChevronRight } from 'lucide-vue-next';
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
defineExpose({back});
const docs = ref([]), detail = ref(null), query = ref(''), loading = ref(true);
const filtered = computed(() => docs.value.filter(d => d.title.toLowerCase().includes(query.value.toLowerCase())));
async function list() {
  try { docs.value = await api.docs(); } finally { loading.value = false; }
}
async function rename(d) {
  const title = prompt('文档名称', d.title)?.trim();
  if (!title || title === d.title) return;
  await api.rename(d.id, title);
  d.title = title;
  if (d.id === w.doc?.id) { w.title = title; w.doc.title = title; }
}
async function remove(d) {
  if (!confirm('确认删除「' + d.title + '」及全部版本？此操作无法撤销。')) return;
  await api.delDoc(d.id);
  if (d.id === w.doc?.id) {
    const text = w.dirty ? w.draft : '';
    w.draft = '';
    w.reset(text);
  }
  await list();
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
  <WorkspacePage title="文档历史" @back="emit('close')">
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
        <input v-model="query" type="search" aria-label="搜索文档" placeholder="搜索文档名称">
        <small>共 {{ filtered.length }} 篇</small>
      </div>
      <p v-if="!filtered.length">{{ loading ? '正在加载…' : query ? '没有找到相关文档' : '暂无文档。保存、扫描或改写后，可以在这里查看版本。' }}</p>
      <div v-for="d in filtered" :key="d.id" class="inline doc-row">
        <button class="doc-link" @click="router.push({name:'docs',params:{id:d.id}})"><FileText />
          <span><b>{{ d.title }}</b><small>{{ d.versionCount }} 个版本 · {{ dateText(d.updatedAt || d.createdAt) }}</small></span>
          <ChevronRight />
        </button>
        <button v-if="!w.remoteDesk" class="icon" aria-label="重命名" @click="rename(d)"><Pencil /></button>
        <button v-if="!w.remoteDesk" class="icon danger" aria-label="删除文档" @click="remove(d)"><Trash2 /></button>
      </div>
    </div>
  </WorkspacePage>
</template>
<style scoped>
.history{gap:0}
.filters{justify-content:space-between;gap:12px;margin-bottom:16px}
.filters input[type=search]{max-width:420px}
.filters small{flex:none}
.doc-row{padding:10px 12px;background:white;border:1px solid var(--line)}
.doc-row+.doc-row{border-top:0}
.doc-row:first-of-type,.filters+.doc-row{border-radius:12px 12px 0 0}
.doc-row:last-of-type{border-bottom-left-radius:12px;border-bottom-right-radius:12px}
.doc-link span{grid-template-columns:minmax(0,1fr);gap:5px}
.doc-link small{white-space:normal}
.versions .inline{flex-wrap:wrap}
@media(max-width:560px){.doc-row{padding:7px 4px;gap:2px}.doc-link{gap:6px;padding:5px}.doc-link small{font-size:12px}.doc-link svg:last-child{display:none}}
</style>
