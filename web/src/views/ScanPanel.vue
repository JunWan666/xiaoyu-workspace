<script setup>
import { computed, ref } from 'vue';
import { RefreshCw } from 'lucide-vue-next';
import Modal from '../Modal.vue';
import OutputSpeed from '../OutputSpeed.vue';
import { levels, estimateModes, greenShare, minorEditPercent } from '../../../shared/rewrite.js';
import { api } from '../api.js';
import {thinkingLabels} from '../../../shared/thinking.js';
import { recordedTemplate, genreName } from '../ui.js';
const props = defineProps({ workspace: Object, target: Object });
defineEmits(['locate', 'close']);
const s = computed(() => props.target.v.scan);
const busy = ref(false);
const h = computed(() => props.target.v.humanize);
const review = computed(() => h.value?.editReview);
const requestIndex = ref(0);
const seconds = ms => ms == null ? '—' : (ms / 1000).toFixed(2) + ' 秒';
const timing = computed(() => h.value?.timing);
const advisorRequests=computed(()=>{
  const review=h.value?.segmented?.assistance?.review;
  return 1+Number(!!review?.checked)+Number(!!review?.retry?.checked)+(review?.repair?.requests||0);
});
const stageNames = { plan:'提炼事实', write:'按提纲成文', direct:'直接改写', retry:'自动补改',recover:'保守补改' };
const mode = computed(() => props.workspace.estimateMode);
const estimates = computed(() => s.value.estimates || []);
const cutoff = computed(() => estimateModes[mode.value].threshold);
const percentage = key => {
  const n = greenShare(estimates.value, key);
  return n == null ? '暂无数据' : n.toFixed(2) + '%';
};
const system = computed(() => {
  const p = h.value?.prompt;
  if (!p) return '';
  if (p.stages?.[requestIndex.value] === 'plan') return p.instructions[requestIndex.value];
  return [p.system, p.instructions?.[requestIndex.value]].filter(Boolean).join('\n\n');
});
const limit = computed(() => h.value?.template?.id === 'repo02' ? 24 : 18);
const longClauses = computed(() => (s.value.cadence.longClauses || []).filter(c => c.len > limit.value));
const labels = { T1: '套语', T2: '微动作', T3: '环境描写', T4: '反问', W: '口语词', TC: '教程用语' };
async function rescan() {
  busy.value = true;
  try { props.target.v.scan = (await api.scan(props.workspace.doc.id, props.target.v.id)).scan; }
  finally { busy.value = false; }
}
</script>
<template>
  <Modal :title="(target.right ? '改写结果' : '原文') + ' · ' + workspace.number(target.v) + ' 风格扫描'" @close="$emit('close')">
    <div class="fields">
      <div class="inline"><b>正文 {{ s.scale.proseCjk }} 汉字</b><span class="grow"></span>
        <button @click="rescan" :disabled="busy"><RefreshCw />重新扫描</button>
      </div>
      <div class="estimation">
        <b>本地估算绿色占比</b>
        <div class="comparison">
          <button v-for="(entry, key) in estimateModes" :key="key" :aria-pressed="mode === key"
            @click="workspace.estimateMode = key">
            <small>{{ entry.label }} &lt; {{ entry.threshold.toFixed(2) }}</small>
            <strong>{{ percentage(key) }}</strong>
          </button>
        </div>
        <small>按窗口字符数加权。严格档是本地新增的门槛，不能代替网页检测。</small>
        <p v-if="target.v.score?.shares">网页实测人工特征 {{ target.v.score.shares.human.toFixed(2) }}%</p>
        <details v-if="estimates.length">
          <summary>查看估算窗口（{{ estimates.length }}）</summary>
          <div class="chips">
            <button v-for="(win,i) in estimates" :key="i" @click="$emit('locate',win.range)"
              :class="win.score < cutoff ? 'green' : 'yellow'">
              窗 {{ i+1 }} · {{ win.score.toFixed(3) }}
            </button>
          </div>
        </details>
      </div>
      <section class="run-record" v-if="h">
        <b>{{ recordedTemplate(h) }}</b>
        <small>{{ genreName[h.genre] }} · {{ h.model }} · {{ h.mdMode === 'strip' ? '纯文本' : '保留格式' }}</small>
        <template v-if="h.prompt">
          <small v-if="h.segmented">改写强度 {{ h.segmented.strength }} / 10 · {{ h.segmented.label }}<template v-if="h.segmented.safeFallback"> · 单段改动上限 {{ h.segmented.limit }}%</template></small>
          <small v-else-if="levels[h.intensity - 1]">改写程度 {{ levels[h.intensity - 1].label }} · {{ h.compact ? '中英文紧排' : '保留模型空格' }}</small>
          <small v-if="h.segmented?.checks">{{h.segmented.checks.free?'自由改写 · ':''}}数值检查{{h.segmented.checks.numbers?'开启':'关闭'}} · AI 语义核对{{h.segmented.checks.semantic?'开启':'关闭'}}</small>
          <section class="level-report" v-if="review">
            <div class="inline"><b>{{ review.unit }}</b><span class="grow"></span><b>正文改动 {{ review.ratio == null ? '—' : review.ratio + '%' }}</b></div>
            <p>句数 {{ review.beforeCount }} → {{ review.afterCount }}<template v-if="!review.unaligned"> · {{ review.units }} 段中 {{ review.unchanged }} 段文字未改</template></p>
            <p v-if="h.segmented">改动超出上限，自动保留 {{ h.segmented.limited?.length || 0 }} 段。跳过非中文 {{ h.segmented.skipped || 0 }} 段。<template v-if="h.segmented.labels">原样保留 {{ h.segmented.labels }} 个短标签。</template></p>
            <template v-else-if="h.focus?.total">
              <p>重点段 {{ h.focus.total }} 段<span v-if="h.focus.calls"> · 补改 {{ h.focus.retried }} 段，采用 {{ h.focus.accepted }} 段 · 追加 {{ h.focus.calls }} 次请求</span></p>
              <p v-if="h.focus.repaired">补改修复了 {{ h.focus.repaired }} 段首轮校验错误。</p>
              <p v-if="h.focus.failed" class="level-note">生成时有 {{ h.focus.failed }} 段补改请求或校验失败。</p>
              <details v-if="h.focus.minor.length">
                <summary v-if="h.focus.criteria" class="level-note">{{ h.focus.minor.length }} 个重点段仍接近原文，点击定位</summary>
                <summary v-else class="level-note">{{ h.focus.minor.length }} 个重点段改动不足 {{ minorEditPercent }}%，点击定位</summary>
                <div class="chips">
                  <button v-for="item in h.focus.minor" :key="item.paragraph" @click="$emit('locate', item.range)">
                    第 {{ item.paragraph }} 段<template v-if="h.focus.criteria"> · 改动 {{ item.change }}%<template v-if="item.retained != null"> · 按序保留 {{ item.retained }}%</template></template>
                  </button>
                </div>
              </details>
              <small v-if="h.focus.criteria">筛选改动不足 {{ h.focus.criteria.change }}% 的重点段，以及原文至少 {{ h.focus.criteria.minHan }} 个汉字且有 {{ h.focus.criteria.retained }}% 以上仍按原顺序出现的重点段。仅衡量文字相似程度。</small>
              <small v-else>重点段依据原文的操作、条件和结果识别。{{ minorEditPercent }}% 用于筛选文字变化较少的段落，不能预测网页检测结果。</small>
            </template>
            <p v-else-if="review.direction === '按需改动'">按需改动，正文改动比例仅供参考。</p>
            <p v-else>本档{{ review.guide }}，{{ review.direction }}。</p>
            <details v-if="h.decisions?.length">
              <summary>已处理 {{ h.decisions.length }} 条段落提示</summary>
              <p v-for="d in h.decisions" :key="d.paragraph">第 {{ d.paragraph }} 段 · {{ d.action === 'keep' ? '保留原文' : d.action === 'accept' ? '采用改写' : '使用修订稿' }}</p>
            </details>
            <p v-for="note in review.notes" :key="note" class="level-note">{{ note }}</p>
            <small>增删字数之和除以改前改后总字数，忽略空白、标点和保护标记。仅统计本次处理的内容。</small>
          </section>
          <details v-if="timing" class="timing">
            <summary>改写耗时 {{ seconds(timing.elapsedMs) }} · {{ timing.requests.length }} 次请求 · {{h.segmented?(timing.concurrency===1?'顺序改写 · 1 路':'最多 '+timing.concurrency+' 路并发'):'最多 '+timing.concurrency+' 批并行'}}</summary>
            <small>首字从请求发出算起。总耗时包含等待、生成和补改，并行请求的耗时会重叠。</small>
            <small v-if="timing.disableThinking">本次已请求关闭思考模式，以渠道实际执行为准。</small>
            <div class="time-row"><b>批次 / 阶段</b><b>首字</b><b>耗时</b><b>输出</b></div>
            <div v-for="(r,i) in timing.requests" :key="i" class="time-row">
              <span>{{ r.batch }} · {{ stageNames[r.stage] }}<small v-if="r.channelName">{{r.channelName}} · 排队 {{seconds(r.waitMs)}}</small><small v-if="r.reasoning || r.reasoningTokens">有思考输出</small></span>
              <span>{{ seconds(r.firstTextMs) }}</span><span>{{ seconds(r.elapsedMs) }}</span>
              <span>{{ r.failed ? '失败' : r.outputTokens != null ? r.outputTokens + ' token' : r.characters + ' 字符' }}</span>
            </div>
            <OutputSpeed v-if="timing.speed" average :speed="timing.speed"/>
            <small>输出 token 按渠道返回的用量显示，可能包含思考。缺少用量时按正文估算，速度会标注「约」。{{h.revisedFrom?'这里显示原改写任务的统计。':''}}</small>
          </details>
          <details v-if="h.outline" class="outline-log">
            <summary>提纲改写 {{ h.outline.planned }} 段 · 直接改写 {{ h.outline.direct }} 段</summary>
            <small>以下是模型整理的材料，请结合原文核实。直接改写的段落会显示未采用提纲的原因。</small>
            <div v-for="(batch,i) in h.outline.batches" :key="batch.start">
              <b>第 {{ i+1 }} 批</b><span v-if="batch.tone"> · {{ batch.tone }}</span>
              <p v-for="(row,j) in batch.rows" :key="j">第 {{ batch.start+j }} 段 · {{ row.reason || row.role }}
                <span v-if="row.facts">{{ row.facts.join(' / ') }}</span>
              </p>
            </div>
          </details>
          <small v-if="h.reportScope">按原文 PDF 改写 · 绿色片段已保留，结果需单独检测</small>
          <small v-if="h.segmented?.assistance">AI 辅助分段 · {{h.segmented.assistance.model}} · 通用渠道额外请求 {{advisorRequests}} 次 · 标记 {{h.segmented.assistance.terms.length}} 条原文表述</small>
          <small v-if="h.segmented?.assistance?.review?.repair">通用模型兜底 {{h.segmented.assistance.review.repair.attempted}} 段 · 采用 {{h.segmented.assistance.review.repair.accepted.length}} 段</small>
          <small v-if="h.segmented?.assistance?.thinkingLevel">通用渠道思考设置 · {{thinkingLabels[h.segmented.assistance.thinkingLevel]}}（以服务端实际执行为准）</small>
          <small v-if="h.selection">仅改选区 · 其余文字已逐字核对</small>
          <small>{{ h.mode === 'markdown' ? '分批处理 · 共 ' + h.prompt.instructions.length + ' 次请求（含重试）' : '整篇处理' }} · 温度 {{ h.temperature ?? '服务默认' }} · 输出上限 {{ h.maxTokens ?? '服务默认' }}</small>
          <details>
            <summary>查看实际发送的提示词</summary>
            <select v-if="h.prompt.instructions.length" v-model="requestIndex" aria-label="选择请求">
              <option v-for="(_,i) in h.prompt.instructions" :key="i" :value="i">第 {{ i + 1 }} 次请求{{ h.prompt.stages?.[i] ? ' · ' + stageNames[h.prompt.stages[i]] : '' }}</option>
            </select>
            <pre class="preview">{{ system || (h.segmented ? '仅发送当前段正文，无系统提示词。' : '') }}</pre>
          </details>
          <b>成稿核对</b>
          <div v-for="item in h.checks" :key="item.title" class="check">
            <span>{{ item.title }}</span>
            <span>{{ item.detail }}</span>
            <small :class="item.passed === false ? 'yellow' : item.passed ? 'green' : ''">{{ item.passed === false ? '需查看' : item.passed ? '符合' : '待确认' }}</small>
          </div>
          <small>只核对可量化的项目。文字质量和内容准确性需要人工判断。</small>
        </template>
        <p v-else>旧版本只保存了模板选择，无法还原当时发送的完整提示词。</p>
      </section>
      <div class="metrics">
        <div v-for="[key,value] in [['逗句比',s.cadence.cp],['字 / 句号',s.cadence.perPeriod],['超过 90 字',s.cadence.walls + ' 句'],['短分句',s.cadence.choppy],['口语词 / 百字',s.lexicon.wDensity],['教程套语',s.lexicon.tcCore]]" :key="key">
          <small>{{ key }}</small><b>{{ value }}</b>
        </div>
      </div>
      <details v-if="longClauses.length">
        <summary>查看超过 {{ limit }} 字的分句（{{ limit === 18 ? s.cadence.longClauseCount : s.cadence.over24 }} 处）</summary>
        <button class="clause" v-for="item in longClauses" :key="item.range[0]" @click="$emit('locate',item.range)">
          <small>{{ item.len }} 字</small>{{ item.excerpt }}
        </button>
      </details>
      <div><b>正文风格分段</b><p>这组分段按正文汉字统计，颜色表示风格规则命中数量。点击定位原文。</p></div>
      <div class="chips">
        <button v-for="win in s.windows" :key="win.order" :class="win.level" :title="win.flags.join('、') || '未触发规则'" @click="$emit('locate', win.range)">
          第 {{ win.order }} 段 · {{ win.len }} 字
        </button>
        <small v-if="!s.windows.length">没有可分析的中文段落</small>
      </div>
      <div v-for="(name,k) in labels" :key="k" class="chips">
        <b>{{ name }}</b>
        <small v-if="!s.lexicon[k].length">无</small>
        <span v-for="hit in s.lexicon[k]" :key="hit.word">{{ hit.word }} × {{ hit.n }}</span>
      </div>
      <div class="chips"><b>高频短语</b><span v-for="hit in s.rep60" :key="hit.word">{{ hit.word }} × {{ hit.n }}</span></div>
      <small>标题 {{ s.structure.headings }} · 代码块 {{ s.structure.codeBlocks }} · 图片 {{ s.structure.images }} · 表格行 {{ s.structure.tableRows }} · 加粗 {{ s.structure.boldPairs }}</small>
    </div>
  </Modal>
