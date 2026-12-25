<script setup>
import Sidebar from './Sidebar.vue';
import OutputSpeed from './OutputSpeed.vue';
import {useRouter} from 'vue-router';
import RewriteSettings from './views/RewriteSettings.vue';
import {formatModes} from '../../shared/format-options.js';
import {writingTypes} from '../../shared/writing-options.js';
import {ChevronDown,ChevronLeft,ChevronRight,PanelRightOpen,Check,Files as Documents} from 'lucide-vue-next';
import { useParagraphTools } from './useParagraphTools.js';
import { useFollowing } from './useFollowing.js';
import { LocateFixed, Pause, FilePenLine, Link2, Unlink2 } from 'lucide-vue-next';
import { reactive, ref, toRefs, computed, nextTick, watch, onMounted, onUnmounted } from 'vue';
import { BookOpen, FileText, ScanLine, Plus,
  Upload, Trash2, Sparkles, Copy, Save, ClipboardPaste, AlignLeft,
  ArrowRight, CheckCircle2, CircleAlert, ArrowLeftToLine, Square, LoaderCircle,
  FileCode2, FolderOpen, ScanText, Download, GitCompare, ChartNoAxesCombined, X, Feather, ShieldCheck } from 'lucide-vue-next';
import { Eye, EyeOff, FileChartColumn } from 'lucide-vue-next';
import { useWorkspace } from './useWorkspace.js';
import { notify, notice, count, copyText, genreName, scoreText } from './ui.js';
import { minorEditPercent, supportsOutline, batchLimit } from '../../shared/rewrite.js';
import { resolveWritingType } from '../../server/core/genre.js';
import HumanizePanel from './views/HumanizePanel.vue';
import DocDetailView from './views/DocDetailView.vue';
import ScanPanel from './views/ScanPanel.vue';
import RevisionView from './views/RevisionView.vue';
import { api } from './api.js';
import ReportBar from './views/ReportBar.vue';
import ParagraphReview from './views/ParagraphReview.vue';
import ParagraphCursor from './views/ParagraphCursor.vue';
import LineNumbers from './views/LineNumbers.vue';
import SourceOverview from './views/SourceOverview.vue';
import { reportRanges } from '../../shared/detection-report.js';

