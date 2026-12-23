<script setup>
import { computed, ref, watch } from 'vue';
import { ArrowRight } from 'lucide-vue-next';
import Modal from '../Modal.vue';
import { api } from '../api.js';
import { scoreBand, validShares, percentKeys } from '../../../shared/text.js';
import { bandClass, versionName, notify } from '../ui.js';
const { workspace: w } = defineProps({ workspace: Object });
const emit = defineEmits(['close']);
const compare = w.modal === 'compare';
const from = ref(w.source.id), to = ref(w.result?.id || w.source.id);
const rows = ref(null), score = ref(''), saving = ref(false);
const version = computed(() => w.versions.find(v => v.id === to.value));
const blank = () => ({ human: '', suspect: '', ai: '' });
const shares = ref(blank());
const labels = { human: '人工特征', suspect: '疑似 AI', ai: 'AI 特征' };
// 手动记录保留优先级，缺少占比时可直接使用该版 PDF 的统计。
const sharesFor = v => v?.score?.shares ?? v?.report?.shares;
const parent = computed(() => w.versions.find(v => v.id === version.value.parentId));
const hasShares = computed(() => percentKeys.some(k => shares.value[k] !== ''));
const total = computed(() => percentKeys.reduce((v,k) => v + Number(shares.value[k]), 0));
const valid = computed(() => (!hasShares.value || validShares(shares.value)) && (score.value !== '' || hasShares.value));
function difference(k) {
  const value = shares.value[k] - sharesFor(parent.value)[k];
  return (value > 0 ? '+' : '') + value.toFixed(2);
}
const band = computed(() => score.value === '' ? '' : scoreBand(score.value));
const scored = computed(() => w.versions.map((v,i) => ({ i, score: v.score?.aigc })).filter(v => v.score != null));
const points = computed(() => scored.value.map(p => [12 + 376 * p.i / Math.max(1,w.versions.length - 1), 100 - 90 * p.score]));
watch([from,to], async ([a,b], _, cleanup) => {
  if (!compare) {
    score.value = version.value.score?.aigc ?? '';
    shares.value = { ...blank(), ...sharesFor(version.value) };
    return;
  }
  let active = true;
  cleanup(() => { active = false; });
  rows.value = null;
  const r = await api.diff(w.doc.id,a,b);
  if (active) rows.value = r.rows;
}, { immediate:true });
async function save(clear = false) {
  if (!clear && !valid.value) return;
  saving.value = true;
  const v = version.value;
  try {
    v.score = await api.score(w.doc.id,v.id,{
      aigc: clear || score.value === '' ? null : score.value,
      shares: clear || !hasShares.value ? null : shares.value,
    });
    notify(clear ? '已清除分数' : '已保存 ' + w.number(v) + ' 的检测记录');
    emit('close');
  } finally { saving.value = false; }
}
</script>
<template>
  <Modal :title="compare ? '版本对比' : '检测记录'" :busy="saving" @close="emit('close')">
    <div class="fields">
      <div class="inline">
        <template v-if="compare">
          <select aria-label="对比起点" v-model="from"><option v-for="v in w.versions" :key="v.id" :value="v.id">{{ w.number(v) }} {{ versionName(v) }}</option></select>
          <ArrowRight />
        </template>
        <select aria-label="选择版本" v-model="to" :disabled="saving"><option v-for="v in w.versions" :key="v.id" :value="v.id">{{ w.number(v) }} {{ versionName(v) }}</option></select>
      </div>
      <template v-if="compare">
        <small v-if="rows">删除 {{ rows.filter(r=>r.t==='del').length }} 段 · 新增 {{ rows.filter(r=>r.t==='add').length }} 段 · 相同 {{ rows.filter(r=>r.t==='same').length }} 段</small>
        <div class="diff" v-if="rows"><div v-for="(r,i) in rows" :key="i" :class="r.t">{{ r.t === 'add' ? '＋ ' : r.t === 'del' ? '− ' : '' }}{{ r.text }}</div></div>
      </template>
      <template v-else>
        <form id="score" @submit.prevent="save()">
          <b>网页报告占比（%）</b>
          <small v-if="version.report && !version.score?.shares">占比来自当前版本的 PDF，单独的 AIGC 分数仍可手动填写。</small>
          <div class="shares">
            <label v-for="k in percentKeys" :key="k">{{ labels[k] }}
              <input type="number" :required="hasShares" v-model.number="shares[k]" min="0" max="100" step="0.01" placeholder="0.00">
              <small v-if="sharesFor(parent) && validShares(shares)">{{ difference(k) }} 个百分点</small>
            </label>
          </div>
          <small v-if="hasShares" :class="{red: !validShares(shares)}">合计 {{ total.toFixed(2) }}%{{ validShares(shares) ? (sharesFor(parent) ? ' · 对比 ' + w.number(parent) : '') : '，请填写三项，合计约 100%' }}</small>
          <small v-else>按报告中的环形图填写三项，或只记录下方的单个分数。</small>
          <label>单独的 AIGC 分数（0 到 1，可选）
            <div class="inline"><input v-model.number="score" type="number" min="0" max="1" step="0.0001" placeholder="如 0.4250"><b v-if="band" :class="bandClass(band)">{{ band }}档</b></div>
          </label>
        </form>
        <div class="summary" v-if="w.versions.some(v => sharesFor(v))">
          <b>各版本网页报告</b>
          <button v-for="v in w.versions.filter(v => sharesFor(v))" :key="v.id" @click="to = v.id">
            {{ w.number(v) }}
            <span v-for="k in percentKeys" :key="k" :class="k === 'human' ? 'green' : k === 'ai' ? 'red' : 'yellow'">{{ labels[k] }} {{ sharesFor(v)[k] }}%</span>
          </button>
        </div>
        <b v-if="points.length">各版本单独分数</b>
        <svg class="chart" v-if="points.length" viewBox="0 0 400 110" role="img" aria-label="按版本排序的手动分数">
          <path d="M12 11H388" stroke="#d55b56" stroke-dasharray="5 4"/><path d="M12 55H388" stroke="#dfa142" stroke-dasharray="5 4"/>
          <polyline :points="points.join(' ')" stroke="#0b9682" stroke-width="2" fill="none"/>
          <circle v-for="([x,y],i) in points" :key="i" :cx="x" :cy="y" r="4" fill="#0b9682"/>
        </svg>
        <div v-if="points.length" class="chips"><button v-for="v in w.versions" :key="v.id" @click="to = v.id" :class="bandClass(v.score?.band)">{{ w.number(v) }} · {{ v.score?.aigc ?? '未录入' }}</button></div>
        <small v-if="points.length">单独分数低于 0.5 为绿档，达到 0.99 为红档，其余为黄档。</small>
      </template>
    </div>
    <footer v-if="!compare">
      <button v-if="version.score" :disabled="saving" @click="save(true)">清除分数</button>
      <button class="primary" :disabled="saving || !valid" form="score">保存分数</button>
    </footer>
  </Modal>
</template>
<style scoped>
#score { display:grid; gap:10px; }
.shares { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:10px; }
.summary button { white-space:normal; flex-wrap:wrap; justify-content:flex-start; padding:5px 0; font-size:13px; }
.summary span { border-radius:4px; padding:1px 5px; }
</style>