</template>
<style scoped>
.timing { font-variant-numeric:tabular-nums; }
.timing small { display:block; }
.time-row { display:grid; grid-template-columns:1.2fr 1fr 1fr 1fr; font-size:12px; gap:4px; padding:6px 0; border-bottom:1px solid var(--line); }
.time-row b,.time-row small { font-size:12px; }
.outline-log { font-size:13px; overflow-wrap:anywhere; }
.outline-log > div { margin-block:8px; padding:10px; background:var(--bg); border-radius:8px; }
.outline-log p span { display:block; color:var(--text); padding-left:1em; }
.level-report { padding:12px 14px; background:#f4f8f7; border-radius:10px; }
.level-report b { color:#096c5d; }
.level-report .level-note { color:#905307; }
.level-report small { display:block; margin-top:6px; }
.estimation { display:grid; gap:8px; border-bottom:1px solid var(--line); padding-bottom:15px; }
.comparison { display:grid; grid-template-columns:1fr 1fr; gap:9px; }
.comparison button { flex-direction:column; align-items:flex-start; gap:2px; padding:9px 12px; border:1px solid var(--line); background:var(--bg); }
.comparison strong { font-size:20px; font-variant-numeric:tabular-nums; }
.comparison [aria-pressed=true] { background:var(--faint); color:#007362; border-color:#64bcae; }
.comparison [aria-pressed=true] small { color:#246f63; }
.estimation .chips { margin-top:8px; max-height:170px; overflow:auto; }
@media(max-width:400px){.comparison button { padding:7px; } .comparison small { font-size:12px; }}
.run-record { display:grid; gap:8px; min-width:0; padding-bottom:14px; border-bottom:1px solid var(--line); }
.check { display:grid; grid-template-columns:1.1fr 1.6fr auto; gap:5px; font-size:13px; align-items:start; }
.check small { padding:1px 6px; border-radius:4px; white-space:nowrap; }
.preview { padding:10px; margin-top:8px; background:var(--bg); max-height:35vh; font-size:13px; }
.clause { padding:6px 2px; text-align:left; white-space:normal; }
.clause small { flex:none; }
</style>