const w = reactive(useWorkspace());
const types = [
  ['auto', '自动识别', ScanLine, '根据格式与对话自动判断'],
  ['article', '普通文章', FileText, '适用于文章、短段落和随笔'],
  ['novel', '小说', BookOpen, '保留人物、剧情和对话风格'],
  ['tutorial', 'Markdown 教程', FileCode2, '保护大纲、图片、链接和代码'],
];
const input = ref(), fileInput = ref(), resultArea = ref();
const dragging = ref(false), scanTarget = ref(null);
const isEmpty = computed(() => !w.draft.trim());
const {minimap,lineNumbers,fontSize,showDeletions}=toRefs(w.preferences);
const clean = ref(false);
const choices=ref(null),typeBar=ref(),settingEdge=ref();
const settingsOpen=computed(()=>w.modal==='settings');
const settingsPanel=ref(),settingsDraft=ref(null);
watch(()=>w.rules,()=>{settingsDraft.value=null;});
const router=useRouter();
const currentPage=ref();
const proofSource=ref(0);
function openProof(){proofSource.value++;router.push('/proofread');}
const pageLocked=computed(()=>!!currentPage.value?.busy);
const removeGuard=router.beforeEach(()=>{
  if(w.running||w.pending||pageLocked.value){
    notify('当前任务正在进行，请完成或停止后再切换页面');
    return false;
  }
  if(settingsOpen.value)collapseSettings();
  else if(w.modal)w.modal='';
});
onUnmounted(removeGuard);
function backToEditor(){
  router.push('/');
}
function handlePageKey(event){
  if(w.page && event.key==='Escape' && !event.defaultPrevented && !event.isComposing && !pageLocked.value){
    if(currentPage.value?.back)currentPage.value.back();
    else backToEditor();
  }
}
onMounted(()=>window.addEventListener('keydown',handlePageKey));
onUnmounted(()=>window.removeEventListener('keydown',handlePageKey));
watch(()=>w.page,()=>{
  if(choices.value)choices.value.open=false;
  window.scrollTo(0,0);
});
const panelTop=ref(0);
function sizeDrawer(){
  if(!typeBar.value || !settingsOpen.value)return;
  const rect=typeBar.value.getBoundingClientRect();
  panelTop.value=rect.right+504>window.innerWidth ? Math.max(0,rect.bottom+8) : 0;
}
function openSettings(){
  if(w.busy)return;
  if(settingsOpen.value){ collapseSettings(); return; }
  if(typeBar.value?.getBoundingClientRect().top<0)typeBar.value.scrollIntoView({block:'start'});
  w.modal='settings';
  sizeDrawer();
}
function collapseSettings(){
  const draft=settingsPanel.value?.pendingChanges();
  closeSettings(draft);
  if(draft)notify('已暂存设置，点击「保存设置」后生效');
}
function closeSettings(draft=null){
  settingsDraft.value=draft;
  w.modal='';
  nextTick(()=>settingEdge.value?.focus({preventScroll:true}));
}
onMounted(()=>{window.addEventListener('resize',sizeDrawer); window.addEventListener('scroll',sizeDrawer,{passive:true});});
onUnmounted(()=>{window.removeEventListener('resize',sizeDrawer); window.removeEventListener('scroll',sizeDrawer);});
const formatLabel=computed(()=>formatModes.find(m=>m.id===w.format)?.label);
function changeFormat(mode){
  choices.value.open=false;
  w.format=mode;
  if(mode==='text')w.genre='article';
  if(mode==='markdown')w.genre='tutorial';
  if(mode==='html')w.genre='html';
  if(mode==='auto')w.genre='auto';
  w.strip=false;
}
function configureRules(){
  choices.value.open=false;
  choices.value.querySelector('summary')?.focus({preventScroll:true});
  openSettings();
}
function outside(e){if(choices.value?.open&&!choices.value.contains(e.target))choices.value.open=false;}
onMounted(()=>document.addEventListener('pointerdown',outside));
onUnmounted(()=>document.removeEventListener('pointerdown',outside));
watch(()=>w.markChanges,()=>{clean.value=!!(w.output || w.running) && !w.markChanges;});
const counts = ref({ inserted: 0, deleted: 0 });
const revisionSource = computed(() => (w.output || w.result) && w.source ? w.source.text : w.draft);
const retained = computed(() => w.result?.humanize?.retained || []);
const editNotice = computed(() => {
  const h = w.result?.humanize;
  const stats = h?.editReview;
  if (w.dirty || !stats || stats.unaligned || !(h.intensity >= 4) || h.mode !== 'markdown' || !stats.units) return '';
  const minor = h.focus?.minor?.length || 0;
  if (!minor && (h.decisions?.length || (stats.unchanged * 2 < stats.units && stats.ratio >= minorEditPercent))) return '';
  const detail = minor
    ? h.focus.total + ' 个重点段中 ' + minor + (h.focus.criteria ? ' 段仍接近原文' : ' 段改动不足 ' + minorEditPercent + '%')
    : stats.units + ' 段中 ' + stats.unchanged + ' 段文字未改';
  return '正文改动 ' + stats.ratio + '% · ' + detail;
});
const reviewing = ref(null);
function startParagraph(id,last=id){
  if(w.busy || w.dirty || !id)return;
  hideTools();
  w.modal='';
  reviewing.value=null;
  if(clean.value && resultArea.value){
    const el=resultArea.value;
    el.setSelectionRange(el.selectionStart,el.selectionStart);
  }else if(revisions.value?.element?.contains(window.getSelection()?.anchorNode)){
    window.getSelection().removeAllRanges();
  }
  const scope=id===last&&fallbackDetails.value.some(item=>item.paragraph===id)?'pending':'body';
  w.rewriteParagraph(id,scope,last);
}
function editUnit(){
  if(!activeSpan.value)return;
  const id=activeParagraph.value;
  const prior=fallbackDetails.value.find(d=>d.paragraph===id);
  hideTools();
  reviewing.value={...prior,scope:prior?'pending':'body',paragraph:id,candidates:prior?.candidates||[],editing:true};
  w.modal='paragraph';
}
async function restoreUnit(){
  if(!canRestore.value)return;
  const id=activeParagraph.value,last=lastParagraph.value;
  hideTools();
  try{
    const data=await w.decideParagraph({paragraph:id,lastParagraph:last,scope:'body',action:'keep'});
    if(data)notify('已还原'+(last===id?'第 '+id+' 段':(last-id+1)+' 个片段')+'，原版本已保留');
  }catch(e){notify(e.message,true);}
}
function clearResult(){w.clearOutput();clean.value=false;}
watch(fontSize,()=>nextTick(()=>{syncSourceMarker();track();}));
const fallbackDetails = computed(() => w.result?.humanize?.fallbackDetails || []);
const assistance = computed(() => w.running ? w.info?.assistance : w.result?.humanize?.segmented?.assistance);
const clarificationRetry = computed(()=>assistance.value?.review?.retry);
const repairs = computed(()=>assistance.value?.review?.repair);
const repairedParagraphs=computed(()=>w.result?.humanize?.unitRanges?.flatMap((unit,i)=>unit.repaired?[i+1]:[])||[]);
const reviewIncomplete=computed(()=>{
  const review=assistance.value?.review;
  return review?.error || review?.unverified || review?.retry?.error || review?.retry?.unverified || review?.retry?.failed || review?.repair?.errors?.length;
});
const resultSummary=computed(()=>{
  const result=w.result,source=w.source?.text;
  if(!result || !source)return '改写记录';
  if(result.text===source)return '本版与原文相同';
  const h=result.humanize,units=h?.unitRanges;
  if(!units?.length || h.mdMode==='strip')return '改写已完成';
  const changed=units.filter(u=>source.slice(...u.source)!==result.text.slice(...u.output)).length;
  return '已改写 '+changed+' 段'+(changed<units.length?' · 保留 '+(units.length-changed)+' 段原文':'');
});
watch(() => [w.running, w.source?.id, w.result?.id], ([running, id, result], prev) => {
  if(running && !prev?.[0] || !running && !prev?.[0] && (id!==prev?.[1] || result && !prev?.[2])) {
    clean.value=!!(running || result) && !w.markChanges;
  }
  if(!running && !w.output)clean.value=false;
});
const detected = computed(() => resolveWritingType(w.draft,w.genre,w.format));
const profile=computed(()=>writingTypes[detected.value]||writingTypes.article);
const typeSelection=computed(()=> w.genre==='html'?'auto':w.genre);
const outlining = computed(() => !w.segmented && w.outlineFirst && supportsOutline(detected.value,w.intensity,'base',w.strip));
const elapsedSeconds = ref(0);
let elapsedTimer;
watch(() => w.running, running => {
  clearInterval(elapsedTimer);
  if (running) {
    elapsedSeconds.value = 0;
    const started = Date.now();
    elapsedTimer = setInterval(()=>{elapsedSeconds.value = Math.floor((Date.now()-started)/1000);},1000);
  }
});
onUnmounted(()=>clearInterval(elapsedTimer));
const progressText = computed(() => {
  const p = w.progress;
  const time = ' · ' + elapsedSeconds.value + ' 秒';
  if (!p) return '改写中' + time;
  if (p.stage==='segment-plan') return (w.segmentChecks.free?'AI 正在分段':w.segmentChecks.clarify?'AI 正在分段并识别歧义':'AI 正在分段并标记关键表述') + time;
  if (p.stage==='clarify-retry') return '消歧补改 '+p.done+'/'+p.count+' 段'+time;
  if (p.stage==='segment-repair') return '通用模型正在兜底改写 '+(p.count-p.done)+' 段'+time;
  if (p.stage==='clarify-review') return 'AI 正在复核 '+p.count+' 段补改稿'+time;
  if (p.stage==='segment-review') return 'AI 正在核对 '+p.count+' 段改写的原意' + time;
  if (p.processed === p.total) return '正在保存' + time;
  if (w.segmented) return (p.retry ? '复核' : '改写') + '第 ' + p.batch + '/' + p.total + ' 段' + time;
  const phase = p.retry ? '补改 ' + p.retry + ' 段' : ({plan:'提炼事实',write:'成文',direct:'改写'}[p.stage] || '改写');
  const prefix = p.batches > 1 ? '第 ' + p.batch + '/' + p.batches + ' 批 · ' : '';
  return prefix + phase + time;
});
const isMarkdown = computed(() => detected.value === 'tutorial' && !w.strip);
const hint = computed(() => ({
  auto: '在这里输入或粘贴原文…',
  article: '输入文章或需要润色的段落…',
  novel: '粘贴小说正文，保留原有的对话和分段…',
  html: '粘贴 HTML 源码，保留标签和属性…',
  tutorial: '粘贴 Markdown 源文，或拖入 .md 文件…',
})[w.genre]);
const creationLabel=computed(()=>{
  const slots=w.running&&w.info?.concurrency||w.creationSlots;
  if(w.preferences.creationMode==='sequential')return '顺序改写 · 1 路';
  return (w.preferences.creationMode==='auto'?'自动并发':'自定义并发')+' · 最多 '+slots+' 路';
});
const status = computed(() => {
  if (w.running) {
    if (w.segmented) return creationLabel.value;
    const n = batchLimit(w.channel?.model,w.concurrency);
    return w.progress?.batches > 1 ? '已完成 ' + w.progress.processed + '/' + w.progress.total + ' 段 · 最多 ' + n + ' 批并行' : '正在改写';
  }
  if (!w.cached) return '草稿未缓存，请保存到历史';
  if (w.dirty) return '草稿保存在本机';
  if (w.doc) return w.title;
  return '';
});
function clear() {
  if (w.reset()) nextTick(() => input.value?.focus());
}
function pasteIntoWorkspace(e) {
  if (w.page || w.modal || w.busy || w.draft || e.target.closest?.('textarea, input, [contenteditable]')) return;
  const text = e.clipboardData?.getData('text/plain');
  if (!text?.trim()) return;
  e.preventDefault();
  w.draft = text.replace(/\r\n?/g, '\n');
  nextTick(() => input.value.focus());
}
onMounted(() => document.addEventListener('paste', pasteIntoWorkspace));
onUnmounted(() => document.removeEventListener('paste', pasteIntoWorkspace));
function chooseFile(report) {
  fileInput.value.accept = report ? '.pdf,application/pdf' : '.md,.markdown,.txt,.html,.htm';
  fileInput.value.click();
}
async function loadFiles(files) {
  dragging.value = false;
  if (w.busy || !files.length) return;
  const pdf = files.find(f => /\.pdf$/i.test(f.name));
  const article = files.find(f => /\.(md|markdown|txt|html?)$/i.test(f.name));
  if (files.length !== Number(!!pdf) + Number(!!article)) {
    notify('一次可导入一份 .md、.html 或 .txt 原文和一份 PDF 报告', true);
    return;
  }
  if (article && !await loadFile(article)) return;
  if (pdf) {
    cancelSelection();
    await w.importReport(pdf);
  }
}
async function loadFile(file) {
  dragging.value = false;
  if (!file || w.busy) return;
  if (!/\.(md|txt|markdown|html?)$/i.test(file.name)) return notify('请选择 .md、.html 或 .txt 文件', true);
  const text = (await file.text()).replace(/\r\n?/g, '\n');
  if (!text.trim()) return notify('文件内容为空', true);
  if (w.reset(text, file.name.replace(/\.[^.]+$/, ''))) {
    w.genre = /\.html?$/i.test(file.name) ? 'html' : /\.m(arkdown|d)$/i.test(file.name) ? 'tutorial' : 'auto';
    w.format=w.genre==='html'?'html':w.genre==='tutorial'?'markdown':'auto';
    w.strip = false;
    input.value.focus();
    return true;
  }
}
async function paste() {
  try {
    const text = await navigator.clipboard.readText();
    if (!text.trim()) return notify('剪贴板中没有文字');
    if (!w.busy && !w.draft) w.draft = text.replace(/\r\n?/g, '\n');
  } catch { notify('请在原文区按 Ctrl + V 粘贴'); }
  input.value.focus();
}
function download() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([w.output], { type: 'text/plain;charset=utf-8' }));
  const md = w.result?.humanize?.genre === 'tutorial' && w.result?.humanize?.mdMode !== 'strip';
  a.download = (w.title || '文档').slice(0, 90) + '-改写.' + (w.result?.humanize?.genre==='html'?'html':md ? 'md' : 'txt');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function showScan(right) {
  w.pending = true;
  try {
    const v = right ? w.result : await w.ensureSource();
    if (!v) return;
    if (v.scan?.schema !== 4) v.scan = (await api.scan(w.doc.id, v.id)).scan;
    scanTarget.value = { v, right };
    w.modal = 'scan';
  } finally { w.pending = false; }
}
function scrollEditor(el,text,range,select = true) {
  const start = text.slice(0,range[0]).replace(/\r\n?/g,'\n').length;
  const end = start + text.slice(...range).replace(/\r\n?/g,'\n').length;
  if (select) {
    el.focus({preventScroll:true});
    el.setSelectionRange(start,end);
  }
  const mirror = el.cloneNode();
  mirror.style.cssText = 'position:fixed;top:-99999px;left:0;visibility:hidden;width:' + el.clientWidth + 'px;height:0;min-height:0';
  mirror.value = el.value.slice(0,start);
  el.parentNode.appendChild(mirror);
  el.scrollTop = mirror.scrollHeight - 85;
  mirror.remove();
}
async function locate(range) {
  w.modal = '';
  if (scanTarget.value.right) clean.value = true;
  await nextTick();
  scrollEditor(scanTarget.value.right ? resultArea.value : input.value,scanTarget.value.v.text,range);
}
function spanOf(item) {
  return w.result?.humanize?.unitRanges?.[item.paragraph-1];
}
async function jumpToIssue(item) {
  const span = spanOf(item);
  if (!span) return;
  clean.value = true;
  cancelSelection();
  await nextTick();
  if (!w.dirty) {
    scrollEditor(input.value,w.source.text,span.source,false);
    syncSourceMarker();
  }
  scrollEditor(resultArea.value,w.result.text,span.output);
  if (window.innerWidth <= 760) resultArea.value.scrollIntoView({block:'center'});
}
async function reviewIssue(item) {
  await jumpToIssue(item);
  reviewing.value = item;
  w.modal = 'paragraph';
}
async function reviewed(data) {
  w.modal = '';
  reviewing.value = null;
  await nextTick();
  if(clean.value)scrollEditor(resultArea.value,w.result.text,data.range);
  notify(data.changed ? '已另存为 ' + w.number(w.result) + '，原版本已保留' : '已确认保留原文');
}
const selection = ref(null);
const scoped = computed(() => w.reportOnly && !!w.report);
const noTargets = computed(() => scoped.value && !reportRanges(w.report.segments, selection.value).length);
const overview=ref();
const sourceMirror = ref(null), sourceMarker = ref(null), revisions = ref(null);
const {tools,activeParagraph,lastParagraph,unitCount,placement,activeSpan,canRestore,canEdit,hideTools,pickParagraph,touchPick,positionTools} =
  useParagraphTools(w,{clean,revisions,resultArea,showDeletions,fontSize});
