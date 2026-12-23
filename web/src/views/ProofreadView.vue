<script setup>
import {computed,ref,shallowRef,watch,onActivated,onUnmounted,nextTick} from 'vue';
import {BookOpenCheck,Copy,FileInput,ScanText,Square,Check,ArrowRight,FileDiff,Activity,Clock3,ListChecks,MapPin,CheckCircle2,Settings2,CheckCheck,Trash2,Undo2,RefreshCw} from 'lucide-vue-next';
import {api} from '../api.js';
import {useRouter} from 'vue-router';
import LineNumbers from './LineNumbers.vue';
import {textareaSelection} from '../linkedScroll.js';
import {checks} from '../../../shared/proofread.js';
import {applyEdits,canApply,planEdits} from '../proofreadEdits.js';
import {copyText,count,notify} from '../ui.js';
import WorkspacePage from '../WorkspacePage.vue';

const props=defineProps({workspace:Object,sourceTicket:Number});
const w=props.workspace;
defineEmits(['close']);
const mode=ref('language'),original=ref(''),draft=ref(''),channelId=ref('');
const busy=ref(false),result=ref(null),error=ref(''),editor=ref(),reference=ref(),selected=ref(-1);
const comparing=computed(()=>mode.value==='compare');
const current=computed(()=>w.generalChannels.find(c=>c.id===channelId.value));
const ready=computed(()=>!!(draft.value.trim()&&(!comparing.value||original.value.trim())&&current.value));
const total=computed(()=>draft.value.length+(comparing.value?original.value.length:0));
const pending=computed(()=>result.value?.issues.filter(entry=>!entry.done).length);
const plan=computed(()=>planEdits(draft.value,result.value?.issues||[],comparing.value));
const history=shallowRef([]);
const changing=ref(-1),retryError=ref(null);
const replacing=computed(()=>changing.value>=0);
const scope=computed(()=>checks[mode.value]);
const stages={
  starting:'正在提交',queued:'等待渠道空位',requesting:'等待模型响应',connected:'已连接，等待模型输出',
  thinking:'模型正在思考',receiving:'正在接收建议',checking:'核对原句和行号',done:'校对完成',
  failed:'校对未完成',stopped:'校对已停止',rephrased:'新说法已生成',cancelled:'已停止生成',unchanged:'已保留原建议'
};
const phase=ref(''),elapsed=ref(0),lastUpdate=ref(0),received=ref(0),live=ref([]);
const issues=computed(()=>result.value?.issues??live.value);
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
    received.value=data.received;
  }
  if(event==='issue')live.value.push(data);
}
let controller,lastTicket=props.sourceTicket;
defineExpose({busy});
function reset(keepHistory=false){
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
  result.value=previous.result;selected.value=previous.selected;
  phase.value=previous.phase;elapsed.value=previous.elapsed;received.value=previous.received;
  error.value=previous.error;retryError.value=null;
  await nextTick();
  if(reference.value)reference.value.scrollTop=previous.left||0;
  editor.value.scrollTop=previous.right||0;
  notify('已撤销'+previous.action);
}
async function clearText(which){
  if(busy.value)return;
  remember('清空');
  if(which!=='draft')original.value='';
  if(which!=='original')draft.value='';
  reset(true);
  await nextTick();
  const field=which==='draft'?editor.value:(reference.value||editor.value);
  field.focus();
}
watch(()=>w.generalChannels,list=>{
  if(!busy.value&&!list.some(c=>c.id===channelId.value))channelId.value=(list.find(c=>c.isDefault)||list[0])?.id||'';
},{immediate:true});
function importDraft(force=false){
  if(!w.draft)return;
  const pair=w.result&&!w.dirty;
  if(!force&&(draft.value||original.value)&&!confirm('用创作页的内容替换当前校对草稿？'))return;
  reset();
  original.value=pair?w.draft.replace(/\r\n?/g,'\n'):'';
  draft.value=(pair?w.output:w.draft).replace(/\r\n?/g,'\n');
  mode.value=pair?'compare':'language';
}
if(w.draft)importDraft(true);
onActivated(()=>{
  if(props.sourceTicket!==lastTicket){lastTicket=props.sourceTicket;importDraft();}
});
function changeMode(value){
  if(value!==mode.value){mode.value=value;reset();}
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
      const answer=await api.rephraseIssue({channelId:sender.id,quote,originalQuote,reason,suggestion,
        before:draft.value.slice(Math.max(0,start-80),start),after:draft.value.slice(end,end+80)},signal,onProgress);
      signal.throwIfAborted();
      replaceSuggestion(index,answer.suggestion);
      phase.value='rephrased';
      received.value=answer.received??received.value;
      return;
    }
    const report=await api.proofread({channelId:sender.id,mode:mode.value,text:draft.value,
      ...(comparing.value?{original:original.value}:{})},signal,onProgress);
    signal.throwIfAborted();
    selected.value=-1;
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
function jump(issue,i,source=false){
  selected.value=i;
  if(source){
    const from=original.value.indexOf(issue.originalQuote);
    locate(reference.value,from,from+issue.originalQuote.length);
  }else{
    locate(editor.value,issue.start,issue.end);
    if(!reference.value||!issue.originalQuote||!w.preferences.linked)return;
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
  selected.value=index;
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
      <label v-if="w.generalChannels.length" class="selector">通用渠道
        <select v-model="channelId" :disabled="busy" @change="reset()">
          <option v-if="!current" disabled :value="channelId">请选择渠道</option>
          <option v-for="c in w.generalChannels" :value="c.id" :key="c.id">{{c.name}} · {{c.model}}</option>
        </select>
      </label>
      <small v-else-if="w.remoteDesk" class="push">请在工作台本机添加通用渠道</small>
      <button v-else class="secondary" @click="configure"><Settings2/>配置通用渠道</button>
      <button class="primary" v-if="!busy" :disabled="!ready||total>50000" @click="check()"><BookOpenCheck/>{{result?'重新校对':'开始校对'}}</button>
      <button class="stop" v-else @click="stop"><Square/>{{replacing?'停止生成':'停止校对'}}</button>
    </div>
    <div class="scope">
      <div class="scope-title"><ListChecks/>本次检查</div>
      <span class="scope-tag" v-for="[key,detail] in scope" :key="key" :title="detail">{{key}}</span>
      <span class="tip" v-if="total>50000">单次上限 50,000 个字符，请分段处理。</span>
      <span class="tip" v-else-if="!current">先添加通用渠道，草稿可以提前填写。</span>
      <span class="tip" v-else-if="!phase">{{comparing?'原文和待校对稿':'仅待校对稿'}}将发送至 {{current.name}}</span>
      <span class="tip" v-else>{{comparing?'原文和待校对稿合计':'待校对稿'}} {{total.toLocaleString()}} 字符</span>
    </div>
    <section v-if="phase" ref="taskBar" class="task-bar" :class="{running:busy,failed:phase==='failed'||phase==='unchanged'}" aria-label="校对请求状态">
      <div class="stage" role="status">
        <Activity v-if="busy"/><CheckCircle2 v-else-if="phase==='done'||phase==='rephrased'"/><Square v-else/>
        {{ stageLabel }}
      </div>
      <span class="runtime"><Clock3/>{{time(elapsed)}}</span>
      <span v-if="received" title="通用渠道返回的校对数据，包含格式字符，不含思考内容">已接收 {{received.toLocaleString()}} 字符</span>
      <span v-if="busy&&live.length">{{live.length}} 条建议</span>
      <span v-if="stale" class="slow">已 {{waitingSeconds}} 秒未收到新数据，可继续等待或停止</span>
      <span v-else class="sender" :title="runLabel">{{runLabel}}</span>
    </section>
    <div class="layout" :class="{compare:comparing,numbered:w.preferences.lineNumbers}" :style="{'--proof-font':w.preferences.fontSize+'px'}">
      <section v-if="comparing" class="paper">
        <header><h2>原文</h2><small>{{count(original)}} 字</small>
          <button class="danger push" :disabled="busy||!original" title="只清空原文" aria-label="清空原文" @click="clearText('original')"><Trash2/>清空</button>
        </header>
        <div class="editor-body">
          <textarea ref="reference" v-model="original" :readonly="busy" @input="reset()" aria-label="校对原文" spellcheck="false" placeholder="粘贴改写前的原文…"></textarea>
          <LineNumbers v-if="w.preferences.lineNumbers" :editor="reference" :content="original" :font-size="w.preferences.fontSize"/>
        </div>
      </section>
      <section class="paper">
        <header><h2>待校对稿</h2><small>{{count(draft)}} 字</small>
          <button class="push" :disabled="!draft" title="复制校对稿" @click="copyText(draft)"><Copy/>复制</button>
          <button v-if="comparing" class="danger" :disabled="busy||!draft" title="只清空待校对稿" aria-label="清空待校对稿" @click="clearText('draft')"><Trash2/>清空</button>
        </header>
        <div class="editor-body">
          <textarea ref="editor" v-model="draft" :readonly="busy" @input="reset()" aria-label="待校对稿" spellcheck="false"
          :placeholder="comparing?'粘贴改写后的文章…':'粘贴文章，检查错别字、语法和标点…'"></textarea>
          <LineNumbers v-if="w.preferences.lineNumbers" :editor="editor" :content="draft" :font-size="w.preferences.fontSize"/>
        </div>
      </section>
      <section class="paper findings">
        <header><h2>校对建议</h2>
          <span v-if="busy&&!replacing" class="badge">已收到 {{live.length}} 条</span>
          <span v-else-if="result" class="badge">{{pending}} 条待处理</span>
          <button v-if="result&&pending" class="apply-all push" :disabled="busy||!plan.indices.length" @click="accept()"
            :title="'采纳 '+plan.indices.length+' 条可直接替换的建议，可撤销'"><CheckCheck/>一键采纳 ({{plan.indices.length}})</button>
        </header>
        <div v-if="error" role="alert" class="blank" :class="{red:phase==='failed'}">{{error}}</div>
        <div v-else-if="!result&&!live.length" class="guide">
          <b>{{comparing?'检查改写有没有改变原意':'检查用字和表达是否准确'}}</b>
          <div v-for="[key,detail] in scope" :key="key" class="guide-item"><Check/><strong>{{key}}</strong><span>{{detail}}</span></div>
          <p v-if="busy">{{ phase==='receiving'?'正在整理第一条建议，核对原句后会在这里显示。':'收到可定位的建议后会逐条显示，无需等待整篇结束。' }}</p>
          <p v-else>{{comparing?'只纠正意思有出入的地方，尽量保留改写稿的说法。还可以点「换个说法」单独生成新建议。':'保留原有语气和排版。'}} 采纳只修改此页草稿，可撤销。</p>
        </div>
        <div v-else class="cards">
          <small v-if="busy&&!replacing">可以先定位查看，校对完成后可逐条采用或一键采纳。</small>
          <small v-else-if="plan.reasons.size">有 {{plan.reasons.size}} 条建议需要单独核对。</small>
          <small v-else-if="pending">采纳只修改此页草稿，可撤销。</small>
          <p v-if="result?.unlocated" class="warning">另有 {{result.unlocated}} 条无法准确定位，已跳过。</p>
          <div v-if="result&&!pending" class="blank"><CheckCircle2/>{{result.issues.length?'本轮建议已处理':result.unlocated?'没有可定位的建议':'本轮未发现明显问题'}}<p>重要事实仍建议人工核实。</p></div>
          <article v-for="(item,i) in issues" :key="i" :class="{chosen:selected===i,done:item.done}">
            <div class="inline"><b class="badge">{{item.kind}}</b>
              <button v-if="!item.done" @click="jump(item,i)"><MapPin/>第 {{item.line}} 行</button>
              <small v-else>{{item.done}}</small>
            </div>
            <p v-if="comparing&&item.originalQuote" class="evidence">原文 · {{item.originalQuote}}
              <button v-if="original.indexOf(item.originalQuote)===original.lastIndexOf(item.originalQuote)" @click="jump(item,i,true)">查看原文</button>
            </p>
            <p class="quote">{{item.quote}}</p>
            <p v-if="item.suggestion" class="suggest"><ArrowRight/>{{item.suggestion}}</p>
            <button v-if="!item.done&&item.previous" class="previous" :disabled="busy" @click="replaceSuggestion(i,item.previous)"><Undo2/>切换到上一条说法</button>
            <p class="reason">{{item.reason}}</p>
            <p v-if="plan.reasons.has(i)" class="review">{{plan.reasons.get(i)}}</p>
            <p v-if="retryError?.index===i" role="alert" class="warning">{{retryError.message}}</p>
            <div v-if="changing===i" class="actions changing">
              <small>{{stageLabel}} · {{time(elapsed)}}</small>
              <button class="stop" @click="stop"><Square/>停止</button>
            </div>
            <div v-else-if="result&&!item.done" class="actions">
              <button :disabled="busy" @click="ignore(i)">忽略</button>
              <button v-if="comparing&&item.originalQuote" class="rephrase" :disabled="busy||!current" :title="'通过 '+(current?.name||'通用渠道')+' 单独请求一次，预览后再采用'" @click="check(i)"><RefreshCw/>换个说法</button>
              <button v-if="canApply(draft,item)" :disabled="busy" class="secondary" @click="accept(i)"><Check/>采用建议</button>
            </div>
          </article>
        </div>
      </section>
    </div>
  </WorkspacePage>
</template>

<style scoped>
.proof :deep(.page-body){display:flex;flex-direction:column;padding-top:18px}
.toolbar,.modes,.selector,header,.actions{display:flex;align-items:center;gap:10px}
.toolbar{flex-wrap:wrap}.modes{padding:4px;background:#e7eeef;border-radius:11px;gap:3px}
.modes button{padding-inline:16px}.modes [aria-pressed=true]{color:#007767;background:white;box-shadow:0 1px 4px #1d453c1c;font-weight:600}
.selector,.toolbar>.secondary{margin-left:auto}
.selector{font-size:13px;color:var(--text);min-width:0;white-space:nowrap}
select{min-width:0;max-width:min(330px,50vw);border:1px solid var(--line);padding:9px;background:white;border-radius:9px}
.scope,.scope-title,.stage,.runtime,.task-bar,.guide-item{display:flex;align-items:center;gap:7px}
.scope{flex-wrap:wrap;margin:13px 0 17px;font-size:13px}
.scope-title{color:#405760;font-weight:600;margin-right:3px}
.scope-tag{font-size:12px;color:#28665d;border:1px solid #d9ebe6;background:#f6fcf9;padding:2px 9px;border-radius:6px}
.tip{margin-left:auto;color:#60737d;font-size:12px;overflow-wrap:anywhere}
.task-bar{flex:none;position:relative;flex-wrap:wrap;gap:8px 18px;margin:0 0 14px;padding:12px 15px;border:1px solid #cde6df;background:#f0faf7;border-radius:10px;font-size:13px;color:#425e64;font-variant-numeric:tabular-nums;overflow:hidden}
.stage{color:#007662;font-weight:650}
.task-bar svg,.scope-title svg{width:16px;height:16px}
.task-bar.failed{background:#fff7f5;border-color:#eacac6}
.failed .stage{color:#a63835}
.sender{margin-left:auto;color:#557174;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.slow{color:#945516}
@media(prefers-reduced-motion:no-preference){
 .running::after{content:"";position:absolute;left:0;bottom:0;height:2px;width:34%;background:linear-gradient(90deg,transparent,#0da48a,transparent);animation:activity 2s linear infinite}
 @keyframes activity{from{transform:translateX(-100%)}to{transform:translateX(300%)}}
}
.guide{padding:20px;overflow:auto;font-size:13px}
.guide>b{display:block;margin:0 0 12px;font-size:14px}
.guide-item{align-items:baseline;padding:11px 0;border-bottom:1px solid #edf2f1;color:#5e707b;line-height:1.65}
.guide-item strong{font-weight:600;flex:none;color:#2c444f;min-width:4em}
.guide-item svg{width:14px;height:14px;color:var(--accent);align-self:flex-start;margin-top:3px}
.guide p{margin-top:18px;color:#627682;font-size:13px;line-height:1.75}
.editor-body{position:relative;flex:1;min-height:0;--gutter:44px}
.numbered .editor-body textarea{padding-left:calc(var(--gutter) + 13px)}
@media(max-width:1100px){.editor-body{--gutter:36px}.guide{padding:14px}.tip,.sender{margin-left:0}}
@media(max-width:760px){.scope{gap:5px;margin:10px 0}.scope-title{width:100%}.scope-tag{padding:2px 7px}.tip{width:100%}.task-bar{gap:7px 10px;padding:10px}.sender{width:100%}.guide-item{padding:8px 0}.guide p{margin-top:10px}}
.layout{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(300px,1fr);gap:16px;flex:1;min-height:380px}
.compare{grid-template-columns:repeat(2,minmax(0,1fr)) minmax(290px,.85fr)}
.paper{background:#fff;border:1px solid #dce5e6;border-radius:15px;overflow:hidden;display:flex;flex-direction:column;min-width:0;min-height:0}
header{padding:9px 12px;border-bottom:1px solid #edf1f2;min-height:54px;flex-wrap:wrap;gap:4px 7px}
h2{font-size:15px;white-space:nowrap}.push{margin-left:auto}header button,.cards button{min-height:30px;padding:4px 7px;font-size:12px;gap:4px}
header svg,.cards button svg{width:14px;height:14px}
.proof .clear,.proof .undo,.proof .bring{font-size:13px}
.undo,.rephrase,.previous{color:var(--accent)}
.findings header{flex:none;gap:6px}
.apply-all{color:white;background:var(--accent);font-weight:600}
.apply-all:enabled:hover{color:white;background:#006f60}
.review{font-size:12px;background:#fff7e8;color:#86580a;padding:4px 8px;border-radius:6px;margin-top:8px}
.cards .previous{margin-top:5px;padding:0 3px;min-height:24px}
.actions{gap:4px;flex-wrap:wrap;justify-content:flex-end;margin-top:8px}
.actions.changing{justify-content:space-between}
.actions.changing small{font-size:12px;color:var(--accent)}
@media(max-width:590px){
 .proof .bring span,.proof .undo span{display:none}
 .proof .clear,.proof .undo,.proof .bring{padding:5px;gap:4px;font-size:12px}
 .proof :deep(.nav h1){white-space:nowrap}
 .proof :deep(.nav .back){padding:5px}
 .proof :deep(.nav .back svg){display:none}
}
textarea{display:block;width:100%;height:100%;resize:none;padding:18px;border:0;outline:none;font-size:var(--proof-font);line-height:2;letter-spacing:.24px;background:white;color:#293a44;scrollbar-width:thin}
.paper:focus-within{border-color:#7ccdbf}.blank{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;text-align:center;margin:auto;padding:32px;color:#55727b}
.blank svg{width:34px;height:34px;color:var(--accent)}.blank p{font-size:13px;max-width:240px;color:#748690}
.cards{overflow:auto;padding:14px;overflow-wrap:anywhere}.badge{font-size:12px;color:#007967;background:var(--faint);border-radius:7px;padding:2px 8px}
article{margin-top:12px;border:1px solid var(--line);border-radius:10px;padding:12px;line-height:1.65}
article.chosen{border-color:#7ac4b4}article.done{background:#f7f9f9}
.inline button{margin-left:auto;color:var(--accent)}.quote,.suggest,.reason,.evidence,.warning{margin-top:9px;white-space:pre-wrap}
.quote{color:#b5483d}.suggest{display:flex;gap:6px;color:#057861;align-items:flex-start}.suggest svg{margin-top:3px}
.reason,.evidence{font-size:13px;color:#63757f}.evidence{padding:7px 9px;background:#f3f7f8;border-radius:6px}.evidence button{display:inline-flex;color:var(--accent)}
.warning{color:#955a09}
@media(max-width:1000px){.compare{grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:360px 340px}.compare .findings{grid-column:1/-1}.layout{flex:none;min-height:60vh}.selector{margin-left:0}}
@media(max-width:760px){.layout,.compare{grid-template-columns:minmax(0,1fr);grid-template-rows:none;grid-auto-rows:320px;gap:10px}.toolbar{gap:8px}.modes button{padding-inline:9px}.selector{width:100%}.selector select{max-width:none;flex:1}.proof :deep(.nav .secondary){font-size:12px;padding:5px}.toolbar .primary{padding:8px 12px}}
</style>
