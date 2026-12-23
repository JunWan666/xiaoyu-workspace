<script setup>
import { reactive, computed } from 'vue';
import { FileUp, ArrowRight } from 'lucide-vue-next';
import WorkspacePage from '../WorkspacePage.vue';
import { versionName } from '../ui.js';
import { reportBand } from '../../../shared/detection-report.js';
import { compareReports } from '../../../shared/report-compare.js';

const {workspace:w}=defineProps({workspace:Object});
defineEmits(['close']);
const labels = {human:'人工',suspect:'疑似 AI',ai:'AI'};
const colors = {human:'green',suspect:'yellow',ai:'red'};
const pickers = {};
const versions = w.versions.map(v => ({
  id:v.id, name:w.number(v) + ' · ' + versionName(v), text:v.text, report:v.report
}));
if (w.dirty && w.draft.trim()) versions.unshift({id:'draft',name:'当前草稿',text:w.draft});
const sides = reactive(['基准稿','对照稿'].map(label => ({label,seq:0})));
function choose(side,id) {
  side.seq++;
  const version = versions.find(v=>v.id===id);
  Object.assign(side, {id, text:version?.text, name:version?.name, report:version?.report,
    pdf:version?.report ? '已存报告' : '', reading:false, error:''});
}
choose(sides[0],w.dirty && w.draft.trim() ? 'draft' : w.source?.id || '');
choose(sides[1],w.result?.id || '');

async function loadFiles(side,files) {
  const article = files.find(f=>/\.(?:md|markdown|txt)$/i.test(f.name));
  const pdf = files.find(f=>/\.pdf$/i.test(f.name));
  if (!files.length) return;
  if (article) choose(side,'');
  const seq = ++side.seq;
  Object.assign(side,{report:null,pdf:'',reading:true,error:''});
  try {
    if (files.length !== Number(!!article) + Number(!!pdf)) throw Error('每栏限一份正文和一份 PDF。');
    if (article) {
      const text = await article.text();
      if (seq !== side.seq) return;
      if (!text.trim()) throw Error('正文为空，请重新选择。');
      Object.assign(side,{text,name:article.name});
    }
    if (!pdf) return;
    if (!side.text) throw Error('请先选正文，也可以将正文和 PDF 一起拖进来。');
    const { readReport } = await import('../pdfReport.js');
    if (seq !== side.seq) return;
    const report = await readReport(pdf,side.text);
    if (seq === side.seq) Object.assign(side,{report,pdf:pdf.name});
  } catch (error) {
    if (seq === side.seq) side.error = error.message;
  } finally {
    if (seq === side.seq) side.reading = false;
  }
}
const result = computed(()=>sides.every(s=>s.report) ? compareReports(...sides) : null);
const delta = key => Math.round((sides[1].report.shares[key] - sides[0].report.shares[key])*100)/100;
const signed = n => (n>0 ? '+' : '') + n.toFixed(2);
const winner = computed(()=> delta('human') > 0 ? '对照稿人工占比更高' : delta('human') < 0 ? '基准稿人工占比更高' : '两稿人工占比相同');
const totalGreen = computed(()=>sides[0].report.segments.filter(s=>reportBand(s.score)==='human').length);
const details = computed(()=>[
  {title:'原样保留但变色的文字',rows:result.value.changes},
  {title:'原样保留但变色的整行',rows:result.value.unchangedLines},
  {title:'修改前后对照 · 同行文字所在片段变色',rows:result.value.edited},
].filter(group=>group.rows.length));
</script>