function scrollResult(event){
  onScroll(event,1);
  positionTools();
}
const {linked,toggleLink,following, follow, pause, sourceOffset, scrollKeys, track, percent,onScroll,onPointer,rendered} =
  useFollowing(w,{input,resultArea,clean,revisions,sourceMirror,sourceMarker,revisionSource,selection,syncSourceMarker,showDeletions,fontSize});
// 空闲时控制下一次任务的偏好，运行时只暂停或恢复本次跟随。
const tracking=computed(()=>!!(w.running || w.paragraphRun));
const followOn=computed(()=>tracking.value ? following.value : w.preferences.autoFollow);
function toggleFollow(){
  if(!tracking.value)w.preferences.autoFollow=!w.preferences.autoFollow;
  else if(following.value)pause();
  else follow();
}
function syncSourceMarker() {
  const layer=sourceMirror.value,el=input.value;
  if(!layer || !el)return;
  layer.style.width=el.clientWidth+'px';
  layer.scrollTop=el.scrollTop;
  layer.scrollLeft=el.scrollLeft;
}
let resize;
onMounted(() => {
  resize = new ResizeObserver(()=>{syncSourceMarker();track();});
  if(input.value) resize.observe(input.value);
});
onUnmounted(() => resize?.disconnect());
function jumpToFragment(i) {
  cancelSelection();
  overview.value?.jump(i);
}
function syncSelection() {
  const el = input.value;
  if (!el || w.busy) return;
  const start = el.selectionStart, end = el.selectionEnd;
  selection.value = end > start && el.value.slice(start, end).trim() ? { start, end } : null;
}
function cancelSelection() {
  if (input.value) input.value.setSelectionRange(input.value.selectionEnd, input.value.selectionEnd);
  selection.value = null;
}
function clearEditorSelection() {
  // 按钮随选区消失时，部分 Chromium 版本会恢复失焦前的选择。先把焦点还给原文。
  const el=input.value;
  const top=el.scrollTop;
  el.focus({preventScroll:true});
  cancelSelection();
  el.scrollTop=top;
}
watch(() => w.draft, () => { selection.value = null; });
watch(() => w.running, (running, previous) => {
  if (previous && !running && selection.value) {
    const top=input.value.scrollTop;
    cancelSelection();
    input.value.scrollTop=top;
  }
});
function start() {
  if (w.busy) return;
  if (isEmpty.value) { input.value.focus(); notify('请先输入原文'); return; }
  syncSelection();
  if (noTargets.value) { notify('当前范围没有黄红片段，无需改写。'); return; }
  if (selection.value && w.strip) {
    notify('仅改选区需要保留原格式。请到改写设置切换格式，或取消选区后改写全文。', true);
    return;
  }
  w.run(selection.value);
  if (window.innerWidth <= 760 && w.channel) nextTick(() => document.querySelector('.target')?.scrollIntoView({ behavior: 'smooth' }));
}
function choose(value) {
  w.format='auto';
  w.genre = value;
  if (value === 'tutorial') w.format='markdown';
  if (value === 'tutorial' || detected.value==='html') w.strip=false;
}
</script>

