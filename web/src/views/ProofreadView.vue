<script setup>
import {defineAsyncComponent,computed,ref,shallowRef,watch,onActivated,onUnmounted,nextTick} from 'vue';
import {BookOpenCheck,Copy,FileInput,ScanText,Square,Check,ArrowRight,FileDiff,Activity,Clock3,MapPin,Eye,EyeOff,Link2,Unlink2,AlignLeft,FilePenLine,FileChartColumn,ChevronUp,ChevronDown,X,Download,CheckCircle2,Settings2,CheckCheck,Trash2,Undo2,RefreshCw} from 'lucide-vue-next';
import {api} from '../api.js';
import {useRouter} from 'vue-router';
import LineNumbers from './LineNumbers.vue';
import {scrollMap,textareaSelection} from '../linkedScroll.js';
import {selectedThinking,thinkingLevels,thinkingLabels} from '../../../shared/thinking.js';
import {applyEdits,canApply,planEdits,rebaseIssues} from '../proofreadEdits.js';
import {copyText,count,notify} from '../ui.js';
import SourceOverview from './SourceOverview.vue';
import ReportBar from './ReportBar.vue';
import {useProofMarks} from '../useProofMarks.js';
import WorkspacePage from '../WorkspacePage.vue';
const ProofPreview=defineAsyncComponent(()=>import('./ProofPreview.vue'));

const props=defineProps({workspace:Object,sourceTicket:Number});
const w=props.workspace;
defineEmits(['close']);
const mode=ref('compare'),original=ref(''),draft=ref(''),channelId=ref('');
const busy=ref(false),result=ref(null),error=ref(''),editor=ref(),reference=ref(),selected=ref(-1);
const comparing=computed(()=>mode.value==='compare');
const current=computed(()=>w.generalChannels.find(c=>c.id===channelId.value));
const thinking=computed({
  get:()=>selectedThinking(current.value,w.generalThinking),
  set:value=>{w.generalThinking={...w.generalThinking,[channelId.value]:value};},
});
const ready=computed(()=>!!(draft.value.trim()&&(!comparing.value||original.value.trim())&&current.value));
const total=computed(()=>draft.value.length+(comparing.value?original.value.length:0));

const plan=computed(()=>planEdits(draft.value,result.value?.issues||[],comparing.value));
const history=shallowRef([]);
const changing=ref(-1),retryError=ref(null);
const replacing=computed(()=>changing.value>=0);

