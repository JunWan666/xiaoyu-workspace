<script setup>
import {ref,onDeactivated,toRef} from 'vue';
import {Files,Download,X,Play,Square,CheckCircle2,ArrowUpRight,FolderOpen,ChevronDown,Copy,RotateCw} from 'lucide-vue-next';
import WorkspacePage from '../WorkspacePage.vue';
import OutputSpeed from '../OutputSpeed.vue';
import {api} from '../api.js';
import {copyText,notify} from '../ui.js';
import {useBatch,readResult,fillWord} from '../useBatch.js';
const {workspace:w}=defineProps({workspace:Object});
const emit=defineEmits(['close']);
const picker=ref(),folder=ref(),packing=ref(false),opening=ref(null);
const running=toRef(w.batch,'running');
const {rows,groups,ready,pending,current,retryable,error,submitting,stopping,add,start,change,clear}=useBatch(w);
defineExpose({busy:packing});
async function preview(row){
  row.expanded=!row.expanded;
  if(!row.expanded)return;
  try{await readResult(row);}
  catch(e){row.expanded=false;notify(e.message,true);}
}
async function restoreWord(row,input){
  if(!input.files.length)return;
  try{await fillWord(row,input.files[0]);}
  catch(e){notify(e.message,true);}
  finally{input.value='';}
}
async function open(row){
  if(!row.done||opening.value)return;
  const request=new AbortController();
  opening.value=request;
  try{
    const doc=await api.doc(row.id,request.signal);
    if(request.signal.aborted||w.page!=='batch'||!rows.value.includes(row))return;
    const v=doc.versions.find(v=>v.id===row.version);
    if(!v)throw Error('未找到对应版本');
    w.openDocument(doc,v);
  }catch(e){
    if(!request.signal.aborted)notify(e.message,true);
  }finally{if(opening.value===request)opening.value=null;}
}
// 切换菜单只取消尚未完成的版本读取，队列继续执行。
onDeactivated(()=>opening.value?.abort());
async function download(){
  packing.value=true;
  try{
    const {zipSync,strToU8}=await import('fflate');
    const result=Object.create(null);
    const completed=[...ready.value];
    for(const [i,r] of completed.entries()){
      const name=r.name.split(/[\\/]/).pop();
      if(!r.bytes&&r.file&&/\.docx$/i.test(name))await fillWord(r,r.file);
      const safe=(r.bytes?name:name.replace(/\.docx$/i,'.txt')).replace(/[\\/:*?"<>|]/g,'_').replace(/(\.[^.]+)$/,'-改写$1');
      result[String(i+1).padStart(2,'0')+'-'+safe]=r.bytes || strToU8(await readResult(r));
    }
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([zipSync(result,{level:0})],{type:'application/zip'}));
    a.download='批量改写.zip';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1500);
  }catch(e){error.value=e.message;}finally{packing.value=false;}
}