<template>
  <div class="desk" :class="{'settings-open':settingsOpen}">
    <Sidebar :inert="settingsOpen || pageLocked" :workspace="w" @home="nextTick(()=>input?.focus({preventScroll:true}))"/>
    <div class="canvas">
      <header v-if="!w.page" class="top" :inert="settingsOpen">
        <div class="wrap nav">
          <div class="brand">文章创作</div>
          <span class="grow"></span>
          <div class="nav-actions">
            <button v-if="!isEmpty" class="link-scroll" :aria-pressed="linked" @click="toggleLink" :title="linked?'关闭双栏联动':'开启双栏联动'"><Link2 v-if="linked"/><Unlink2 v-else/>{{linked?'双栏联动':'独立滚动'}}</button>
            <span v-if="!isEmpty" class="divider"></span>
            <button class="create-new" :disabled="w.busy" aria-label="新建文档" @click="clear"><Plus/><span>新建文档</span></button>
          </div>
        </div>
      </header>
  <main v-show="!w.page" class="wrap workspace">
    <div class="controls">
      <div ref="typeBar" class="types" role="group" aria-label="文章类型">
        <button v-for="[id,name,icon,description] in types" :key="id" :aria-pressed="typeSelection===id"
          :title="description" :disabled="w.busy" @click="choose(id)">
          <component :is="icon" />{{ name }}
        </button>
      </div>
      <button ref="settingEdge" class="settings-edge" type="button"
        :aria-label="settingsOpen ? '收起设置' : '改写设置'"
        :title="settingsOpen ? '收起并暂存修改' : '展开'+profile.name+'设置'+(settingsDraft?'（有未保存的设置）':'')"
        aria-haspopup="dialog" :aria-expanded="settingsOpen"
        :aria-controls="settingsOpen?'rewrite-settings':undefined" :disabled="w.busy" @click="openSettings">
        <i v-if="settingsDraft && !settingsOpen" class="draft-dot" aria-hidden="true"></i>
        <ChevronRight v-if="settingsOpen"/><ChevronLeft v-else/><span>{{ settingsOpen ? '收起' : '规则' }}</span>
      </button>
      <HumanizePanel :workspace="w" :inert="settingsOpen" />
    </div>

    <div class="panes" :class="{numbered:lineNumbers && (!isEmpty||w.output)}" :inert="settingsOpen" :style="{'--editor-font':fontSize+'px'}">
      <section class="pane source" :class="{ dragging }"
        @dragover.prevent="dragging = true" @dragleave.self="dragging = false" @drop.prevent="loadFiles(Array.from($event.dataTransfer.files))">
        <header class="pane-heading">
          <h1><AlignLeft />原文</h1>
          <small v-if="w.genre==='html'" class="version">HTML</small>
          <small v-if="w.source && !w.dirty" class="version">{{ w.number(w.source) }}</small>
          <span class="grow"></span>
          <button :disabled="w.busy" @click="chooseFile(false)"><Upload />导入文件</button>
          <button class="report-upload" :disabled="w.busy" @click="chooseFile(true)" title="可选。先导入原文，再选择对应的文字版 PDF 报告。报告在本地解析。">
            <FileChartColumn />{{ w.readingReport ? '正在解析…' : w.report ? '更换报告' : 'PDF 报告' }}
          </button>
          <input hidden type="file" accept=".md,.markdown,.txt,.html,.htm,.pdf" ref="fileInput" @change="loadFiles(Array.from($event.target.files)); $event.target.value = ''">
          <button v-if="!isEmpty" class="icon" :disabled="w.busy || !w.dirty" title="保存到历史" aria-label="保存到历史" @click="w.save"><Save /></button>
          <button class="icon" title="清空" aria-label="清空" :disabled="w.busy || (!w.draft && !w.output)" @click="clear"><Trash2 /></button>
        </header>
        <ReportBar v-if="w.report" :workspace="w" @jump="jumpToFragment" />
        <div v-else-if="w.source?.report && w.dirty" class="message">原文已编辑，旧报告已停用。重新导入对应 PDF 可按片段改写。</div>
        <div class="source-content">
        <div class="editor">
          <div v-if="w.running" ref="sourceMirror" class="report-layer source-track" aria-hidden="true"><span>{{ w.draft.slice(0,sourceOffset) }}</span><span ref="sourceMarker" class="source-marker"></span>{{ w.draft.slice(sourceOffset) }}&#8203;</div>
          <textarea ref="input" @wheel.passive="pause" @touchmove.passive="pause" @pointerdown="onPointer" @keydown="scrollKeys" @scroll="onScroll($event,0)" @select="syncSelection" @mouseup="syncSelection" @keyup="syncSelection" @keydown.esc="cancelSelection" aria-label="原文" v-model="w.draft" :placeholder="hint" spellcheck="false" :readonly="w.busy"
            @keydown.ctrl.enter.prevent="start" @keydown.meta.enter.prevent="start"></textarea>
          <LineNumbers v-if="lineNumbers && !isEmpty" :editor="input" :content="w.draft" :font-size="fontSize" />
          <div v-if="!w.draft" class="empty paste">
            <button class="secondary" :disabled="w.busy" @click="paste"><ClipboardPaste />粘贴文本</button>
            <p>拖入 .txt 或 .md 原文，可附带检测报告 PDF</p>
          </div>
        </div>
        <SourceOverview ref="overview" :editor="input" :text="w.draft" :report="w.report"
          :enabled="minimap" :colors="w.preferences.reportColors" :font-size="fontSize" @navigate="pause"/>
        </div>
        <div v-if="dragging" class="drop" @dragleave="dragging = false"><FolderOpen />松开以导入原文或 PDF 报告</div>
        <footer class="pane-foot">
          <span class="counter">{{ count(w.draft) }} 字</span>
          <button :disabled="w.busy || isEmpty" @click="showScan(false)"><ScanText />风格扫描</button>
          <button class="icon" v-if="w.source && !w.dirty && !w.result" aria-label="录入原文分数" title="录入原文分数" :disabled="w.busy" @click="w.modal = 'score'"><ChartNoAxesCombined /></button>
          <span class="grow"></span>
          <button v-if="w.running" class="secondary stop" @click="w.stop"><Square />停止生成</button>
          <div v-else class="run-group">
          <button class="primary run" :aria-label="!noTargets && !scoped && !selection && w.format!=='auto' && (!w.result || w.dirty) ? '开始改写 · '+formatLabel : undefined" :disabled="w.busy || noTargets" @click="start" title="Ctrl + Enter">
            <Sparkles />{{ noTargets ? '无需改写' : scoped ? (selection ? '改选区黄红' : '改写黄红区') : selection ? '仅改选区' : w.result && !w.dirty ? '重新改写' : w.format!=='auto' ? formatLabel : '开始改写' }}<kbd v-if="!noTargets">Ctrl ↵</kbd>
          </button>
          <details ref="choices" class="run-options" @keydown.esc="choices.open=false">
            <summary aria-label="选择改写模式" title="选择改写模式与保护规则"><ChevronDown/></summary>
            <div class="mode-menu">
              <button v-for="m in formatModes" :key="m.id" :disabled="w.busy" @click="changeFormat(m.id)" :aria-pressed="w.format===m.id"><Check v-if="m.id===w.format"/>{{m.label}}</button>
              <button :disabled="w.busy" aria-haspopup="dialog" title="在右侧调整当前类型的设置" @click="configureRules"><PanelRightOpen/>{{profile.name}}设置…</button>
              <button :disabled="w.busy" @click="choices.open=false; router.push('/batch')"><Documents/>文档改写</button>
            </div>
          </details>
          </div>
        </footer>
      </section>

      <span class="bridge"><ArrowRight /></span>

      <section class="pane target">
        <header class="pane-heading">
          <h1><Sparkles />改写结果</h1>
          <small class="version" v-if="w.result">{{ w.number(w.result) }}</small>
          <button class="follow-action" type="button" :aria-pressed="followOn" @click="toggleFollow"
            :title="tracking ? (followOn?'暂停自动滚动，生成仍会继续':'回到正在改写的位置') : (followOn?'下次生成时自动跟随，点击关闭':'下次生成时不自动滚动，点击开启')">
            <component :is="tracking && followOn ? Pause : LocateFixed"/>
            {{ tracking ? (followOn?'暂停跟随':'跟随改写') : '自动跟随' }}
          </button>
          <span class="grow"></span>
          <OutputSpeed v-if="tracking" :speed="w.speed"/>
          <template v-else>
            <button v-if="w.result && !w.dirty" class="proof-shortcut" :disabled="w.busy" @click="openProof" title="对照原文校对改写稿"><FilePenLine/>校对</button>
            <button v-if="w.result && !w.dirty" :disabled="w.busy" title="对比原文和当前改写版本" @click="w.modal = 'compare'"><GitCompare />对比</button>
            <button class="copy-shortcut" :disabled="!w.result || w.busy" title="复制净稿" @click="copyText(w.output)"><Copy />复制</button>
            <button v-if="w.result||w.output" :disabled="w.busy" class="icon danger" aria-label="清空结果" title="只清空右侧，历史版本保留" @click="clearResult"><Trash2/></button>
            <button class="icon" aria-label="下载结果" title="下载净稿" :disabled="!w.result || w.busy" @click="download"><Download /></button>
          </template>
        </header>
        <div class="revision-bar" v-if="!isEmpty || w.output">
          <div role="group" aria-label="显示方式" class="view-switch">
            <button :aria-pressed="!clean" @click="clean = false">修订</button>
            <button :aria-pressed="clean" :disabled="!w.output" @click="clean = true">净稿</button>
          </div>
          <template v-if="!clean">
            <span class="added-count">新增 {{ counts.inserted }}</span>
            <button type="button" class="removed-count deletion-toggle"
              :aria-pressed="showDeletions" :title="showDeletions ? '隐藏删除内容' : '显示删除内容'"
              @click="showDeletions = !showDeletions">
              <component :is="showDeletions ? Eye : EyeOff" aria-hidden="true" />删除 {{ counts.deleted }}
            </button>
          </template>
          <span class="grow"></span>
          <small class="queue-count" v-if="tracking&&w.speed?.waiting">排队 {{w.speed.waiting}}</small>
          <OutputSpeed v-if="!tracking&&!w.dirty&&!w.result?.humanize?.revisedFrom&&w.result?.humanize?.timing?.speed" average :speed="w.result.humanize.timing.speed"/>
          <div v-if="w.paragraphRun" class="unit-progress inline">
            <small class="processing" role="status"><LoaderCircle class="spinner"/>{{w.paragraphRun.saving?'保存中':w.paragraphRun.reviewing==='repair'?'通用模型正在兜底改写':w.paragraphRun.reviewing?'AI 正在核对原意':'正在重写'+w.paragraphRun.label}}</small>
            <button class="stop" :disabled="w.paragraphRun.saving" @click="w.stop"><Square/>停止重写</button>
          </div>
          <small v-else-if="w.running" class="processing"><LoaderCircle class="spinner" />{{ progressText }}</small>
          <small v-else-if="!w.result && w.output" class="partial">未完成</small>
          <small v-else-if="!w.result" class="waiting">原文预览</small>
          <small v-else-if="!w.dirty" class="saved"><CheckCircle2 />已保存</small>
        </div>
        <div v-if="w.running" class="rewrite-progress" role="progressbar" aria-label="改写进度" :aria-valuenow="percent" aria-valuemin="0" aria-valuemax="100"><div :style="{width:percent+'%'}"></div></div>
        <div v-if="w.result?.humanize?.segmented?.checks?.free" class="message">自由改写 · 未检查数值和语义，请对照原文确认事实。</div>
        <div v-else-if="w.result?.humanize?.segmented?.checks?.numbers===false" class="message">本版未检查技术数值和单位。</div>
        <details v-if="assistance && !w.dirty" class="advice" :key="w.result?.id">
          <summary>
            <template v-if="w.running">AI 辅助分段 · {{assistance.model}}</template>
            <template v-else>{{resultSummary}}</template>
            <template v-if="!w.running && repairedParagraphs.length"> · 其中 {{repairedParagraphs.length}} 段由通用模型兜底</template>
            <span v-if="reviewIncomplete"> · 部分核对未完成</span>
            <small>详情</small>
          </summary>
          <p v-if="repairs || repairedParagraphs.length">兜底稿已做本地检查，未另做语义核对。<template v-if="repairs">本次兜底请求 {{repairs.requests}} 次，参考 {{repairs.examples}} 段合格改写。</template><template v-if="repairedParagraphs.length">点段号可对照原文。</template></p>
          <div v-if="repairedParagraphs.length" class="repair-links">
            <button v-for="paragraph in repairedParagraphs" :key="paragraph" :disabled="w.busy" @click="jumpToIssue({paragraph})">第 {{paragraph}} 段</button>
          </div>
          <p v-for="(error,i) in repairs?.errors" :key="'repair-'+i">兜底请求失败 · {{error}}</p>
          <div v-if="fallbackDetails.length" class="retained-list">
            <b>以下片段已自动保留原文，无需确认。</b>
            <div v-for="item in fallbackDetails" :key="item.paragraph" class="issue">
              <p>第 {{ item.paragraph }} 段「{{ item.excerpt }}」· {{ item.reason }}</p>
              <div v-if="spanOf(item)" class="inline">
                <button :disabled="w.busy" @click="jumpToIssue(item)" :aria-label="'定位第 ' + item.paragraph + ' 段'">定位</button>
                <button class="resolve" :disabled="w.busy" @click="reviewIssue(item)" :aria-label="'处理第 ' + item.paragraph + ' 段'">查看候选</button>
              </div>
              <small v-else>旧版缺少准确位置</small>
            </div>
          </div>
          <p v-if="editNotice">{{editNotice}} <button @click="showScan(true)" :disabled="w.busy">查看改动</button></p>
          <p v-if="assistance.review?.error">{{assistance.review.error}}</p>
          <p v-if="assistance.review?.checked && !assistance.review.error">首轮送核 {{assistance.review.checked}} 段，{{assistance.review.changed}} 段含义变化。<span v-if="assistance.review.unverified">{{assistance.review.unverified}} 段未收到明确判断。</span></p>
          <p v-if="clarificationRetry">补改 {{clarificationRetry.attempted}} 段，采用 {{clarificationRetry.accepted}} 段。<span v-if="clarificationRetry.error">{{clarificationRetry.error}}</span><span v-if="clarificationRetry.unverified">{{clarificationRetry.unverified}} 段未收到复核判断。</span><span v-if="clarificationRetry.failed">{{clarificationRetry.failed}} 段生成失败。</span></p>
          <p v-if="assistance.clarifications?.length || clarificationRetry?.changes?.length">以下是分段时建议的释义及实际补改记录，核对依据始终是原文。</p>
          <div v-for="(change,i) in assistance.clarifications" :key="'first-'+i">建议第 {{change.paragraph}} 段 · {{change.from}} → <b>{{change.to}}</b></div>
          <div v-for="change in clarificationRetry?.changes" :key="'retry-'+change.paragraph">补改第 {{change.paragraph}} 段 · {{change.from}} → <b>{{change.to}}</b></div>
          <p v-if="assistance.skippedClarifications">另有 {{assistance.skippedClarifications}} 条释义未通过原文定位、格式或长度检查。</p>
          <p v-if="assistance.semantic">{{assistance.model}} · {{assistance.terms.length?'以下标记用于提示原意，允许换说法。':''}}{{w.result?.humanize?.revisedFrom?'这里显示首次改写的核对记录。':''}}</p>
          <p v-else-if="assistance.semantic===false">{{assistance.model}} · 只在改写前请求分段，未发送改写稿核对。</p>
          <p v-else>{{assistance.model}} · 该历史版本按原文逐字检查标记。重新改写可以按原意核对。</p>
          <p v-if="assistance.oversize">超过 80 个字符且没有安全切点的片段已原样保留。</p>
          <p v-if="assistance.ignored">未采用无法在原文定位或超出长度的标记。</p>
          <mark v-for="term in assistance.terms" :key="term">{{term}}</mark>
        </details>
        <div v-if="editNotice && !assistance" class="message edit-notice" role="status">
          <span>{{ editNotice }}</span>
          <button :disabled="w.busy" @click="showScan(true)">查看改动</button>
        </div>
        <div v-if="fallbackDetails.length && !assistance" class="message pending-issues">
          <details :open="fallbackDetails.length === 1">
            <summary>已保留 {{ fallbackDetails.length }} 段原文，查看原因</summary>
            <div v-for="item in fallbackDetails" :key="item.paragraph" class="issue">
              <p>第 {{ item.paragraph }} 段「{{ item.excerpt }}」· {{ item.reason }}</p>
              <div v-if="spanOf(item)" class="inline">
                <button :disabled="w.busy" @click="jumpToIssue(item)" :aria-label="'定位第 ' + item.paragraph + ' 段'">定位</button>
                <button class="resolve" :disabled="w.busy" @click="reviewIssue(item)" :aria-label="'处理第 ' + item.paragraph + ' 段'">处理</button>
              </div>
              <small v-else>旧版缺少准确位置</small>
            </div>
          </details>
        </div>
        <div v-else-if="!assistance && retained.length" class="message">第 {{ retained.join('、') }} 段的格式未通过校验，已保留原文。</div>
        <div v-if="w.dirty && w.result" class="message">原文已修改，右侧仍是上一次的结果。</div>
        <div v-if="w.error" role="alert" class="message error"><CircleAlert />{{ w.error }}<button v-if="w.inactive&&!w.remoteDesk" @click="router.push('/channels')">打开渠道管理</button><button class="icon" aria-label="关闭提示" @click="w.error = ''"><X /></button></div>
        <div class="editor result-editor" :aria-busy="!!w.paragraphRun">
          <RevisionView ref="revisions" :paragraph-running="!!w.paragraphRun" :following="following" @pause="pause" @scroll="scrollResult" @rendered="rendered" v-if="!clean && (!isEmpty || w.output)" :source="revisionSource" :output="w.displayOutput" @mouseup="pickParagraph" @keyup="pickParagraph" @touchend.passive="touchPick"
            :show-deletions="showDeletions"
            :running="w.running" :complete="!!w.result" :cursor="w.cursor" :tail-start="w.previewTail" @counts="counts = $event" />
          <textarea v-else-if="clean && (w.output || !isEmpty)" ref="resultArea" @scroll="scrollResult" readonly aria-label="改写结果" :value="w.displayOutput" @mouseup="pickParagraph" @keyup="pickParagraph" @touchend.passive="touchPick" @wheel.passive="pause" @touchmove.passive="pause" @pointerdown="onPointer" @keydown="scrollKeys"></textarea>
          <div v-else class="empty destination">
            <img src="/writing.svg" width="188" height="138" alt="">
            <strong>在这里实时查看修订</strong>
            <p>输入原文后，<ins class="added-count">新增的文字</ins> 和 <del class="removed-count">删去的文字</del> 会逐步标出</p>
          </div>
          <ParagraphCursor v-if="w.paragraphPreview" :editor="clean?resultArea:revisions?.element"
            :offset="w.paragraphPreview.offset" :content="w.displayOutput" :follow="following" :show-deletions="showDeletions"/>
          <LineNumbers v-if="lineNumbers && (!isEmpty||w.output)" :editor="clean?resultArea:revisions?.element"
            :content="clean?w.displayOutput:revisions?.state" :font-size="fontSize" :show-deletions="showDeletions" />
          <div v-if="canEdit && activeSpan" ref="tools" class="paragraph-tools inline" role="group"
            :aria-label="unitCount>1?'选中 '+unitCount+' 个片段':'第 '+activeParagraph+' 段操作'" :style="placement" @mousedown.prevent>
            <button class="rewrite-unit" :disabled="!w.channel" @click="startParagraph(activeParagraph,lastParagraph)" title="按选区涉及的完整片段重写，通过校验后另存一个版本"><Sparkles/>{{unitCount>1?'重写 '+unitCount+' 个片段':'重写本段'}}</button>
            <button :disabled="!canRestore" @click="restoreUnit" title="还原选中的完整片段，保留旧版本"><ArrowLeftToLine/>还原原文</button>
            <button v-if="unitCount===1" class="edit-unit" @click="editUnit" aria-label="编辑本段" title="编辑本段"><FilePenLine/></button>
          </div>
        </div>
        <footer class="pane-foot result-foot">
          <span class="counter">{{ count(w.output || (clean ? '' : w.draft)) }} 字</span>
          <button v-if="w.result" :disabled="w.busy" @click="showScan(true)"><ScanText />扫描报告</button>
          <button v-if="w.result" :disabled="w.busy" title="录入分数" @click="w.modal = 'score'"><ChartNoAxesCombined />{{ scoreText(w.result.score) }}</button>
          <div class="result-actions">
            <button class="secondary" :disabled="!w.result || w.busy" @click="w.useResult"><ArrowLeftToLine />用作原文</button>
            <button type="button" class="primary copy-result" :disabled="!w.result || w.busy"
              title="复制净稿，不含删除线和修订标记" @click="copyText(w.output)">
              <Copy />复制改写结果
            </button>
          </div>
        </footer>
      </section>
    </div>
    <div class="status-line" :inert="settingsOpen">
      <span v-if="w.paragraphRun"><ScanLine/>正在重写{{ w.paragraphRun.label }} · 有改动时自动另存版本</span>
      <span v-else-if="w.running"><ScanLine/>{{percent}}% · 已输出 {{count(w.output)}} 字{{elapsedSeconds ? ' · '+Math.round(w.output.replace(/\s/g,'').length / elapsedSeconds)+' 字/秒' : ''}}{{w.speed?' · 本篇执行 '+w.speed.active+' 路':''}}{{following?'':' · 跟随已暂停'}}</span>
      <span v-else-if="selection && !w.running"><ScanText />{{ scoped ? (noTargets ? '选区内没有黄红片段' : '只改选区内的黄红部分') : w.strip ? "请切换到保留原格式后再改选区" : "仅改选中的 " + (selection.end - selection.start) + " 个字符，选区外原样保留" }} <button class="clear-selection" @click="clearEditorSelection">取消选区</button></span>
      <span v-else-if="w.segmented && w.segmentChecks.free && !noTargets"><CircleAlert/>自由改写 · {{ w.segmentAssist?'AI 分段 · ':'' }}{{ scoped?'仅改黄红片段':'未检查数值和语义' }}</span>
      <span v-else-if="w.segmented && w.segmentAssist && !noTargets"><ShieldCheck/>AI 辅助分段 · {{ w.advisor?.model || '请重新选择通用渠道' }} · {{ scoped ? '黄红片段' : w.strip ? '仅发送纯文本' : '全文可改写正文' }}</span>
      <span v-else-if="outlining && !noTargets"><ShieldCheck />先提炼事实再改写 · {{ scoped ? '仅改黄红片段 · ' : '' }}每批增加一次模型请求</span>
      <span v-else-if="scoped"><ShieldCheck />{{ noTargets ? '全篇为人工特征，无需改写。取消“仅改黄红”可按普通模式改写。' : '按原文 PDF 改写 · 保留绿色片段及原格式' }}</span>
      <span v-else-if="detected==='html'"><ShieldCheck/>HTML 正文 · 按已选规则保留格式</span>
      <span v-else-if="w.strip"><CircleAlert />仅发送纯文本，图片和代码块将被移除</span>
      <span v-else-if="w.inactive"><CircleAlert/>未配置改写渠道</span>
      <span v-else-if="w.segmented"><ShieldCheck />{{creationLabel}} · {{ w.segmentStrength }} 档 · {{ w.segmentStrength>=7 ? '少改或校验失败时再试一次' : '每段一次' }}</span>
      <span v-else-if="w.intensity <= 2"><ShieldCheck />{{ w.intensity === 1 ? '字词校对' : '短语润色' }} · 保持句子边界，重写模板暂不生效</span>
      <span v-else-if="isMarkdown && w.intensity === 5 && w.retryLight"><ShieldCheck />保留原文结构 · 极致档自动补改，每批最多追加一次模型请求</span>
      <span v-else-if="isMarkdown"><ShieldCheck />保留原文结构 · 选中正文可只改选区</span>
      <span v-else-if="!isEmpty && w.genre === 'auto'"><ScanLine />识别为{{ genreName[detected] }}</span>
      <span v-else><Feather />{{ types.find(t => t[0] === w.genre)?.[3] }}</span>
      <span v-if="status" :title="status"><CheckCircle2 v-if="!w.running" />{{ status }}</span>
    </div>
  </main>
      <RouterView v-slot="{Component}">
        <KeepAlive include="BatchView,ProofreadView">
          <component v-if="w.page&&w.ready" :key="w.page" :is="Component" ref="currentPage" :workspace="w" v-bind="w.page==='proofread'?{sourceTicket:proofSource}:{}" @close="backToEditor"/>
        </KeepAlive>
      </RouterView>
    </div>
  </div>

  <ParagraphReview v-if="w.modal === 'paragraph' && reviewing" :workspace="w" :item="reviewing" @rewrite="startParagraph" @close="w.modal = ''; reviewing = null" @done="reviewed" />
  <template v-if="settingsOpen">
    <div class="drawer-shade" aria-hidden="true" @click="collapseSettings"></div>
    <RewriteSettings ref="settingsPanel" :draft="settingsDraft" :workspace="w" :article-genre="detected" :style="{'--drawer-top':panelTop+'px'}" @close="closeSettings"/>
  </template>
  <ScanPanel v-if="w.modal === 'scan'" :workspace="w" :target="scanTarget" @locate="locate" @close="w.modal = ''" />
  <DocDetailView v-if="['score','compare'].includes(w.modal)" :workspace="w" @close="w.modal = ''" />
  <div v-if="notice && !w.modal" class="toast" role="status"><component :is="notice.error ? CircleAlert : CheckCircle2" />{{ notice.message }}</div>