<template>
  <WorkspacePage title="报告对比" class="compare" @back="$emit('close')">
    <div class="fields">
      <p>同一篇文章的两个版本，每栏可一起拖入正文和检测报告 PDF。仅在本机对比，离开页面后不保存。</p>
      <div class="pair">
        <section v-for="s in sides" :key="s.label" :aria-label="s.label" @dragover.prevent @drop.prevent="loadFiles(s,[...$event.dataTransfer.files])">
          <b>{{ s.label }}</b>
          <select v-if="versions.length" :aria-label="s.label+'版本'" :value="s.id" @change="choose(s,$event.target.value)">
            <option value="">外部文件</option>
            <option v-for="v in versions" :key="v.id" :value="v.id">{{ v.name }}{{ v.report ? ' · 已有报告' : '' }}</option>
          </select>
          <input :ref="el=>pickers[s.label]=el" hidden type="file" multiple accept=".md,.markdown,.txt,.pdf" :aria-label="s.label+'文件'"
            @change="loadFiles(s,[...$event.target.files]); $event.target.value=''">
          <button class="upload" @click="pickers[s.label].click()">
            <FileUp />{{ s.text ? s.report ? '更换文件' : '选择 PDF' : '选择正文和 PDF' }}
          </button>
          <small v-if="s.name" :title="s.name">{{ s.name }}</small>
          <p v-if="s.error" class="red" role="alert">{{ s.error }}</p>
          <small v-else-if="s.reading" role="status">正在读取文件…</small>
          <template v-else-if="s.report">
            <small :title="s.pdf">{{ s.pdf }} · {{ s.report.segments.length }} 个片段</small>
            <div class="stats">
              <span v-for="(label,key) in labels" :key="key" :class="colors[key]">{{ label }} {{ s.report.shares[key].toFixed(2) }}%</span>
            </div>
          </template>
          <small v-else>{{ s.text ? '请选择这版正文对应的 PDF' : '支持 .md 或 .txt 和文字版 PDF' }}</small>
        </section>
      </div>
      <template v-if="result">
        <div class="summary" role="status">
          <b>{{ winner }}</b>
          <p>对照稿相对基准稿的变化（百分点）</p>
          <div class="stats">
            <span v-for="(label,key) in labels" :key="key">{{ label }} <strong>{{ signed(delta(key)) }}</strong></span>
          </div>
        </div>
        <div v-if="result.matched">
          <b>基准稿的 {{ result.matched }} / {{ sides[0].report.segments.length }} 个片段在对照稿中完整保留</b>
          <p v-if="totalGreen">其中绿色片段保留 {{ result.matchedGreen }} / {{ totalGreen }} 个。</p>
          <p>在能完整对齐的片段里，{{ result.stableGreen }} 个字符仍为绿色，<strong>绿转黄红 {{ result.lostGreen }} 字符</strong>，黄红转绿 {{ result.gainedGreen }} 字符。</p>
          <small>按正文字符统计，含空白和 Markdown 标记。未完整匹配的片段不计入，不能直接换算为报告占比。</small>
        </div>
        <p v-else class="yellow">未找到能唯一匹配的完整片段。请确认两稿属于同一篇文章。改动较大时，可参考整体占比和能核对的整行。</p>
        <details v-for="group in details" :key="group.title">
          <summary>{{ group.title }}（{{ group.rows.length }} 处）</summary>
          <div v-for="(row,index) in group.rows" :key="index" class="example">
            <div class="stats">
              <b v-if="row.before">第 {{ row.line }} 行</b>
              <b v-else-if="row.line">第 {{ row.line }} 行 → 第 {{ row.target }} 行</b>
              <b v-else>片段 {{ row.source }} → {{ row.target }} · {{ row.count }} 字符</b>
              <span :class="colors[row.from]">{{ labels[row.from] }}</span><ArrowRight/><span :class="colors[row.to]">{{ labels[row.to] }}</span>
            </div>
            <p v-if="row.excerpt">{{ row.excerpt }}</p>
            <template v-if="row.before"><p>基准稿 · {{ row.before }}</p><p>对照稿 · {{ row.after }}</p></template>
          </div>
        </details>
        <small>颜色来自各自报告的整段判定。分段边界变化时，原话也可能变色，无法据此判断某个词的效果。</small>
      </template>
    </div>
  </WorkspacePage>
</template>

<style scoped>
.fields { gap:14px; padding-top:12px; font-variant-numeric:tabular-nums; }
.pair { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
.pair section { background:#fff;display:grid; grid-template-columns:minmax(0,1fr); gap:7px; align-content:start; border:1px solid var(--line); border-radius:12px; padding:14px; }
.upload { min-height:74px;border:1px dashed #8ebeb7; color:var(--accent); background:#f5fbf9;max-width:100%;white-space:normal; }
.pair section small { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; color:var(--text); }
.stats { display:flex; flex-wrap:wrap; align-items:center; gap:6px; font-size:12px; }
.stats span { padding:2px 5px; border-radius:5px; }
.summary { border:1px solid #ceebe1;background:#f0faf7; border-radius:10px; padding:12px 15px; }
.summary .stats { font-size:14px; gap:12px; margin-top:4px; }
.summary span { padding:0; }
p.yellow,p.red { padding:7px 10px; border-radius:6px; }
.example { border-top:1px solid var(--line); padding:9px 0; margin-top:6px; }
@media(max-width:680px) {
  .pair { grid-template-columns:minmax(0,1fr); gap:8px; }
  .pair section { padding:10px; gap:4px; }
  .fields { gap:10px; }
  .summary .stats { gap:6px; font-size:13px; }
}
</style>
