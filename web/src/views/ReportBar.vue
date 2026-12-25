<script setup>
import { ref, watch, toRef } from 'vue';
import { ChevronDown, X } from 'lucide-vue-next';
import { reportBand } from '../../../shared/detection-report.js';

const props = defineProps({workspace:Object,readOnly:Boolean});
const emit = defineEmits(['jump']);
const w = toRef(props,'workspace');
const expanded = ref(false);
const labels = { human:'人工', suspect:'疑似 AI', ai:'AI' };
watch(() => w.value.report?.id, () => { expanded.value = false; });
</script>

<template>
  <div class="report-bar" v-if="w.report">
    <div class="summary">
      <button class="expand" :aria-expanded="expanded" @click="expanded = !expanded" title="展开片段分数">
        {{ w.report.segments.length }} 个片段 <ChevronDown :class="{open:expanded}" />
      </button>
      <span v-for="(label,key) in labels" :key="key" :class="key">{{ label }} {{ w.report.shares[key].toFixed(2) }}%</span>
      <template v-if="!readOnly">
        <label><input type="checkbox" v-model="w.reportOnly" :disabled="w.busy">仅改黄红</label>
        <button class="icon" title="移除报告，恢复普通改写" aria-label="移除报告" @click="w.removeReport" :disabled="w.busy"><X /></button>
      </template>
    </div>
    <div v-if="expanded" class="fragments" role="group" aria-label="报告片段定位">
      <button v-for="(s,i) in w.report.segments" :key="i" :class="reportBand(s.score)"
        @click="emit('jump',i)" :title="'定位第 ' + (i+1) + ' 段 · ' + s.chars + ' 字符'">
        {{ i+1 }} · {{ labels[reportBand(s.score)] }} {{ s.score.toFixed(4) }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.report-bar { border-bottom:1px solid var(--line); background:#fbfdfd; padding:7px 14px; font-size:12px; font-variant-numeric:tabular-nums; }
.summary,.fragments,.summary label { display:flex; align-items:center; flex-wrap:wrap; gap:6px; }
.summary label { cursor:pointer; white-space:nowrap; margin-left:auto; gap:4px; color:var(--text); }
.summary input { margin:0; accent-color:var(--accent); }
.summary span { padding:2px 6px; border-radius:5px; white-space:nowrap; }
.report-bar button { min-height:26px; padding:3px 6px; font-size:12px; border-radius:6px; }
.report-bar button:hover { border-color:currentColor; }
.report-bar button.icon { min-width:24px; padding:3px; }
.report-bar svg { width:14px; height:14px; }
.expand { gap:3px; font-weight:600; }
.open { transform:rotate(180deg); }
.fragments { margin-top:6px; padding:3px; max-height:105px; overflow:auto; }
.human { background:#e1f5ec; color:#08654f; }
.suspect { background:#fff1d0; color:#885305; }
.ai { background:#fee6e4; color:#b43736; }
@media(max-width:1200px){ .report-bar { padding:5px 9px; } .summary { gap:4px; } }
</style>
