<script setup>
import { ref,computed,onUnmounted } from 'vue';
import { Files,Download,X,Play,Square,CheckCircle2,ArrowUpRight,FolderOpen } from 'lucide-vue-next';
import WorkspacePage from '../WorkspacePage.vue';
import { api } from '../api.js';
const {workspace:w}=defineProps({workspace:Object});
const emit=defineEmits(['close']);
const rows=ref([]),picker=ref(),folder=ref(),running=ref(false),error=ref(''),packing=ref(false);
defineExpose({busy:computed(()=>running.value||packing.value)});
const ready=computed(()=>rows.value.filter(r=>r.done));
const waiting=computed(()=>rows.value.length-ready.value.length);
let controller;
function add(files){
  if(running.value)return;
  error.value='';
  for(const f of files){
    if(!/\.(txt|md|markdown|html?|docx)$/i.test(f.name) || f.size>(/\.docx$/i.test(f.name)?24:4)*1024**2 || !f.size || f.name.startsWith('~$')){
      error.value='已跳过空文件、临时文件、格式不支持或过大的文件。';continue;
    }
    if(rows.value.some(r=>(r.file.webkitRelativePath||r.file.name)===(f.webkitRelativePath||f.name) && r.file.size===f.size && r.file.lastModified===f.lastModified))continue;
    rows.value.push({file:f,status:'等待改写'});
  }
}
async function start(){
  if(!w.channel||running.value)return;
  running.value=true;
  controller=new AbortController();
  const signal=controller.signal;
  try{await w.checkModel();}catch(e){error.value=e.message;running.value=false;return;}
  const settings={...w.rewriteSettings(),creationConcurrency:0};
  for(const row of rows.value){
    if(signal.aborted)break;
    if(row.done)continue;
    row.failed=false;row.status='读取中…';
    try{
      const word=/\.docx$/i.test(row.file.name)?await (await import('../docx.js')).readWord(row.file):null;
      const content=word?.text ?? (await row.file.text()).replace(/\r\n?/g,'\n');
      if(!content.trim())throw Error('正文为空');
      const title=row.file.name.replace(/\.[^.]+$/,'');
      const genre=word?'article':/\.html?$/i.test(row.file.name)?'html':/\.m(?:d|arkdown)$/i.test(row.file.name)?'tutorial':'auto';
      signal.throwIfAborted();
      if(!row.id){
        const doc=await api.createDoc({text:content,title,mdMode:'keep'});
        row.id=doc.id;row.src=doc.versions[0].id;
      }
      row.status='生成中…';
      const done=await api.humanizeStream(row.id,{...settings,format:word?'text':genre==='tutorial'?'markdown':genre==='html'?'html':'auto',versionId:row.src,genre,mdMode:'keep'},(event,data)=>{
        if(event==='progress')row.status='已处理 '+data.processed+' / '+data.total+' 段';
      },signal);
      row.version=done.versionId;row.text=done.text;
      if(word)row.bytes=word.exportBytes(done.text);
      row.done=true;row.status=word?'已回填 '+word.count+' 段':'已保存';
    }catch(e){
      row.failed=true;
      row.status=signal.aborted?'已停止':e.message;
    }
  }
  running.value=false;
}
async function open(row){
  try{const doc=await api.doc(row.id);const v=doc.versions.find(v=>v.id===row.version);
    if(!v)throw Error('未找到对应版本');
    w.openDocument(doc,v);
  }catch(e){error.value=e.message;}
}
async function download(){
  packing.value=true;
  try{
    const {zipSync,strToU8}=await import('fflate');
    const result=Object.create(null);
    for(const [i,r] of ready.value.entries()){
      const safe=r.file.name.replace(/[\\/:*?"<>|]/g,'_').replace(/(\.[^.]+)$/,'-改写$1');
      result[String(i+1).padStart(2,'0')+'-'+safe]=r.bytes || strToU8(r.text);
    }
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([zipSync(result,{level:0})],{type:'application/zip'}));
    a.download='批量改写.zip';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1500);
  }catch(e){error.value=e.message;}finally{packing.value=false;}
}
onUnmounted(()=>controller?.abort());
</script>
<template>
  <WorkspacePage class="batch" title="批量改写" :busy="running||packing" @back="emit('close')">
    <div class="fields">
      <div class="inline intro"><span>{{ w.channel ? '改写渠道自动分配' : '请先添加改写渠道' }}</span><b v-if="w.channel">{{w.channel.members.length}} 台 · {{w.channel.slots}} 路</b><small>{{ w.segmented?'逐段 '+w.segmentStrength+' 档':'通用 '+w.intensity+' 档' }}</small></div>
      <button class="file-zone" :disabled="running" @click="picker.click()" @dragover.prevent @drop.prevent="add($event.dataTransfer.files)">
        <Files/><b>选择或拖入多篇文章</b><small>Markdown、TXT、HTML ≤ 4 MB · DOCX ≤ 24 MB</small>
      </button>
      <input hidden style="display:none" ref="picker" type="file" multiple accept=".txt,.md,.markdown,.html,.htm,.docx" aria-label="批量选择文件" @change="add($event.target.files);$event.target.value=''">
      <input hidden style="display:none" ref="folder" type="file" multiple webkitdirectory aria-label="导入文件夹" @change="add($event.target.files);$event.target.value=''">
      <div class="inline"><button class="secondary" :disabled="running" @click="folder.click()"><FolderOpen/>选择文件夹</button><small>Word 只改中文普通段落，下载 ZIP 保留原格式。</small></div>
      <p>沿用首页模型、强度和附加要求，按文件类型保留格式。每篇单独保存到文档历史。批量任务不套用当前选区和 PDF。</p>
      <p v-if="error" role="alert">{{ error }}</p>
      <footer>
        <button v-if="ready.length" :disabled="packing" class="secondary" @click="download"><Download/>下载 ZIP</button>
        <button v-if="running" class="stop" @click="controller.abort()"><Square/>停止批量</button>
        <button v-else class="primary" :disabled="!waiting||!w.channel" @click="start"><Play/>开始批量{{ waiting?' · '+waiting:'' }}</button>
      </footer>
      <div v-if="rows.length" class="queue">
        <div class="inline"><b>已完成 {{ ready.length }} / {{ rows.length }}</b><span class="grow"></span><button :disabled="running" @click="rows=[]">清空列表</button></div>
        <article v-for="(r,i) in rows" :key="i" class="inline">
          <CheckCircle2 v-if="r.done"/><small v-else>{{ i+1 }}</small>
          <span class="name">{{ r.file.webkitRelativePath || r.file.name }}</span>
          <small :class="{failed:r.failed}">{{ r.status }}</small>
          <button v-if="r.done" :disabled="running" title="查看版本" @click="open(r)">查看<ArrowUpRight/></button>
          <button v-else class="icon" :disabled="running" aria-label="移出列表" @click="rows.splice(i,1)"><X/></button>
        </article>
      </div>
    </div>
  </WorkspacePage>
</template>
<style scoped>
.fields{gap:12px}
.intro{flex-wrap:wrap;color:var(--accent)}
.intro span{padding:3px 8px;background:var(--faint);border-radius:6px}
.file-zone{min-height:clamp(166px,26dvh,290px);flex-direction:column;white-space:normal;border:1px dashed #98c8bf;color:var(--accent);background:#f6fcfa;padding:22px 6px}
.file-zone svg{width:26px;height:26px}
.queue{background:white;padding:8px 16px;border:1px solid var(--line);border-radius:12px}
.batch .fields footer{margin-top:0;flex-wrap:wrap}
.intro b{overflow-wrap:anywhere;min-width:0}
.fields>.inline{flex-wrap:wrap}
article{min-height:48px;border-top:1px solid var(--line);padding:5px 0}
.name{flex:1;min-width:0}
article small{max-width:42%}
article svg{color:var(--accent)}
.failed,[role=alert]{color:#b54435}
@media(max-width:450px){footer{padding:10px;gap:6px}footer button{padding:7px;font-size:13px}}
</style>
