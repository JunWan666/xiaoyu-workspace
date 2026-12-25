<script setup>
import { computed,ref } from 'vue';
import { Cpu, Plus, X, CircleHelp } from 'lucide-vue-next';
import { segmentLevels, levels } from '../../../shared/rewrite.js';

const { workspace:w } = defineProps({ workspace: Object });
const strength = computed({get:()=>w.segmented ? w.segmentStrength : w.intensity,set:value=>{if(w.segmented) w.segmentStrength=value; else w.intensity=value;}});
const steps = computed(()=>w.segmented ? segmentLevels : levels);
const current=computed(()=>steps.value[strength.value-1]);
const help=ref(false);
function description(step){
  if(!w.segmented)return step.instruction;
  if(w.segmentChecks.free)return '自由改写只调整生成参数，每段生成一次，不检查数值和语义。';
  const index=segmentLevels.indexOf(step);
  const text=index<3?'尽量沿用原句，轻微调整措辞。':index<6?'在保留原意的基础上，调整用词和句式。':
    '尝试更大幅度的改述。较长片段改动不足或校验失败时，可能再试一次。';
  return text+(w.segmentSafeFallback?'单段改动超过 '+step.limit+'% 时保留原文。':'');
}
const stepHint=(step,i)=>'第 '+(i+1)+' 档 · '+step.label+'。'+description(step);
</script>

<template>
  <div class="settings" role="group" aria-label="改写工具">
    <div v-if="w.channel" class="choice" aria-label="改写并发状态"
      :title="'全部渠道合计占用 / 总容量。共 '+(w.load?.articles?.total??'—')+' 篇处理中，其中 API '+(w.load?.articles?.api??'—')+' 篇。'+(w.segmented?'当前创作每篇最多 '+w.creationSlots+' 路，可在设置 → 编辑器中调整。':'')">
      <Cpu class="cpu"/><b>改写渠道</b>
      <span class="selected">{{ w.channel.members.length }} 台 · {{ w.load?.rewrite?.active ?? '—' }}/{{w.load?.rewrite?.capacity ?? w.channel.slots}} 路</span>
      <small v-if="w.load?.rewrite?.waiting">等待 {{w.load.rewrite.waiting}}</small>
    </div>
    <small v-else-if="w.remoteDesk">请在工作台本机添加改写渠道</small>
    <button v-else class="secondary" :disabled="w.busy" @click="$router.push('/channels')"><Plus/>添加改写渠道</button>

    <div class="intensity" @keydown.esc="help=false">
      <button type="button" class="strength-summary" aria-label="改写强度说明" :aria-expanded="help"
        aria-controls="strength-help" @click="help=!help" @blur="help=false">
        <span>改写强度<CircleHelp aria-hidden="true"/></span>
        <strong>{{strength}} 档 · {{current.label}}</strong>
      </button>
      <div id="strength-help" class="strength-help" v-show="help" @mousedown.prevent>
        <b>{{strength}} 档 · {{current.label}}</b>
        <p>{{description(current)}}</p>
        <small>向左调，尽量保留原句。向右调，尝试更多不同的表达。点击刻度或拖动滑块即可切换。</small>
      </div>
      <div class="scale" :style="{ '--steps': steps.length, '--fill': ((strength - 1) * 100 / (steps.length - 1)) + '%' }">
        <div class="rail" aria-hidden="true"></div>
        <input :key="steps.length" id="rewrite-intensity" type="range" v-model.number="strength" min="1" :max="steps.length" step="1"
          :aria-label="w.segmented ? '改写强度' : '改写程度'" :aria-valuetext="w.segmented ? strength + ' 档 ' + current.label : current.label" :disabled="w.busy"
          aria-describedby="strength-help" :title="stepHint(current,strength-1)">
        <button v-for="(step, index) in steps" :key="step.label" type="button" class="tick"
          tabindex="-1" :disabled="w.busy" :aria-pressed="strength === index + 1"
          :class="{ passed: index + 1 < strength }" :title="stepHint(step,index)"
          :aria-label="w.segmented ? (index+1) + ' 档 ' + step.label : step.label"
          @click="strength = index + 1">
          <span>{{ w.segmented ? index+1 : step.label }}</span>
        </button>
      </div>
    </div>
    <div class="instructions">
      <label for="instructions" class="field-name">附加要求</label>
      <textarea id="instructions" v-model="w.extra" :disabled="w.busy" rows="1" placeholder="可选，保留术语"></textarea>
      <button v-if="w.extra" :disabled="w.busy" class="icon" aria-label="清空附加要求" title="清空附加要求" @click="w.extra = ''"><X /></button>
    </div>
  </div>
</template>