</template>

<style scoped>
.proof-shortcut{color:var(--accent);font-weight:600}
.run-group{display:flex;align-items:stretch;flex:none}
.run-group .run{border-radius:9px 0 0 9px;padding-inline:15px}
.run-options{position:relative;display:flex}
.run-options summary{list-style:none;display:grid;place-items:center;background:var(--accent);color:white;width:32px;height:100%;min-height:40px;cursor:pointer;border-left:1px solid #ffffff55;border-radius:0 9px 9px 0}
.run-options summary:hover,.run-options[open] summary{background:#006f60}
.run-options summary::-webkit-details-marker{display:none}
.mode-menu{position:absolute;z-index:8;right:0;bottom:calc(100% + 8px);padding:5px;min-width:175px;border:1px solid var(--line);border-radius:12px;background:white;box-shadow:0 8px 30px #20344222;max-height:45vh;overflow:auto}
.mode-menu button{justify-content:flex-start;width:100%;padding:6px 10px;min-height:34px}
.mode-menu button[aria-pressed=true]{background:var(--faint);color:var(--accent)}
.mode-menu button:nth-child(5){border-top:1px solid var(--line)}
@media(max-width:1150px){.run-group .run{padding-inline:8px}.run-options summary{width:26px}}

.panes .editor textarea,.panes .editor .report-layer{font-size:var(--editor-font)}
.unit-progress{gap:7px;margin-left:auto}
.queue-count{color:#98621b}
.target .pane-heading .output-speed{padding:3px 8px;background:var(--faint);border-radius:7px}
@container(max-width:400px){
  .target .pane-heading .output-speed{font-size:12px;padding-inline:4px}
  .target .pane-heading:has(.output-speed) .version{display:none}
}
.unit-progress .stop{font-size:12px;min-height:27px;padding:2px 7px;gap:4px;background:#fff4f1}
.unit-progress .stop svg{width:12px;height:12px}
.paragraph-tools{position:absolute;z-index:5;gap:2px;padding:4px;max-width:calc(100% - 10px);border:1px solid #cce4dd;background:white;border-radius:11px;box-shadow:0 4px 17px #102d3930;user-select:none}
.paragraph-tools button{min-height:31px;gap:5px;padding:4px 8px;font-size:13px;border-radius:7px}
.paragraph-tools .rewrite-unit{color:#017561;background:#e4f7f0;font-weight:600}
.paragraph-tools .rewrite-unit:hover{background:#c9efe2}
.paragraph-tools .edit-unit{padding:5px 8px}
.paragraph-tools svg{width:15px;height:15px}
@media(max-width:440px){.paragraph-tools button{font-size:12px;padding:4px 6px}}
.source .editor .source-track{z-index:1;color:transparent;overflow-anchor:none;overflow-wrap:break-word}
.source-marker{display:inline-block;position:relative;width:0;height:1.12em;vertical-align:text-bottom}
.source-marker::before{content:"";position:absolute;top:-.42em;bottom:-.4em;left:-110vw;width:220vw;background:#14b89113;border-bottom:1px solid #0ca58a52}
.source-marker::after{content:"";position:absolute;inset:0 auto 0 -1px;border-left:2px solid var(--accent)}
.target{container-type:inline-size}
.target .pane-heading h1{white-space:nowrap}
.target .follow-action{flex:none;font-weight:550;padding:4px 9px;min-height:32px;border:1px solid #dbe5e6;border-radius:8px;color:#5d727e}
.target .follow-action[aria-pressed=true]{color:#006e60;background:#e7f7f2;border-color:#c6e8df}
@container (max-width:620px){
  .target .copy-shortcut{display:none}
  .target .pane-heading{gap:5px;padding-inline:14px}
  .target .pane-heading button{padding-inline:7px}
}
@container (max-width:535px){
  .target .pane-heading{gap:4px;padding-inline:9px}
  .target .pane-heading button{padding-inline:5px}
  .target .pane-heading h1 svg,.target .pane-heading button:not(.icon) svg{display:none}
  .target .pane-heading h1{font-size:15px}
}
@container (max-width:380px){
  .target .pane-heading{padding-inline:6px;gap:3px}
  .target .pane-heading .version{padding-inline:3px}
  .target .pane-heading button{font-size:12px;padding-inline:3px;min-width:0}
  .target .pane-heading .icon{min-width:22px}
  .target .pane-heading .follow-action{padding-inline:5px}
}
@container (max-width:345px){
  .target .pane-heading:has(.proof-shortcut) .version{display:none}
}
.rewrite-progress{height:3px;flex:none;background:#eaf1ef;overflow:hidden}
.rewrite-progress div{height:100%;background:var(--accent);transition:width .12s}

.desk{display:flex;min-width:0}
.canvas{min-width:0;flex:1}
.canvas .wrap{padding-inline:clamp(14px,1.35vw,28px)}
.nav .brand{font-size:19px;letter-spacing:.2px}
.nav-actions{gap:12px}
.nav .create-new{color:white;background:var(--accent);padding-inline:14px;font-weight:550}
.nav .link-scroll[aria-pressed=true]{color:var(--accent);background:#ecf8f5}
.canvas .controls{position:static}
.canvas .panes{--column-gap:16px;--map-width:clamp(46px,3.55vw,76px);gap:var(--column-gap)}
@media(min-width:761px){
  .canvas .panes:has(.minimap){grid-template-columns:minmax(0,calc((100% - var(--column-gap) + var(--map-width))/2)) minmax(0,1fr)}
  .panes:has(.minimap) .bridge{display:none}
  .source:has(.report-bar) :deep(.report-bar .summary){min-height:36px}
}
@media(max-width:1100px){.canvas .panes{--map-width:32px}}
@media(max-width:760px){.canvas .panes{--map-width:27px}}
.panes.numbered .bridge{display:none}
.source .line-numbers{z-index:2}
.canvas .pane{border-radius:14px}
@media(min-width:1331px) and (max-width:1500px){.canvas .types button{padding-inline:8px;font-size:13px}.canvas .controls{column-gap:10px}}
@media(max-width:1160px){.canvas .panes{--column-gap:12px}.canvas .pane-heading{padding-inline:11px}}
@media(max-width:900px){.nav-actions{gap:5px}.nav .nav-actions button{padding:5px 9px;font-size:13px}}
@media(max-width:760px){.desk{display:block}.canvas .wrap{padding-inline:10px}.nav .brand{font-size:16px}.nav .nav-actions button{padding-inline:8px;gap:4px;font-size:12px}}
@media(max-width:365px){.nav .nav-actions .link-scroll svg{display:none}}
.source{container-type:inline-size}
.source-content{display:flex;min-height:0;flex:1}
.source-content .editor{min-width:0}
.source .editor textarea{position:relative;background-attachment:local;background-repeat:no-repeat;background-position:0 0}
.panes.numbered{--gutter:43px}
.panes.numbered .editor :is(textarea,.source-track),.panes.numbered .editor :deep(.revisions){padding-left:calc(var(--gutter) + 13px);padding-right:16px}
@media(max-width:1100px){
  .panes.numbered{--gutter:34px}
  .panes.numbered .editor :is(textarea,.source-track),.panes.numbered .editor :deep(.revisions){padding-left:calc(var(--gutter) + 9px);padding-right:10px}
}
@media(max-width:360px){
  .nav .nav-actions .link-scroll{padding-inline:4px}
  .nav .nav-actions .create-new{padding-inline:5px}
}

.report-layer {position:absolute;inset:0;overflow:hidden;white-space:pre-wrap;overflow-wrap:break-word;pointer-events:none}
@container (max-width:430px){.source .pane-heading{padding-inline:7px;gap:3px}.source .pane-heading button{padding-inline:5px;min-width:26px}.source .pane-heading button:not(.icon) svg{display:none}}
@container (max-width:343px){.source .pane-heading h1 svg{display:none}.source .pane-heading button{font-size:12px;padding-inline:3px}}
.report-upload { color:var(--accent); }
@media(max-width:380px) { .source .pane-heading { padding-inline:5px; } .source .pane-heading .icon { min-width:24px; padding:3px; } }
.target .pending-issues { max-height:min(155px,25vh); display:block; padding:6px 16px 8px; }
.pending-issues summary { cursor:pointer; }
.issue { display:flex; gap:8px; justify-content:space-between; align-items:center; padding-top:5px; }
.issue + .issue { margin-top:6px; border-top:1px solid #edddbe; }
.issue .inline { flex-shrink:0; gap:4px; }
.issue button { color:inherit; padding:3px 8px; font-size:13px; min-height:28px; }
.issue .resolve { border-color:#dbbe8b; background:white; }
@media(max-width:500px){ .target .pending-issues { padding:6px 10px; max-height:114px; } .issue { flex-wrap:wrap; gap:3px; } .issue .inline { margin-left:auto; } }
.edit-notice { justify-content:space-between; gap:6px; padding:5px 16px; }
.edit-notice button { flex:none; color:inherit; text-decoration:underline; }
.canvas .workspace{position:relative;padding-right:max(46px,2.35vw)}
.settings-edge{
  position:fixed;right:0;top:50dvh;transform:translateY(-50%);z-index:4;
  display:flex;align-items:center;justify-content:center;flex-direction:column;gap:6px;
  width:36px;height:84px;padding:0;color:#066f61;font-size:13px;font-weight:600;
  background:white;border:1px solid #c7dfda;border-right:0;border-radius:12px 0 0 12px;
  box-shadow:-2px 3px 10px #174e4410;
}
.draft-dot{position:absolute;top:4px;right:4px;background:#d58a2b;border-radius:50%;width:6px;height:6px}
.settings-edge svg{width:18px;height:18px;stroke-width:2.3}
.settings-edge span{writing-mode:vertical-rl;line-height:18px;letter-spacing:2px;margin-bottom:-2px}
.settings-edge:hover:enabled,.settings-edge[aria-expanded=true]{background:#e5f6f1;color:#056e61}
.drawer-shade{position:fixed;inset:0;background:#172d383d;z-index:15}
.settings-open .types{position:relative;z-index:16;box-shadow:0 0 0 3px #fff}
.settings-open .settings{opacity:.62}
.settings-open .settings-edge{z-index:25;right:var(--settings-width)}
@media(max-width:1020px){
  .canvas .workspace{padding-right:14px}
  .canvas .controls .types{flex:1;min-width:0}
  .canvas .controls .settings-edge{position:relative;top:auto;right:auto;transform:none;flex-direction:row;width:auto;height:38px;padding:0 10px;gap:2px;border:1px solid #bfdfd6;border-radius:9px;box-shadow:none}
  .settings-edge span{writing-mode:horizontal-tb;letter-spacing:0;margin:0}
}
@media(max-width:760px){
  .canvas .workspace{padding-right:10px}
  .canvas .controls .settings-edge{padding:0 6px;font-size:12px}
  .settings-edge svg{width:15px;height:15px}
  .canvas .types button{padding-inline:3px}
}
@media(max-width:510px){
  .canvas .controls{gap:6px}
  .canvas .controls .types{flex:1 0 100%}
  .canvas .controls .settings-edge{position:absolute;right:10px;top:calc(-.5 * var(--bar));transform:translateY(-50%);padding:0 7px;min-height:34px;height:34px}
  .canvas>.top .nav{padding-right:78px}
  .nav .nav-actions .create-new span{display:none}
}
</style>