</script>
<template>
  <WorkspacePage class="batch" title="批量改写" :busy="packing" @back="emit('close')">
    <template #actions><RouterLink v-if="!w.remoteDesk" class="manage" to="/tasks">查看全部任务</RouterLink></template>
    <div class="fields">
      <div class="inline intro"><span>{{ w.channel ? '改写渠道自动分配' : '请先添加改写渠道' }}</span><b v-if="w.channel">{{w.channel.members.length}} 台 · {{w.channel.slots}} 路</b><small>{{ w.segmented?'逐段 '+w.segmentStrength+' 档':'通用 '+w.intensity+' 档' }}</small></div>
      <button class="file-zone" :class="{compact:rows.length}" :disabled="submitting||stopping" @click="picker.click()" @dragover.prevent @drop.prevent="add($event.dataTransfer.files)">
        <Files/><b>选择或拖入多篇文章</b><small>Markdown、TXT、HTML ≤ 4 MB · DOCX ≤ 24 MB</small>
      </button>
      <input hidden style="display:none" ref="picker" type="file" multiple accept=".txt,.md,.markdown,.html,.htm,.docx" aria-label="批量选择文件" @change="add($event.target.files);$event.target.value=''">
      <input hidden style="display:none" ref="folder" type="file" multiple webkitdirectory aria-label="导入文件夹" @change="add($event.target.files);$event.target.value=''">
      <div class="inline"><button class="secondary" :disabled="submitting||stopping" @click="folder.click()"><FolderOpen/>选择文件夹</button><small>Word 只改中文普通段落。刷新后需补选原文件才能导出原格式。</small></div>
      <p v-if="submitting" role="status">正在提交到服务器，请暂时保留这个标签页。</p>
      <p v-else-if="groups.some(g=>g.reconnecting)" role="status">进度连接中断，正在重新查询。服务器上的任务会继续执行。</p>
      <p v-else-if="running" class="background-note">已提交的文章在服务器排队，可关闭页面，回来后自动恢复进度。每篇完成即可预览、复制或查看对照。</p>
      <p v-else>每批按顺序逐篇改写，渠道满载时自动排队。沿用首页强度和附加要求，不套用选区和 PDF。每篇独立保存到文档历史。</p>
      <p v-if="ready.some(r=>!r.file&&/\.docx$/i.test(r.name))">未补选原文件的 Word 文章将在 ZIP 中导出为 TXT 净稿。</p>
      <p v-if="error" role="alert">{{ error }}</p>
      <footer>
        <button v-if="ready.length" :disabled="packing" class="secondary" @click="download"><Download/>下载 ZIP</button>
        <button v-if="running&&!submitting" class="stop" :disabled="stopping" @click="change(true)"><Square/>停止批量</button>
        <button v-if="!running&&retryable.length" class="secondary" :disabled="!w.channel" @click="change(false)"><RotateCw/>继续未完成项</button>
        <button v-if="pending.length||(!running&&!retryable.length)" class="primary" :disabled="!pending.length||!w.channel||submitting||stopping" @click="start"><Play/>{{submitting?'提交中…':running?'加入队列':'开始批量'}}{{ pending.length?' · '+pending.length:'' }}</button>
      </footer>
      <div v-if="rows.length||groups.length" class="queue">
        <div class="inline queue-head"><b>已完成 {{ ready.length }} / {{ rows.length }}</b>
          <progress v-if="rows.length" :value="ready.length" :max="rows.length" aria-label="完成篇数"/>
          <template v-if="current">
            <OutputSpeed :speed="current.speed"/>
            <small v-if="current.speed">本篇执行 {{current.speed.active}} 路 · 排队 {{current.speed.waiting}} 个请求</small>
          </template>
          <span class="grow"></span><button :disabled="running||packing" @click="clear">清空列表</button>
        </div>
        <div v-if="groups.length" class="batch-ids">
          <button v-for="(g,i) in groups" :key="g.id" :title="g.id" :aria-label="'复制批次 ID '+(i+1)" @click="copyText(g.id,'已复制批次 ID')">批次 {{groups.length>1?i+1:''}} · {{g.id.slice(0,8)}}…<Copy/></button>
          <small v-if="groups.some(g=>!g.rows.length)">正在恢复进度…</small>
          <small v-else>点击 ID 复制，查看接口文档 <RouterLink to="/api-docs/tasks/item">单篇查询</RouterLink> · <RouterLink to="/api-docs/tasks/events">实时进度</RouterLink></small>
        </div>
        <article v-for="(r,i) in rows" :key="r.key">
          <div class="inline row">
            <CheckCircle2 v-if="r.done"/><small v-else>{{ i+1 }}</small>
            <span class="name"><span :title="r.name">{{ r.name }}</span>
              <button v-if="r.itemId" class="task-id" :title="r.itemId" :aria-label="'复制文章任务 ID '+r.name" @click="copyText(r.itemId,'已复制文章任务 ID')">
                {{r.itemId.slice(0,8)}}…{{r.itemId.slice(-5)}}<Copy/>
              </button>
            </span>
            <OutputSpeed v-if="r.done&&r.speed" average :speed="r.speed"/>
            <small :class="{failed:r.failed}">{{ r.status }}</small>
            <div v-if="r.done" class="inline actions">
              <label v-if="!r.file&&/\.docx$/i.test(r.name)" class="word-file">补选原文件<input hidden type="file" accept=".docx" @change="restoreWord(r,$event.target)"></label>
              <button :aria-expanded="!!r.expanded" :aria-controls="'batch-preview-'+r.version" @click="preview(r)">
                {{r.expanded?'收起':'预览净稿'}}<ChevronDown/>
              </button>
              <button class="view" :disabled="!!opening" title="在创作页查看原文和改写结果" @click="open(r)">查看<ArrowUpRight/></button>
            </div>
            <button v-else-if="!r.taskId" class="icon" :disabled="submitting" aria-label="移出列表" @click="rows.splice(i,1)"><X/></button>
          </div>
          <section v-if="r.done&&r.expanded" class="preview-result" :id="'batch-preview-'+r.version"  :aria-label="r.name+' 的净稿'">
            <div class="inline"><b>改写净稿</b><button :disabled="r.text===undefined" @click="copyText(r.text,'已复制改写结果')"><Copy/>复制净稿</button></div>
            <pre tabindex="0">{{r.text??'正在读取净稿…'}}</pre>
          </section>
        </article>
      </div>
    </div>
  </WorkspacePage>