const stages={
  starting:'正在提交',queued:'等待渠道空位',requesting:'等待模型响应',connected:'已连接，等待模型输出',
  thinking:'模型正在思考',receiving:'正在接收建议',checking:'核对原句和行号',done:'校对完成',
  failed:'校对未完成',stopped:'校对已停止',rephrased:'新说法已生成',cancelled:'已停止生成',unchanged:'已保留原建议'
};
const phase=ref(''),elapsed=ref(0),lastUpdate=ref(0),received=ref(0),live=ref([]);
const issues=computed(()=>result.value?.issues??live.value);
const preview=ref(false),overview=ref(),imported=shallowRef(null),batch=ref(null);
const showImages=ref(true);
const showReference=computed(()=>comparing.value || !!(imported.value?.single && original.value));
const editableDraft=computed({get:()=>draft.value,set:editDraft});
const linked=computed(()=>w.preferences.linked);
const attached=computed(()=>imported.value?.report && imported.value.source===original.value ? imported.value.report : null);
const reportWorkspace=computed(()=>({report:attached.value}));
const markdown=computed(()=>imported.value?.markdown || /^(?:#{1,6}\s|~{3}|\x60{3}|[-*+]\s|>\s|\|)|!?\[[^\]]*\]\(/m.test(draft.value));
const {marks,card,position,show,close,sync,hover,click,leave,enter,schedule}=useProofMarks(editor,draft,issues,selected,changing);
const remaining=computed(()=>issues.value.flatMap((issue,index)=>issue.done?[]:[index]));
const pending=computed(()=>remaining.value.length);
const active=computed(()=>issues.value[selected.value]);
const currentIndex=computed(()=>remaining.value.indexOf(selected.value));
const focusIssue=computed(()=>active.value&&!active.value.done?active.value:null);
const stageLabel=computed(()=>replacing.value?
  '第 '+issues.value[changing.value].line+' 行 · '+({receiving:'正在生成新说法',checking:'正在核对新说法'}[phase.value]||stages[phase.value])
  :stages[phase.value]);
const waitingSeconds=computed(()=>Math.floor((elapsed.value-lastUpdate.value)/1000));
const stale=computed(()=>busy.value&&phase.value!=='queued'&&waitingSeconds.value>=8);
const time=ms=>ms<1000?Math.round(ms)+' 毫秒':(ms/1000).toFixed(1)+' 秒';
const runLabel=ref(''),taskBar=ref();
let tick,started;
function onProgress(event,data){
  if(!busy.value||controller?.signal.aborted)return;
  lastUpdate.value=performance.now()-started;
  if(event==='status'){
    phase.value=data.stage;
    batch.value=data.batches?data.batch+' / '+data.batches:null;
    received.value=data.received;
  }
  if(event==='issue')live.value.push(data);
}
let controller,lastTicket=props.sourceTicket;
defineExpose({busy});
function reset(keepHistory=false){
  close();batch.value=null;
  if(!keepHistory)history.value=[];
  retryError.value=null;
  result.value=null;error.value='';selected.value=-1;
  live.value=[];phase.value='';elapsed.value=lastUpdate.value=received.value=0;
}
function remember(action){
  const state={action,original:original.value,draft:draft.value,result:result.value,selected:selected.value,
    phase:phase.value,elapsed:elapsed.value,received:received.value,error:error.value,
    left:reference.value?.scrollTop,right:editor.value?.scrollTop};
  history.value=[...history.value.slice(-9),state];
}
async function undo(){
  const previous=history.value.at(-1);
  if(!previous||busy.value)return;
  history.value=history.value.slice(0,-1);
  original.value=previous.original;draft.value=previous.draft;
  close();result.value=previous.result;
  phase.value=previous.phase;elapsed.value=previous.elapsed;received.value=previous.received;
  error.value=previous.error;retryError.value=null;
  await nextTick();
  if(reference.value)reference.value.scrollTop=previous.left||0;
  editor.value.scrollTop=previous.right||0;
  if(previous.selected>=0 && !issues.value[previous.selected]?.done)show(previous.selected);
  notify('已撤销'+previous.action);
}
async function clearText(which){
  if(busy.value)return;
  remember('清空');
  if(which!=='draft')original.value='';
  if(which!=='original')draft.value='';
  reset(true);
  await nextTick();
  const field=which==='draft'||!comparing.value?editor.value:reference.value;
  field.focus();
}
watch(()=>w.generalChannels,list=>{
  if(!busy.value&&!list.some(c=>c.id===channelId.value))channelId.value=(list.find(c=>c.isDefault)||list[0])?.id||'';
},{immediate:true});
const normalize=text=>text.replace(/\r\n?/g,'\n');
function importDraft(reopen=false){
  if(!w.draft)return;
  const single=!w.result||w.dirty;
  const source=normalize(w.draft),initial=single?source:normalize(w.output);
  const prev=imported.value,h=single?null:w.result.humanize;
  const next={source,initial,single,report:w.report||null,file:w.reportFile,
    units:h?.mdMode!=='strip'?h?.unitRanges:null,
    markdown:h?.format==='markdown'||h?.genre==='tutorial'||w.format==='markdown'||w.genre==='tutorial'};
  // 同一份稿件再次从创作页打开时，更新报告，保留校对进度和手工修改。
  if(reopen && draft.value && prev?.source===source && prev.initial===initial && prev.single===single){
    imported.value=next;
    return;
  }
  const modified=(draft.value||original.value) && (prev?.initial!==draft.value || prev?.source!==original.value);
  if(modified && !confirm('用创作页的内容替换当前校对草稿？'))return;
  reset();
  imported.value=next;
  original.value=source;
  draft.value=initial;
  mode.value=single?'language':'compare';
  preview.value=false;
  if(!single && w.segmentAssist && w.advisor)channelId.value=w.advisor.id;
  nextTick(()=>{if(reference.value)reference.value.scrollTop=0;if(editor.value)editor.value.scrollTop=0;});
}
importDraft();
onActivated(()=>{
  if(props.sourceTicket!==lastTicket){
    lastTicket=props.sourceTicket;
    importDraft(true);
  }else if(imported.value?.source===normalize(w.draft)){
    imported.value={...imported.value,report:w.report||null,file:w.reportFile};
  }
});
function changeMode(value){
  if(value!==mode.value){
    mode.value=value;reset();
  }
}
async function check(index=-1){
  if(!ready.value||busy.value)return;
  const entry=index>=0?result.value?.issues[index]:null;
  if(index>=0){
    if(!entry?.originalQuote||entry.done||draft.value.slice(entry.start,entry.end)!==entry.quote)return;
    changing.value=index;
    retryError.value=null;
    selected.value=index;
    elapsed.value=lastUpdate.value=received.value=0;
  }else reset();
  batch.value=null;
  const sender=current.value;
  busy.value=true;
  phase.value='starting';
  runLabel.value=sender.name+' · '+sender.model;
  started=performance.now();
  tick=setInterval(()=>{elapsed.value=performance.now()-started;},250);
  controller=new AbortController();
  const signal=controller.signal;
  if(!entry&&window.innerWidth<=1000)nextTick(()=>taskBar.value?.scrollIntoView({block:'nearest'}));
  try{
    if(entry){
      const {quote,originalQuote,reason,suggestion,start,end}=entry;
      const answer=await api.rephraseIssue({channelId:sender.id,thinkingLevel:thinking.value,quote,originalQuote,reason,suggestion,
        before:draft.value.slice(Math.max(0,start-80),start),after:draft.value.slice(end,end+80)},signal,onProgress);
      signal.throwIfAborted();
      replaceSuggestion(index,answer.suggestion);
      phase.value='rephrased';
      received.value=answer.received??received.value;
      return;
    }
    const report=await api.proofread({channelId:sender.id,thinkingLevel:thinking.value,mode:mode.value,text:draft.value,markdown:markdown.value,
      ...(comparing.value?{original:original.value}:{})},signal,onProgress);
    signal.throwIfAborted();
    close();
    result.value={...report,sender:sender.name};
    phase.value='done';
    received.value=report.received??received.value;
  }catch(e){
    let message=e.message;
    if(e.message==='fetch failed')message='无法连接通用渠道，请检查接口地址或在渠道管理中测试连接。';
    else if(e.message==='Failed to fetch')message='无法连接写作台，请检查服务状态。';
    else if(e.name==='TimeoutError'||/timed out|timeout/i.test(e.message))message='等待模型响应超时，请重试或切换通用渠道。';
    if(entry){
      phase.value=signal.aborted?'cancelled':'unchanged';
      if(!signal.aborted)retryError.value={index,message};
    }else{
      phase.value=signal.aborted?'stopped':'failed';
      error.value=signal.aborted?'已保留草稿，可重新校对。':message;
    }
  }finally{
    clearInterval(tick);
    elapsed.value=performance.now()-started;
    busy.value=false;
    changing.value=-1;
    controller=null;
    live.value=[];
    if(phase.value==='done' && pending.value){
      await nextTick();
      const first=remaining.value[0];
      jump(issues.value[first],first,false,false);
    }
  }
}
onUnmounted(()=>{clearInterval(tick);controller?.abort();});
function alignLine(element,start,end){
  const rect=textareaSelection(element,start,end)[0];
  if(rect)element.scrollTop+=rect.top-element.getBoundingClientRect().top-element.clientHeight*.35;
}
function locate(element,start,end){
  if(!element||start<0)return;
  element.focus({preventScroll:true});
  element.setSelectionRange(start,end);
  alignLine(element,start,end);
  element.scrollIntoView({block:'nearest'});
}
function jump(issue,i,source=false,pin=true){
  show(i,pin);
  if(source){
    const from=original.value.indexOf(issue.originalQuote);
    locate(reference.value,from,from+issue.originalQuote.length);
  }else{
    locate(editor.value,issue.start,issue.end);
    if(!comparing.value||!reference.value||!issue.originalQuote||!linked.value)return;
    const quote=issue.originalQuote;
    const from=original.value.indexOf(quote);
    if(from>=0&&from===original.value.lastIndexOf(quote)){
      alignLine(reference.value,from,from+quote.length);
    }else{
      // 同一摘录出现多次时，仅在两稿行数一致且同一行有原文证据时同步滚动。
      const lines=original.value.split('\n');
      if(lines.length!==draft.value.split('\n').length||!lines[issue.line-1]?.includes(quote))return;
      const start=lines.slice(0,issue.line-1).reduce((sum,line)=>sum+line.length+1,0)+lines[issue.line-1].indexOf(quote);
      alignLine(reference.value,start,start+quote.length);
    }
  }
}
function updateIssue(i,patch){
  retryError.value=null;
  result.value={...result.value,issues:issues.value.map((row,index)=>index===i?{...row,...patch}:row)};
}
function replaceSuggestion(i,suggestion){
  updateIssue(i,{suggestion,previous:issues.value[i].suggestion});
}
function ignore(i){
  if(busy.value)return;
  remember('忽略');
  updateIssue(i,{done:'已忽略'});
  close();
}
async function accept(index=-1){
  if(!result.value||busy.value)return;
  const batch=index<0,indices=batch?plan.value.indices:[index];
  if(!indices.length)return;
  const top=editor.value.scrollTop;
  let edited;
  try{edited=applyEdits(draft.value,issues.value,indices);}
  catch(e){notify(e.message,true);return;}
  remember(batch?'一键采纳':'采用建议');
  draft.value=edited.draft;
  result.value={...result.value,issues:edited.issues};
  close();
  retryError.value=null;
  await nextTick();
  if(batch){
    editor.value.scrollTop=top;
    notify('已采纳 '+indices.length+' 条'+(pending.value?'，另有 '+pending.value+' 条待核对':''));
  }else{
    const item=edited.issues[index];
    locate(editor.value,item.start,item.end);
  }
}
function stop(){controller?.abort();}
const router=useRouter();
function configure(){router.push('/channels/general');}

function navigate(direction){
  const list=remaining.value;
  if(!list.length || replacing.value)return;
  const next=currentIndex.value<0?(direction>0?0:list.length-1):(currentIndex.value+direction+list.length)%list.length;
  jump(issues.value[list[next]],list[next]);
}
function editDraft(value){
  if(value===draft.value)return;
  close();
  history.value=[];retryError.value=null;
  if(result.value){
    const moved=rebaseIssues(draft.value,value,result.value.issues);
    result.value={...result.value,issues:moved,edited:true};
    if(!moved.some(i=>!i.done))reset();
  }else reset();
  draft.value=value;
}
function downloadPdf(){
  if(!attached.value || !imported.value?.file)return;
  const anchor=document.createElement('a');
  anchor.href=URL.createObjectURL(imported.value.file);
  anchor.download=imported.value.file.name;
  anchor.click();setTimeout(()=>URL.revokeObjectURL(anchor.href),1500);
}
function downloadDraft(){
  const anchor=document.createElement('a');
  anchor.href=URL.createObjectURL(new Blob([draft.value],{type:'text/plain;charset=utf-8'}));
  anchor.download='校对稿.'+(markdown.value||preview.value?'md':'txt');
  anchor.click();setTimeout(()=>URL.revokeObjectURL(anchor.href),1500);
}
let map,geometry;
const expected=new WeakMap();
function linkScroll(index){
  if(index===1)sync();
  const a=reference.value,b=editor.value;
  if(!linked.value||!a||!b||!showReference.value)return;
  const el=index?b:a,other=index?a:b,top=expected.get(el);
  expected.delete(el);
  if(top!=null && Math.abs(el.scrollTop-top)<1)return;
  const key=[a.clientWidth,a.clientHeight,a.scrollHeight,b.clientWidth,b.clientHeight,b.scrollHeight].join('/');
  if(!map||key!==geometry){
    const snapshot=imported.value;
    const units=snapshot?.source===original.value&&snapshot.initial===draft.value?snapshot.units:null;
    map=scrollMap(a,b,original.value,draft.value,units);
    geometry=key;
  }
  const next=map(index,el.scrollTop);
  if(Math.abs(other.scrollTop-next)>.5){
    other.scrollTop=next;
    expected.set(other,other.scrollTop);
  }
}
watch([original,draft,preview,linked,showReference,()=>w.preferences.fontSize,()=>w.preferences.lineNumbers],()=>{
  map=null;schedule();
},{flush:'post'});
function togglePreview(){
  close();
  preview.value=!preview.value;
}
function toggleLink(){
  w.preferences.linked=!linked.value;
  if(linked.value)nextTick(()=>linkScroll(1));
}
</script>

<template>
  <WorkspacePage class="proof" title="文章校对" :busy="busy" @back="$emit('close')">
    <template #actions>
      <button v-if="history.length" class="undo" :disabled="busy" :title="'撤销'+history.at(-1).action" aria-label="撤销" @click="undo"><Undo2/><span>撤销</span></button>
      <button class="clear danger" :disabled="busy||!(draft||original)" :title="comparing?'清空两栏和建议，可撤销':'清空此页所有稿件和建议，可撤销'" aria-label="清空全部" @click="clearText('all')"><Trash2/><span>清空全部</span></button>
      <button class="secondary bring" aria-label="带入创作稿" title="带入创作稿" :disabled="busy||!w.draft" @click="importDraft()"><FileInput/><span>带入创作稿</span></button>
    </template>
    <div class="toolbar">
      <div class="modes" role="group" aria-label="校对方式">
        <button :aria-pressed="!comparing" :disabled="busy" @click="changeMode('language')"><ScanText/>文字校对</button>
        <button :aria-pressed="comparing" :disabled="busy" @click="changeMode('compare')"><FileDiff/>原文对照</button>
      </div>
      <button v-if="showReference||preview" class="link" :aria-pressed="linked" :title="linked?'关闭滚动联动':'开启滚动联动'" @click="toggleLink">
        <component :is="linked?Link2:Unlink2"/>{{linked?'联动滚动':'独立滚动'}}
      </button>
      <label v-if="w.generalChannels.length" class="selector">通用渠道
        <select v-model="channelId" :disabled="busy" @change="reset()">
          <option v-if="!current" disabled :value="channelId">请选择渠道</option>
          <option v-for="c in w.generalChannels" :value="c.id" :key="c.id">{{c.name}} · {{c.model}}</option>
        </select>
      </label>
      <small v-else-if="w.remoteDesk" class="push">请在工作台本机添加通用渠道</small>
      <button v-else class="secondary" @click="configure"><Settings2/>配置通用渠道</button>
      <label v-if="current" class="selector effort" title="本浏览器按通用渠道保存，和 AI 辅助分段共用">
        思考级别
        <select v-model="thinking" :disabled="busy" aria-label="思考级别">
          <option v-for="id in thinkingLevels(current.model)" :key="id" :value="id">{{thinkingLabels[id]}}</option>
        </select>
      </label>
      <button class="primary" v-if="!busy" :disabled="!ready||total>50000" @click="check()"><BookOpenCheck/>{{result&&!result.edited?'重新校对':'开始校对'}}</button>
      <button class="stop" v-else @click="stop"><Square/>{{replacing?'停止生成':'停止校对'}}</button>
    </div>

    <div v-if="!phase" class="scope">
      <span class="mode-note">按自然段校对</span>
      <span class="scope-info">{{comparing?'核对事实、术语、增删和否定条件':'检查错别字、搭配不当、语法和标点'}}</span>
      <span class="tip" v-if="total>50000">单次上限 50,000 个字符，请缩短稿件。</span>
      <span class="tip" v-else-if="!current">请先添加通用渠道。</span>
      <span class="tip" v-else>{{comparing?'原文与待校对稿':'仅待校对稿'}}将发送至 {{current.name}} · 长文按段分批</span>
    </div>
    <section v-else ref="taskBar" class="task-bar" :class="{running:busy,failed:phase==='failed'||phase==='unchanged'}" aria-label="校对请求状态">
      <span class="stage" role="status">
        <Activity v-if="busy"/><CheckCircle2 v-else-if="phase==='done'||phase==='rephrased'"/><Square v-else/>{{stageLabel}}
      </span>
      <span v-if="batch">第 {{batch}} 批</span>
      <span class="runtime"><Clock3/>{{time(elapsed)}}</span>
      <span v-if="busy&&received">已接收 {{received.toLocaleString()}} 字符</span>
      <span v-if="stale" class="slow">已 {{waitingSeconds}} 秒未收到新数据，可继续等待或停止</span>
      <span v-if="error" role="alert">{{error}}</span>
      <span class="warning" v-if="result?.unlocated">另有 {{result.unlocated}} 条无法准确定位，已跳过。</span>
      <span v-if="result?.edited" class="warning">稿件已编辑，改动处可重新校对。</span>
      <span v-if="result&&!pending&&!result.edited">{{result.issues.length?'本轮建议已处理':result.unlocated?'没有可定位的建议':'本轮未发现明显问题'}}</span>
      <div v-if="pending" class="issue-nav" role="group" aria-label="建议导航">
        <button :disabled="replacing" aria-label="上一条建议" @click="navigate(-1)"><ChevronUp/></button>
        <button :disabled="replacing" class="issue-count" @click="currentIndex<0?navigate(1):jump(active,selected)" title="定位当前建议">
          {{currentIndex<0?'共 '+pending+' 条建议':(currentIndex+1)+' / '+pending+' 条建议'}}
        </button>
        <button :disabled="replacing" aria-label="下一条建议" @click="navigate(1)"><ChevronDown/></button>
        <button v-if="busy&&!replacing&&live.length" class="live-locate" @click="jump(live[0],0)">第 {{live[0].line}} 行</button>
        <button v-if="result" class="apply-all" :disabled="busy||!plan.indices.length" @click="accept()"
          :title="'采纳 '+plan.indices.length+' 条可直接替换的建议，可撤销'"><CheckCheck/>一键采纳 ({{plan.indices.length}})</button>
      </div>
      <span class="sender" v-if="!pending&&!error" :title="runLabel">{{runLabel}}</span>
    </section>
    <div class="layout" :class="{compare:showReference,expanded:preview,numbered:w.preferences.lineNumbers}" :style="{'--proof-font':w.preferences.fontSize+'px'}">
      <section v-if="showReference" class="paper original">
        <header><h2><AlignLeft/>原文</h2><small>{{count(original)}} 字</small><small v-if="!comparing">只读</small>
          <button v-if="attached && imported.file" class="pdf push" title="下载本次导入的朱雀 PDF 原件" aria-label="下载朱雀 PDF" @click="downloadPdf"><FileChartColumn/>朱雀 PDF</button>
          <span v-else-if="attached" class="pdf push" title="原文已匹配朱雀检测报告"><FileChartColumn/>朱雀报告</span>
          <button v-if="comparing" class="danger" :class="{push:!attached}" :disabled="busy||!original" title="只清空原文" aria-label="清空原文" @click="clearText('original')"><Trash2/></button>
        </header>
        <ReportBar v-if="attached" :workspace="reportWorkspace" read-only @jump="overview?.jump($event)"/>
        <div v-else-if="original && imported?.report" class="detached">原文已修改，原报告标记已暂停。</div>
        <div class="paper-body">
          <div class="editor-body">
            <textarea ref="reference" v-model="original" :readonly="busy||!comparing" @input="reset()" @scroll="linkScroll(0)" aria-label="校对原文" spellcheck="false" placeholder="粘贴改写前的原文…"></textarea>
            <LineNumbers v-if="w.preferences.lineNumbers" :editor="reference" :content="original" :font-size="w.preferences.fontSize"/>
          </div>
          <SourceOverview ref="overview" :editor="reference" :text="original" :report="attached" :colors="w.preferences.reportColors" :enabled="w.preferences.minimap" :font-size="w.preferences.fontSize"/>
        </div>
      </section>
      <section class="paper draft-paper">
        <header>
          <h2><FilePenLine/>待校对稿</h2><small>{{count(draft)}} 字</small>
          <button class="preview-button push" :aria-pressed="preview" :title="preview?'收起 Markdown 预览':'实时预览 Markdown'" @click="togglePreview">
            <component :is="preview?EyeOff:Eye"/>{{preview?'收起预览':'预览'}}
          </button>
          <button class="copy" :disabled="!draft" title="复制校对稿" aria-label="复制校对稿" @click="copyText(draft)"><Copy/></button>
          <button :disabled="!draft" title="下载校对稿" aria-label="下载校对稿" @click="downloadDraft"><Download/></button>
          <button class="danger" :disabled="busy||!draft" title="只清空待校对稿" aria-label="清空待校对稿" @click="clearText('draft')"><Trash2/></button>
        </header>
        <div class="paper-body">
          <div class="editor-body">
            <textarea ref="editor" v-model="editableDraft" :readonly="busy" @scroll="linkScroll(1)"
              @pointermove="hover" @pointerleave="leave" @click="click" @keydown.f8.prevent="navigate($event.shiftKey?-1:1)"
              @keydown.ctrl.enter.prevent="!busy&&total<=50000&&check()" aria-label="待校对稿" spellcheck="false"
              :placeholder="comparing?'粘贴改写后的文章…':'粘贴文章，检查错别字、语法和标点…'"></textarea>
            <div class="proof-ink" aria-hidden="true">
              <i v-for="(mark,i) in marks" :key="i" class="underline" :class="{active:mark.index===selected,meaning:['语义变化','术语','遗漏','新增'].includes(mark.kind)}"
                :style="{left:mark.x+'px',top:mark.top+'px',width:mark.width+'px',height:mark.height+'px'}"></i>
            </div>
            <LineNumbers v-if="w.preferences.lineNumbers" :editor="editor" :content="draft" :font-size="w.preferences.fontSize"/>
          </div>
          <SourceOverview :editor="editor" label="待校对稿" :text="draft" :colors="false" :enabled="w.preferences.minimap" :font-size="w.preferences.fontSize"/>
        </div>
        <div v-if="pending" class="proof-hint"><i></i>悬停或点击下划线查看建议 · F8 下一条</div>
      </section>
      <section v-if="preview" class="paper preview-paper" aria-label="Markdown 预览">
        <header>
          <h2><Eye/>Markdown 预览</h2>
          <button v-if="draft.includes('![')" class="preview-button" :title="showImages?'隐藏图床图片':'浏览器将直接访问稿件中的图片地址'"
            @click="showImages=!showImages">{{showImages?'隐藏图片':'显示图片'}}</button>
          <button title="关闭预览" aria-label="关闭预览" @click="togglePreview"><X/></button>
        </header>
        <ProofPreview :text="draft" :editor="editor" :linked="linked" :show-images="showImages"/>
      </section>
    </div>
    <article v-if="focusIssue" ref="card" class="cards proof-pop" :style="position" aria-label="校对建议" @pointerenter="enter" @pointerleave="leave">
      <div class="pop-heading">
        <b class="badge">{{active.kind}}</b>
        <button v-if="!busy||replacing" @click="jump(active,selected)"><MapPin/>第 {{active.line}} 行</button>
        <span v-else>第 {{active.line}} 行</span>
        <button class="push" :disabled="replacing" title="关闭建议" aria-label="关闭建议" @click="close"><X/></button>
      </div>
      <div class="pop-diff"><del>{{active.quote}}</del><ArrowRight v-if="active.suggestion"/><ins v-if="active.suggestion">{{active.suggestion}}</ins></div>
      <p class="reason">{{active.reason}}</p>
      <p v-if="comparing&&active.originalQuote" class="evidence">原文 · {{active.originalQuote}}
        <button v-if="original.indexOf(active.originalQuote)===original.lastIndexOf(active.originalQuote)" @click="jump(active,selected,true)">查看原文</button>
      </p>
      <p v-if="plan.reasons.has(selected)" class="review">{{plan.reasons.get(selected)}}</p>
      <p v-if="retryError?.index===selected" role="alert" class="warning">{{retryError.message}}</p>
      <div v-if="replacing" class="actions">
        <small>{{stageLabel}} · {{time(elapsed)}}</small>
        <button class="stop" @click="stop"><Square/>停止</button>
      </div>
      <div v-else-if="result" class="actions">
        <button v-if="active.previous" class="previous" title="切换到上一条说法" aria-label="切换到上一条说法" @click="replaceSuggestion(selected,active.previous)"><Undo2/>上一版</button>
        <button class="push" @click="ignore(selected)">忽略</button>
        <button v-if="comparing&&active.originalQuote" class="rephrase" title="向所选渠道再请求一次" @click="check(selected)"><RefreshCw/>换个说法</button>
        <button v-if="canApply(draft,active)" class="primary" @click="accept(selected)"><Check/>采用建议</button>
      </div>
      <small v-else>校对完成后即可采纳或忽略。</small>
    </article>
  </WorkspacePage>
</template>

<style scoped>
.proof :deep(.page-body){display:flex;flex-direction:column;padding:15px clamp(14px,1.4vw,30px) 18px;--map-width:clamp(34px,3.2vw,66px)}
.toolbar,.modes,.selector,.paper header,.actions,.issue-nav,.pop-heading,.pop-diff,.pdf,.proof-hint{display:flex;align-items:center;gap:10px}
.toolbar{flex-wrap:wrap}.modes{padding:4px;background:#e7eeef;border-radius:11px;gap:3px}
.modes button{padding-inline:16px}.modes [aria-pressed=true]{color:#007767;background:white;box-shadow:0 1px 4px #1d453c1c;font-weight:600}
.selector,.toolbar>.secondary{margin-left:auto}
.selector.effort{margin-left:0}
.selector{font-size:13px;color:var(--text);min-width:0;white-space:nowrap}
select{min-width:0;max-width:min(285px,50vw);border:1px solid var(--line);padding:9px;background:white;border-radius:9px}
.scope,.stage,.runtime,.task-bar{display:flex;align-items:center;gap:7px}
.scope{flex-wrap:wrap;margin:9px 2px 13px;font-size:13px}
.tip{margin-left:auto;color:#60737d;font-size:12px;overflow-wrap:anywhere}
.task-bar{flex:none;position:relative;flex-wrap:wrap;gap:8px 18px;margin:10px 0 12px;padding:7px 13px;border:1px solid #cde6df;background:#f0faf7;border-radius:10px;font-size:13px;color:#425e64;font-variant-numeric:tabular-nums;overflow:hidden}
.stage{color:#007662;font-weight:650}
.task-bar svg{width:16px;height:16px}
.task-bar.failed{background:#fff7f5;border-color:#eacac6}
.failed .stage{color:#a63835}
.sender{margin-left:auto;color:#557174;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.slow{color:#945516}
@media(prefers-reduced-motion:no-preference){
 .running::after{content:"";position:absolute;left:0;bottom:0;height:2px;width:34%;background:linear-gradient(90deg,transparent,#0da48a,transparent);animation:activity 2s linear infinite}
 @keyframes activity{from{transform:translateX(-100%)}to{transform:translateX(300%)}}
}

.mode-note{font-weight:600;color:#087866}
.scope-info{color:#647680}
.link{font-size:13px;gap:5px}
.link[aria-pressed=true]{color:#067361}
.toolbar .primary,.toolbar .stop{min-height:44px;padding-inline:17px}
.toolbar .stop{margin-left:auto}
.toolbar .selector~.stop{margin-left:0}
.proof .clear,.proof .undo,.proof .bring{font-size:13px}
.undo,.rephrase,.previous{color:var(--accent)}
.push,.issue-nav{margin-left:auto}
.issue-nav{gap:3px;flex-wrap:wrap}
.issue-nav button,.paper header button,.proof-pop button{min-height:30px;gap:5px;padding:4px 7px;font-size:13px}
.issue-nav svg,.paper header button svg,.proof-pop svg{width:15px;height:15px}
.issue-count,.live-locate,.pdf{color:#007763}
.apply-all{margin-left:7px;background:var(--accent);color:#fff;font-weight:600}
.apply-all:enabled:hover{background:#006d5f;color:white}
.layout{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;flex:1;min-height:390px;--gutter:43px}
.layout.compare,.layout.expanded{grid-template-columns:repeat(2,minmax(0,1fr))}
.layout.compare.expanded{grid-template-columns:minmax(0,1fr) minmax(0,1.05fr) minmax(0,1fr);--map-width:clamp(25px,2.4vw,48px)}
.layout:not(.expanded):not(.compare){max-width:1050px;width:100%;align-self:center}
.paper{display:flex;flex-direction:column;overflow:hidden;min-width:0;min-height:0;background:white;border:1px solid #dce5e6;border-radius:15px;box-shadow:0 2px 5px #17393803}
.paper:focus-within{border-color:#75bfaf;box-shadow:0 0 0 2px #0786750a}
.paper header{min-height:54px;flex-wrap:wrap;gap:5px;padding:8px 12px 8px 17px;border-bottom:1px solid #eaf0f0}
.paper h2{display:flex;align-items:center;gap:7px;font-size:16px;white-space:nowrap;font-weight:650}
.paper h2 svg{color:#667b84}
.draft-paper h2 svg,.preview-paper h2 svg{color:var(--accent)}
.preview-paper h2{margin-right:auto}
.paper header small{white-space:nowrap;margin-left:2px}
.pdf{gap:5px;font-size:12px}
.preview-button{color:#087c6c;background:#ecf8f5;font-weight:600}
.preview-button[aria-pressed=true]{color:white;background:#078675}
.detached{padding:6px 15px;font-size:12px;background:#fff6e2;color:#825715}
.paper-body{display:flex;flex:1;min-height:0}
.editor-body{position:relative;flex:1;min-width:0;min-height:0;overflow:hidden}
textarea{position:relative;display:block;width:100%;height:100%;resize:none;padding:18px 16px;border:0;outline:none;font-size:var(--proof-font);line-height:2;letter-spacing:.24px;background:white local no-repeat 0 0;color:#293a44;scrollbar-width:thin;scrollbar-color:#d0dfde transparent;overflow-wrap:break-word;tab-size:4}
textarea::placeholder{color:#84969f}
.numbered textarea{padding-left:calc(var(--gutter) + 13px)}
.proof-ink{pointer-events:none;position:absolute;inset:0;overflow:hidden}
.underline{position:absolute;--ink:#d85348;border-bottom:2px solid var(--ink);background:#df59400d;box-sizing:content-box;padding-bottom:1px;border-radius:2px}
.underline.meaning{--ink:#c5790c;background:#ffc04b1f}
.underline.active{background:#f9a63935;border-bottom-width:3px}
.proof-hint{padding:7px 14px;border-top:1px solid #e9eeee;color:#65777f;font-size:12px;gap:8px}
.proof-hint i{display:block;width:15px;height:6px;border-bottom:2px solid #d85348;background:#fff4ef}
.proof-pop{position:fixed;z-index:65;width:min(386px,calc(100vw - 20px));max-height:min(405px,55dvh);padding:12px 15px;background:#fff;border:1px solid #c7dbd7;border-radius:13px;box-shadow:0 9px 34px #102f3929,0 2px 6px #253d4112;font-size:14px;overflow:auto;overscroll-behavior:contain;overflow-wrap:anywhere}
.pop-heading{gap:7px;color:#74818a;font-size:12px}
.pop-heading button{font-size:12px;padding:2px 4px;min-height:24px}
.badge{padding:2px 8px;font-size:12px;font-weight:600;color:#075f53;background:#e4f5ee;border-radius:6px}
.pop-diff{gap:7px;flex-wrap:wrap;align-items:baseline;margin:9px 0;line-height:1.65;font-size:15px;white-space:pre-wrap}
.pop-diff del,.pop-diff ins{border-radius:4px;padding:1px 5px;min-width:0}
.pop-diff del{color:#ac3931;background:#ffefef}
.pop-diff ins{color:#006c54;background:#def6e9;text-decoration:none}
.pop-diff svg{color:#748e90;align-self:center}
.reason,.evidence,.review,.warning{font-size:13px;white-space:pre-wrap;margin:6px 0;color:#4e656e}
.evidence,.review{background:#f4f7f8;border-radius:6px;padding:6px 9px}
.evidence button{display:inline-flex;min-height:22px;padding:0 2px;color:#087864;font-size:12px}
.review,.warning{color:#93510a}.review{background:#fff7e8}
.actions{flex-wrap:wrap;gap:4px;padding-top:9px;border-top:1px solid #ebf0f1;margin-top:10px}
.actions button.primary{padding:5px 10px}
@media (max-width:1330px){.layout.compare.expanded{gap:9px;--gutter:34px}.expanded .paper header{padding-inline:8px}.expanded .paper header button{padding-inline:5px}.expanded .paper header small{display:none}.toolbar{gap:7px}.selector select{max-width:220px}}
@media (max-width:1120px){.layout{--gutter:33px;--map-width:30px}.toolbar .selector{margin-left:0}.paper header{padding-inline:10px}.paper h2{font-size:15px}.numbered textarea{padding-left:calc(var(--gutter) + 9px);padding-right:11px}.modes button{padding-inline:9px}.tip{margin-left:0}}
@media (min-width:761px) and (max-width:1000px){.layout.compare.expanded{grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:minmax(390px,56vh) minmax(320px,45vh);flex:none}.compare .preview-paper{grid-column:1/-1}}
@media(max-width:760px){
 .proof :deep(.page-body){padding:10px 10px 14px}
 .layout,.layout.compare,.layout.expanded,.layout.compare.expanded{grid-template-columns:minmax(0,1fr);grid-auto-rows:minmax(360px,59svh);flex:none;gap:12px;--map-width:26px}
 .proof .bring span,.proof .undo span,.proof .clear span{display:none}
 .proof .bring,.proof .undo,.proof .clear{padding:5px;gap:4px}
 .proof :deep(.nav h1){white-space:nowrap}
 .proof :deep(.nav .back){padding:5px;font-size:12px}
 .proof :deep(.nav .back svg){display:none}
 .toolbar{gap:7px;justify-content:space-between}
 .toolbar .selector{width:100%;font-size:13px;gap:6px}
 .toolbar .selector:not(.effort) select{flex:1;max-width:none}
 .toolbar .selector.effort{width:auto;flex:1}
 .toolbar .selector.effort select{flex:1;max-width:145px}
 .toolbar .primary,.toolbar .stop{font-size:13px;min-height:37px;padding:6px 9px;gap:4px}
 .link{font-size:12px;padding:5px;gap:4px}
 .modes button{font-size:13px;padding:6px;gap:4px;min-height:30px}
 .scope{gap:5px;font-size:12px;margin:8px 0 11px}.scope-info,.tip,.sender{font-size:12px}
 .task-bar{gap:4px 10px;padding:6px 9px;font-size:12px}.issue-nav{width:100%;margin:0}.issue-nav .apply-all{margin-left:auto}
 .paper header{min-height:46px;padding:6px 9px}.paper header button{padding-inline:4px}
 .proof-pop{padding:10px 12px;max-height:44svh}
 .proof-pop .actions button{font-size:12px;padding-inline:5px}
}
@media(max-width:400px){.draft-paper header small,.modes svg{display:none}.toolbar .selector.effort select{max-width:110px}.proof :deep(.nav .inline){gap:1px}.proof :deep(.nav h1){font-size:15px}}
</style>
