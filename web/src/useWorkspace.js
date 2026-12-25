import {writingOptions} from '../../shared/writing-options.js';
import {selectedThinking} from '../../shared/thinking.js';
import {selectGroup,creationConcurrency,rewriteAlias} from '../../shared/channels.js';
import {migrateSegmentPreferences} from './migrateWorkspace.js';
import {formatModes,formatRules} from '../../shared/format-options.js';
import { computed, onMounted, onUnmounted, ref, watch, toRefs } from 'vue';
import {useRoute,useRouter} from 'vue-router';
import { useEditorPreferences } from './useEditorPreferences.js';
import { api, remoteDesk, locked } from './api.js';
import { notify } from './ui.js';
import { plainText } from '../../shared/text.js';
import { levels, defaultLevel, segmentLevels, segmentDefault } from '../../shared/rewrite.js';

const cacheKey = 'xiaoyu:workspace:1';
const normalize = s => s?.replace(/\r\n?/g, '\n') || '';
function readCache() {
  try { return migrateSegmentPreferences(JSON.parse(localStorage.getItem(cacheKey))); } catch { return {}; }
}
export function useWorkspace() {
  const cache = readCache();
  const doc = ref(null), sourceId = ref(null), resultId = ref(null);
  const draft = ref(cache.draft || ''), title = ref(cache.title || '');
  const genre = ref(cache.genre || 'auto'), preset = ref(cache.preset || 'base');
  const intensity = ref(levels[cache.intensity - 1] ? cache.intensity : defaultLevel);
  const segmentEnabled = ref(cache.segmentEnabled !== false);
  const segmentFixedPrompt = ref(cache.segmentFixedPrompt !== false);
  const segmentSafeFallback = ref(cache.segmentSafeFallback === true);
  const segmentAssist = ref(cache.segmentAssist === true);
  const segmentChecks=ref({free:cache.segmentChecks?.free===true,numbers:cache.segmentChecks?.numbers!==false,
    semantic:cache.segmentChecks?.semantic!==false,clarify:cache.segmentChecks?.clarify===true});
  const segmentChannel = ref(typeof cache.segmentChannel==='string' ? cache.segmentChannel : '');
  const generalThinking=ref({...cache.generalThinking});
  const segmentStrength = ref(Number.isInteger(cache.segmentStrength) && segmentLevels[cache.segmentStrength-1] ? cache.segmentStrength : segmentDefault);
  const writing=ref(writingOptions(cache.writing));
  const format=ref(formatModes.some(m=>m.id===cache.format)?cache.format:'auto');
  const rules=ref(formatRules(cache.rules));
  const {preferences,preferencesSaved}=useEditorPreferences(cache);
  const {compact,markChanges,estimateMode}=toRefs(preferences);
  const reportOnly = ref(true), readingReport = ref(false);
  const retryLight = ref(cache.retryLight !== false);
  const concurrency = ref(cache.concurrency ?? 0), disableThinking = ref(cache.disableThinking === true);
  const outlineFirst = ref(cache.outlineFirst === true);
  const extra = ref(cache.extra || ''), strip = ref(Boolean(cache.strip));
  const channels = ref([]), channelId = rewriteAlias, presets = ref([]);
  const route=useRoute(),router=useRouter();
  const page=computed(()=>route.name==='editor'?'':route.name);
  const load=ref(null), modal = ref(''), ready = ref(false), pending = ref(false), running = ref(false);
  const streamed = ref(''), error = ref(''), info = ref(null), elapsed = ref(0);
  const speed=ref(null);
  // 批量页面由 KeepAlive 保留。只共享导航和文档列表需要的状态，不占用创作页的运行锁。
  const batch=ref({running:false,submitting:false,total:0,completed:0,failed:0,currentIds:[],revision:0});
  const preview = ref(''), progress = ref(null), sourceEnd = ref(null), previewEnd = ref(null);
  const staged = ref('');
  const cursor = computed(() => previewEnd.value ?? sourceEnd.value ?? (running.value ? progress.value?.firstOffset : null));
  const tailLength=ref(0),previewTail=ref(null);
  const paragraphRun=ref(null);
  // 预览是当前段的完整快照，不可按新旧字数猜测上一版的剩余部分。
  const paragraphPreview=computed(()=>{
    const task=paragraphRun.value;
    if(!task)return null;
    const [a,b]=task.range;
    const head=task.partial;
    return {text:head ? task.text.slice(0,a)+head+task.text.slice(b) : task.text,offset:a+head.length};
  });
  const displayOutput=computed(()=>{
    if(paragraphPreview.value)return paragraphPreview.value.text;
    if(!running.value)return output.value;
    if(tailLength.value)return output.value.slice(0,-tailLength.value);
    if(!output.value && progress.value?.firstOffset && source.value)return source.value.text.slice(0,progress.value.firstOffset);
    return output.value;
  });
  const cached = ref(true);
  const versions = computed(() => doc.value?.versions || []);
  const lookup = id => versions.value.find(v => v.id === id);
  const source = computed(() => lookup(sourceId.value));
  const result = computed(() => lookup(resultId.value));
  const output = computed(() => result.value?.text || streamed.value + staged.value + preview.value);
  const dirty = computed(() => normalize(draft.value) !== normalize(source.value?.text));
  const report = computed(() => dirty.value ? null : source.value?.report ?? null);
  // PDF 只在当前浏览器会话中供校对页下载，不写入草稿、文档或模型请求。
  const localPdf=ref(null);
  const reportFile=computed(()=>localPdf.value?.id===report.value?.id ? localPdf.value?.file : null);
  watch(() => report.value?.id, () => {
    reportOnly.value = true;
    if (report.value) strip.value = false;
  });
  watch(reportOnly, enabled => { if (enabled && report.value) strip.value = false; });
  const busy = computed(() => !ready.value || pending.value || running.value);
  const channel = computed(()=>selectGroup(channels.value,'rewrite'));
  const creationLimit=computed(()=>preferences.creationMode==='auto'?0:preferences.creationMode==='custom'?preferences.creationLimit:1);
  const creationSlots=computed(()=>creationConcurrency(creationLimit.value,channel.value?.slots||1));
  const inactive = computed(()=>ready.value && !channel.value);
  const generalChannels=computed(()=>channels.value.filter(c=>c.purpose==='general' && c.enabled));
  const advisor=computed(()=>generalChannels.value.find(c=>c.id===segmentChannel.value));
  const segmented = computed(()=>segmentEnabled.value);
  const number = v => v ? 'V' + (versions.value.findIndex(x => x.id === v.id) + 1) : '';
  let controller, timer;
  function persist() {
    if (!ready.value) return;
    clearTimeout(timer);
    try {
      localStorage.setItem(cacheKey, JSON.stringify({
        id: doc.value?.id, sourceId: sourceId.value, resultId: resultId.value, draft: draft.value,
        format:format.value,rules:rules.value,writing:writing.value,
        segmentEnabled:segmentEnabled.value, segmentStrength:segmentStrength.value, segmentFixedPrompt:segmentFixedPrompt.value, segmentSafeFallback:segmentSafeFallback.value,
        segmentAssist:segmentAssist.value,segmentChannel:segmentChannel.value,segmentChecks:segmentChecks.value,
        generalThinking:generalThinking.value,
        title: title.value, genre: genre.value, preset: preset.value, extra: extra.value,
        intensity: intensity.value, retryLight: retryLight.value, outlineFirst: outlineFirst.value,
        concurrency: concurrency.value, disableThinking: disableThinking.value,
        strip: strip.value, channelId,
      }));
      cached.value = true;
    } catch { cached.value = false; }
  }
  watch([draft, title, format, rules, writing, segmentStrength, segmentEnabled, segmentFixedPrompt, segmentSafeFallback, segmentAssist, segmentChecks, segmentChannel, generalThinking, genre, preset, extra, strip, intensity, retryLight, outlineFirst, concurrency, disableThinking, sourceId, resultId], () => {
    clearTimeout(timer);
    timer = setTimeout(persist, 250);
  });
  let loadTicket=0;
  async function loadChannels(){
    const ticket=++loadTicket;
    const list=await api.channels();
    if(ticket!==loadTicket)return;
    channels.value=list;
    if(channel.value&&error.value.includes('改写渠道'))error.value='';
    await refreshLoad();
  }
  let updating=false,loadTimer;
  async function refreshLoad(){
    if(updating||document.hidden||locked.value)return;
    updating=true;
    try{load.value=await api.channelStatus();}
    catch{load.value=null;}
    finally{updating=false;}
  }
  watch(()=>[page.value,running.value,!!paragraphRun.value],([pageName,writing,paragraph],[,wasWriting,wasParagraph])=>{
    if(pageName==='channels'||pageName==='tasks'||wasWriting&&!writing||wasParagraph&&!paragraph)refreshLoad();
  });
  async function checkModel(){
    await loadChannels();
    if(!channel.value)throw Error('没有已启用的改写渠道，请先在渠道管理中添加或启用。');
  }
  function reloadOnFocus(){
    if(ready.value && !busy.value && !modal.value)loadChannels().catch(()=>{});
  }
  onMounted(()=>{
    window.addEventListener('focus',reloadOnFocus);
    loadTimer=setInterval(refreshLoad,2000);
  });
  onUnmounted(()=>{
    window.removeEventListener('focus',reloadOnFocus);
    clearInterval(loadTimer);
  });
  async function init() {
    try {
      if (cache.id) {
        doc.value = await api.doc(cache.id);
        sourceId.value = cache.sourceId;
        resultId.value = cache.resultId;
      }
    } catch { notify('无法读取上次的版本，已保留本地草稿', true); }
    try {
      await Promise.all([loadChannels(), api.presets().then(p => { presets.value = p; })]);
    } catch { notify('无法连接本地服务，请检查服务是否启动', true); }
    finally { ready.value = true; }
  }
  const beforeUnload = e => {
    persist();
    if (running.value || paragraphRun.value || batch.value.submitting || (dirty.value && !cached.value)) { e.preventDefault(); e.returnValue = true; }
  };
  onMounted(() => { init(); window.addEventListener('beforeunload', beforeUnload); });
  onUnmounted(() => { window.removeEventListener('beforeunload', beforeUnload); clearTimeout(timer); controller?.abort(); });

  function clearOutput() {
    speed.value=null;
    tailLength.value=0;previewTail.value=null;
    staged.value = preview.value = ''; progress.value = null; sourceEnd.value = previewEnd.value = null;
    streamed.value = ''; resultId.value = null; error.value = ''; info.value = null; elapsed.value = 0;
  }
  function canReplace() {
    return !dirty.value || !draft.value.trim() || confirm('当前原文尚未存入历史，确定替换草稿吗？');
  }
  function reset(text = '', name = '') {
    if (busy.value || !canReplace()) return false;
    doc.value = null; sourceId.value = null; draft.value = text; title.value = name;
    clearOutput();
    return true;
  }
  function openDocument(d, v, asSource = false) {
    if (!canReplace()) return;
    doc.value = d;
    title.value = d.title;
    clearOutput();
    const parent = !asSource && v.parentId && lookup(v.parentId);
    const current = parent || v;
    sourceId.value = current.id;
    draft.value = normalize(current.text);
    resultId.value = parent ? v.id : null;
    genre.value = v.humanize?.genre === 'essay' ? 'article' : v.humanize?.genre || 'auto';
    strip.value = v.humanize?.mdMode === 'strip';
    format.value=v.humanize?.format||'auto';
    if (v.humanize) {
      rules.value=formatRules(v.humanize.rules);
      const key=genre.value;
      if(v.humanize.writing?.[key] && Object.hasOwn(writing.value,key)){
        writing.value={...writing.value,[key]:writingOptions(v.humanize.writing)[key]};
      }
      if(key==='novel')preset.value = v.humanize.presetId || 'base';
      extra.value = v.humanize.extra || '';
      if (v.humanize.segmented) {
        segmentStrength.value=v.humanize.segmented.strength;
        segmentFixedPrompt.value=v.humanize.segmented.fixedPrompt !== false;
        segmentSafeFallback.value=v.humanize.segmented.safeFallback === true;
      }
      else if (v.humanize.intensity) intensity.value = v.humanize.intensity;
    }
    router.push('/');
  }
  function useResult() {
    if (!result.value || !canReplace()) return;
    draft.value = normalize(output.value);
    if (result.value) sourceId.value = result.value.id;
    clearOutput();
  }
  async function ensureSource() {
    if (!draft.value.trim()) throw new Error('请先输入原文');
    if (source.value && !dirty.value) return source.value;
    const text = draft.value;
    if (!doc.value) {
      const suggested = text.trim().split('\n')[0].replace(/^#+\s*/, '').slice(0, 30);
      doc.value = await api.createDoc({ title: title.value || suggested, text, mdMode: 'keep' });
      title.value = doc.value.title;
      sourceId.value = versions.value[0].id;
    } else {
      const added = await api.addVersion(doc.value.id, { parentId: sourceId.value, text });
      doc.value.versions.push(added);
      sourceId.value = added.id;
    }
    clearOutput();
    persist();
    return source.value;
  }
  async function importReport(file) {
    if (busy.value) return;
    if (!draft.value.trim()) { notify('请先导入或粘贴送检时的原文。', true); return; }
    pending.value = true;
    readingReport.value = true;
    try {
      const text = draft.value;
      const { readReport } = await import('./pdfReport.js');
      const parsed = await readReport(file, text);
      if (draft.value !== text) throw new Error('原文已变化，请重新导入报告。');
      const src = await ensureSource();
      const data = await api.report(doc.value.id, src.id, parsed.segments);
      src.report = data.report;
      localPdf.value={id:data.report.id,file};
      reportOnly.value = true;
      strip.value = false;
      error.value = '';
      notify((parsed.alignedMarkdown ? '已对齐 Markdown 排版差异，共 ' : '原文已匹配，共 ') + parsed.segments.length + ' 个检测片段');
    } catch (e) {
      notify(e.message || '报告读取失败', true);
    } finally { readingReport.value = false; pending.value = false; }
  }
  async function removeReport() {
    if (busy.value || !report.value) return;
    pending.value = true;
    try {
      const src = source.value;
      await api.report(doc.value.id, src.id, null);
      delete src.report;
      localPdf.value=null;
      notify('已移除报告，恢复普通改写');
    } catch (e) { notify(e.message, true); }
    finally { pending.value = false; }
  }
  async function save() {
    pending.value = true;
    try { await ensureSource(); notify('已保存到文档历史'); }
    finally { pending.value = false; }
  }
  function rewriteSettings(){
    return {
      format:format.value,rules:rules.value,writing:writing.value,
      segmented:segmented.value, segmentStrength:segmentStrength.value, segmentFixedPrompt:segmentFixedPrompt.value, segmentSafeFallback:segmentSafeFallback.value, channelId,
      intensity:intensity.value, compact:compact.value, retryLight:retryLight.value, outlineFirst:outlineFirst.value,
      concurrency:concurrency.value, disableThinking:disableThinking.value,
      novelPreset:preset.value, extra:extra.value, mdMode:strip.value ? 'strip' : 'keep',
    };
  }
  async function run(selection = null) {
    if (busy.value || !draft.value.trim()) return;
    if (strip.value && !plainText(draft.value)) { notify('去掉 Markdown 后没有正文，请在改写设置中选择「保留原格式」', true); return; }
    {
      pending.value=true;
      try {await checkModel();}
      catch(e){error.value=e.message;return;}
      finally{pending.value=false;}
    }
    const assisted=segmented.value && segmentAssist.value;
    if(assisted && !advisor.value){
      error.value='AI 辅助分段的通用渠道不可用，请在「规则 → 改写参数」中重新选择或关闭此功能。';
      return;
    }
    running.value = true;
    clearOutput();
    error.value = '';
    controller = new AbortController();
    try {
      const src = await ensureSource();
      const done = await api.humanizeStream(doc.value.id, {
        ...rewriteSettings(), versionId:src.id, genre:genre.value, selection,
        creationConcurrency:creationLimit.value,
        segmentAdvisor:assisted ? segmentChannel.value : undefined,
        segmentChecks:segmented.value ? segmentChecks.value : undefined,
        thinkingLevel:assisted ? selectedThinking(advisor.value,generalThinking.value) : undefined,
        reportId: reportOnly.value ? report.value?.id : undefined,
      }, (ev, data) => {
        if (ev === 'start') info.value = data;
        if (ev === 'assistance') info.value.assistance = data;
        if (ev === 'speed') speed.value = data;
        if (ev === 'preview') {
          if(data.append)staged.value+=data.partial;
          preview.value = data.append ? '' : data.partial;
          previewEnd.value = data.sourceEnd;
          previewTail.value = data.tailStart ?? null;
        }
        // 等待补改或拆批时保留上一帧。正式整批写回时同时替换，避免滚动条复位。
        if (ev === 'progress') progress.value = data;
        if (ev === 'chunk') {
          staged.value = '';
          streamed.value += data.delta;
          if(data.tail)tailLength.value=data.delta.length;
          else sourceEnd.value = data.sourceEnd ?? null;
          preview.value = '';
          previewEnd.value = previewTail.value = null;
        }
      }, controller.signal);
      doc.value = await api.doc(doc.value.id);
      resultId.value = done.versionId;
      elapsed.value = done.elapsedMs;
      streamed.value = '';
      persist();
    } catch (e) {
      error.value = e.name === 'AbortError' ? '已停止，部分输出未保存' : e.message;
    } finally {
      staged.value = preview.value = ''; previewEnd.value = previewTail.value = null;
      speed.value=null;
      running.value = false; controller = null;
    }
  }
  async function rewriteParagraph(paragraph,scope='body',lastParagraph=paragraph){
    const version=result.value,units=version?.humanize?.unitRanges;
    if(busy.value || dirty.value || !units?.[paragraph-1] || !units[lastParagraph-1] || !channel.value)return;
    const docId=doc.value.id;
    const range=[units[paragraph-1].output[0],units[lastParagraph-1].output[1]];
    const label=lastParagraph===paragraph?'第 '+paragraph+' 段':(lastParagraph-paragraph+1)+' 个片段';
    const request={paragraph,lastParagraph,scope,channelId,segmented:segmented.value,segmentStrength:segmentStrength.value,segmentFixedPrompt:segmentFixedPrompt.value,segmentSafeFallback:segmentSafeFallback.value};
    const task=paragraphRun.value={
      paragraph,label,range,text:version.text,previous:version.text.slice(...range),partial:'',saving:false,
    };
    pending.value=true;
    error.value='';
    controller=new AbortController();
    const {signal}=controller;
    try{
      await checkModel();
      signal.throwIfAborted();
      request.channelId=channelId;
      if(segmented.value)request.segmentChecks={...segmentChecks.value,clarify:segmentAssist.value && segmentChecks.value.clarify};
      if(segmented.value && segmentAssist.value && !segmentChecks.value.free && segmentChecks.value.semantic && version.humanize.segmented?.assistance){
        if(!advisor.value)throw Error('请在改写参数中重新选择通用渠道。');
        request.segmentAdvisor=segmentChannel.value;
        request.thinkingLevel=selectedThinking(advisor.value,generalThinking.value);
      }
      const candidate=await api.paragraphStream(docId,version.id,request,partial=>{
        if(!signal.aborted)paragraphRun.value.partial=partial;
      },signal,data=>{if(!signal.aborted)speed.value=data;},stage=>{
        if(!signal.aborted)paragraphRun.value.reviewing=stage||true;
      });
      signal.throwIfAborted();
      if(candidate.reason || !candidate.text?.trim())throw Error(candidate.reason || '没有可用的改写内容');
      if(candidate.text===task.previous){
        notify(label+'内容相同，已保留当前版本');
        return;
      }
      // 只有收到完整且校验通过的候选才提交，取消和断流不会写入临时结果。
      paragraphRun.value.partial=candidate.text;
      paragraphRun.value.saving=true;
      const data=await api.paragraph(docId,version.id,{paragraph,lastParagraph,scope,action:'edit',text:candidate.text,parts:candidate.parts,repaired:candidate.repaired});
      doc.value=data.doc;
      resultId.value=data.versionId;
      persist();
      const rate=candidate.speed;
      notify(label+'已重写，另存为 '+number(result.value)+'，原版本已保留'+
        (rate?' · 平均 '+(rate.estimated?'约 ':'')+rate.tokensPerSecond.toFixed(1)+' tok/s':''));
    }catch(e){
      if(signal.aborted)notify('已停止重写，保留原来的结果');
      else error.value=label+'重写失败，已保留上次结果。'+e.message;
    }finally{
      speed.value=null;
      paragraphRun.value=null;
      controller=null;
      pending.value=false;
    }
  }
  async function decideParagraph(values) {
    if (busy.value || !result.value) return;
    pending.value = true;
    try {
      const data = await api.paragraph(doc.value.id,result.value.id,values);
      doc.value = data.doc;
      resultId.value = data.versionId;
      persist();
      return data;
    } finally { pending.value = false; }
  }
  function stop() { if(!paragraphRun.value?.saving)controller?.abort(); }
  return { remoteDesk,preferences,preferencesSaved,inactive,checkModel,load,ready,generalChannels,generalThinking,format,rules,writing,markChanges,displayOutput, clearOutput, rewriteSettings, segmented, segmentEnabled, segmentStrength, segmentFixedPrompt, segmentSafeFallback, segmentAssist, segmentChecks, segmentChannel, advisor, doc, draft, title, source, result, versions, output, dirty, report, reportOnly, readingReport, importReport, removeReport, channelId, channels, channel,
    page, modal, genre, strip, extra, intensity, compact, retryLight, outlineFirst, concurrency, creationSlots, disableThinking, estimateMode, preset, presets, busy, pending, running, info, error, elapsed, cached, cursor, previewTail, progress,reportFile,
    speed, batch, number, loadChannels, reset, openDocument, useResult, ensureSource, save, run, stop, decideParagraph, rewriteParagraph, paragraphRun, paragraphPreview };
}