</template>
<style scoped>
.fields{gap:12px}
.manage{font-size:13px;color:#047562;text-decoration:none;padding:6px}
.manage:hover{text-decoration:underline}
.fields .background-note{color:#087563}
.intro{flex-wrap:wrap;color:var(--accent)}
.intro span{padding:3px 8px;background:var(--faint);border-radius:6px}
.file-zone{min-height:clamp(166px,26dvh,290px);flex-direction:column;white-space:normal;border:1px dashed #98c8bf;color:var(--accent);background:#f6fcfa;padding:22px 6px}
.file-zone svg{width:26px;height:26px}
.queue{background:white;padding:8px 16px;border:1px solid var(--line);border-radius:12px}
.queue-head{flex-wrap:wrap;gap:8px 16px;padding-block:5px}
.queue-head small{font-variant-numeric:tabular-nums}
.batch .fields footer{margin-top:0;flex-wrap:wrap}
.intro b{overflow-wrap:anywhere;min-width:0}
.fields>.inline{flex-wrap:wrap}
article{border-top:1px solid var(--line)}
.row{min-height:48px;padding:5px 0}
.actions{gap:4px;flex-shrink:0}
.actions button,.preview-result button{gap:4px;padding:4px 8px;min-height:32px;font-size:13px}
.actions svg,.preview-result svg{width:15px;height:15px}
.actions button[aria-expanded=true] svg{transform:rotate(180deg)}
.actions .view,.preview-result button{color:#047562;background:var(--faint)}
.preview-result{margin:0 0 12px 24px;padding:10px 14px 14px;border:1px solid var(--line);border-radius:10px;background:#f8fbfb}
.preview-result .inline{justify-content:space-between;margin-bottom:8px}
.preview-result pre{margin:0;max-height:42dvh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;line-height:1.9;scrollbar-width:thin}
.file-zone.compact{min-height:88px;padding:12px;flex-direction:row;flex-wrap:wrap}
.name{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:1px}
.name>span{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.batch-ids{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:5px 0 10px}
.batch-ids a{color:#057764;text-underline-offset:3px}
.batch-ids button,.word-file{background:var(--faint);color:#047562;padding:4px 8px;border-radius:6px;font-size:12px;min-height:26px;cursor:pointer}
.word-file input{display:none}
.task-id{padding:0;color:#637a85;min-height:20px;font:12px/1.5 ui-monospace,monospace}
.task-id svg,.batch-ids svg{height:13px;width:13px}
.task-id:hover{color:#047562}
.queue-head .grow{flex:1}
.queue-head button{font-size:13px}
.queue-head progress{accent-color:var(--accent);width:90px;height:7px}
@media(max-width:780px){.row{flex-wrap:wrap}.row .name{flex-basis:42%}.actions{flex-wrap:wrap;margin-left:auto}.queue-head progress{display:none}}
article small{max-width:42%}
article svg{color:var(--accent)}
.failed,[role=alert]{color:#b54435}
@media(max-width:620px){
  .queue{padding:8px 10px}
  .row{flex-wrap:wrap;gap:5px}
  .row .name{flex-basis:50%}
  .actions{order:2;margin-left:auto}
  .preview-result{margin-left:0;padding:8px 10px 12px}
  article .output-speed{order:1;padding-left:22px}
  .queue-head small{order:1;flex-basis:100%}
}
@media(max-width:450px){footer{padding:10px;gap:6px}footer button{padding:7px;font-size:13px}}
</style>