<style scoped>
.settings {
  flex:1; min-width:0; display:grid; align-items:center; gap:10px;
  grid-template-columns:minmax(190px,1fr) minmax(274px,1.45fr) minmax(188px,1.16fr);
}
.choice,.instructions {
  min-width:0; display:flex; align-items:center; gap:8px;
  background:#fff; border:1px solid #d9e3e5; border-radius:9px;
  min-height:42px; padding:0 12px;
}
.choice { color:#096e61;background:#f4fcf9;border-color:#d2e9e3;white-space:nowrap; }
.choice small{color:#95641a;font-size:12px;}
.field-name,.choice svg { font-size:13px; color:#647783; white-space:nowrap; }
.selected { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1; }
.choice svg { width:15px; }
.choice .cpu { width:17px; color:var(--accent); }

.instructions { position:relative; padding-right:5px; }
.instructions textarea {
  min-width:0; width:100%; resize:none; line-height:22px; height:40px;
  border:0; outline:none; background:transparent; padding:9px 0; scrollbar-width:thin;
}
.instructions textarea::placeholder { color:#81919c; }
.instructions:has(textarea:focus) { z-index:5; justify-content:space-between; }
.instructions textarea:focus {
  position:absolute; left:-1px; top:-1px; width:calc(100% + 2px);
  height:110px; max-height:35vh; padding:9px 35px 9px 12px;
  border-radius:9px; border:1px solid var(--accent);
  background:white; box-shadow:0 6px 20px #143e3b20;
}
.instructions:has(textarea:focus) button { position:relative; }

.instructions button { padding:3px; min-width:26px; }
.intensity {
  display:flex; align-items:center; gap:8px; min-width:0; height:48px; padding:0 9px 0 12px;
  border:1px solid #d9e3e5; background:#fff; border-radius:9px;
}
.intensity { position:relative }
.strength-summary { flex:none;display:grid;align-content:center;justify-items:start;gap:0;min-width:72px;
  font-size:12px;line-height:18px;padding:2px 3px;border:0;border-radius:6px;color:#516875 }
.strength-summary span { display:flex;align-items:center;gap:5px }
.strength-summary svg { width:14px;height:14px }
.strength-summary strong { color:#007563;font-size:13px;font-weight:650;font-variant-numeric:tabular-nums }
.strength-summary[aria-expanded=true]{background:var(--faint)}
.strength-help { position:absolute;z-index:8;top:calc(100% + 7px);left:0;width:min(322px,100%);padding:14px 16px;
  background:white;border:1px solid #d5e5e3;border-radius:12px;box-shadow:0 6px 25px #19394320;font-size:13px;line-height:1.7 }
.strength-help b{color:#057764}.strength-help p{margin:4px 0 8px}.strength-help small{display:block;color:#546a75;
  border-top:1px solid var(--line);padding-top:8px;font-size:12px}
.intensity:focus-within { border-color:var(--accent); box-shadow:0 0 0 3px #07867510; }
.scale {
  --inset:calc(50% / var(--steps));
  --radius:8px;
  position:relative; flex:1; display:grid; grid-template-columns:repeat(var(--steps),minmax(0,1fr));
  min-width:0; height:44px; align-items:end; isolation:isolate;
}
.rail {
  position:absolute; inset-inline:var(--inset); top:10px; height:4px; border-radius:4px;
  background:linear-gradient(90deg,#0b9682,var(--accent) var(--fill),#d9e5e5 var(--fill));
}
/* 刻度和名称共用一列。原生滑块的有效行程扣除两端各半个滑块的宽度。 */
.scale input {
  position:absolute; top:0; left:calc(var(--inset) - var(--radius)); z-index:2;
  width:calc(100% - 2 * var(--inset) + 2 * var(--radius)); height:24px;
  margin:0; padding:0; border:0; appearance:none; background:transparent; cursor:pointer;
}
.scale input:disabled { cursor:default; }
.scale input:focus-visible { outline:2px solid #71c7b6; outline-offset:1px; border-radius:8px; }
.scale input::-webkit-slider-runnable-track { height:4px; background:transparent; }
.scale input::-moz-range-track { height:4px; background:transparent; }
.scale input::-webkit-slider-thumb {
  appearance:none; box-sizing:border-box; width:16px; height:16px; margin-top:-6px;
  border:3px solid var(--accent); border-radius:50%; background:#fff; box-shadow:0 1px 4px #114c4033;
}
.scale input::-moz-range-thumb {
  box-sizing:border-box; width:16px; height:16px; border:3px solid var(--accent);
  border-radius:50%; background:#fff; box-shadow:0 1px 4px #114c4033;
}
.scale .tick {
  position:relative; min-width:0; min-height:0; height:21px; padding:0; border:none;
  font-size:12px; line-height:18px; color:#576b78; border-radius:5px;
}
.tick::before {
  content:""; position:absolute; left:50%; top:-11px; transform:translate(-50%,-50%);
  width:7px; height:7px; background:#fff; border:2px solid #a5bbbe; border-radius:50%;
  box-sizing:border-box;
}
.tick.passed::before { background:var(--accent); border-color:var(--accent); }
.tick[aria-pressed="true"]::before { visibility:hidden; }
.scale .tick[aria-pressed="true"] { color:#006e5e; font-weight:700; }
.tick[aria-pressed="true"] span { background:#def5ee; border-radius:5px; padding-inline:4px; }
.scale .tick:disabled { opacity:.75; }
.scale .tick[aria-pressed="true"]:disabled { opacity:1; }
@media(max-width:1530px) {
  .cpu { display:none; }
  .settings { gap:8px; }
  .intensity { padding-inline:9px; gap:8px; }
}
@media(max-width:1330px) { .settings { flex-basis:100%; } .cpu { display:block; } }
@media(max-width:850px) {
  .settings { grid-template-columns:minmax(0,1fr) minmax(0,1.5fr); gap:7px; }
  .intensity { grid-column:2 / -1; }
  .instructions { grid-column:1 / -1; }
  .cpu { display:none; }
  .choice,.instructions { gap:6px; padding-inline:9px; font-size:13px; }
  .instructions { padding-right:3px; }
}
@media(max-width:600px) {
  .settings { grid-template-columns:minmax(0,1fr); }
  .intensity,.instructions { grid-column:1 / -1; }
  .choice,.instructions { min-height:36px; }
  .instructions textarea:not(:focus) { height:34px; padding-block:6px; }
  .field-name { font-size:12px; }
}
</style>
