<script setup>
import { computed, reactive, ref, onMounted, onUnmounted, nextTick, watch } from 'vue';
import { X, RotateCcw, Check, SlidersHorizontal, ShieldCheck, BookOpen, FileText } from 'lucide-vue-next';
import { formatRules, resetFormatRules } from '../../../shared/format-options.js';
import { plainText } from '../../../shared/text.js';
import { segmentLevels, levels, ratioGuide, tutorialRebuild, supportsOutline, batchLimit, isDeepSeek } from '../../../shared/rewrite.js';
import RewriteRules from './RewriteRules.vue';
import WritingOptions from './WritingOptions.vue';
import SwitchSetting from './SwitchSetting.vue';
import { writingTypes,writingOptions } from '../../../shared/writing-options.js';
import {selectedThinking,thinkingLevels,thinkingLabels} from '../../../shared/thinking.js';

const props=defineProps({workspace:Object, articleGenre:String, draft:Object});
const emit=defineEmits(['close']);
const w=props.workspace;
const dialog=ref(), active=ref('type');
const profile=computed(()=>writingTypes[props.articleGenre]||writingTypes.article);
const tabs=computed(()=>[
  ['type',profile.value.tab,profile.value.format ? ShieldCheck : props.articleGenre==='novel'?BookOpen:FileText],
  ['general','改写参数',SlidersHorizontal],
]);
// 两页共用一份草稿，只有保存时才更新工作台。
const options=reactive({
  segmentEnabled:w.segmentEnabled, preset:w.preset, strip:w.strip,
  segmentFixedPrompt:w.segmentFixedPrompt,
  segmentSafeFallback:w.segmentSafeFallback,
  segmentAssist:w.segmentAssist, segmentChannel:w.segmentChannel,
  segmentChecks:{...w.segmentChecks},
  generalThinking:{...w.generalThinking},
  concurrency:w.concurrency, disableThinking:w.disableThinking, retryLight:w.retryLight,
  outlineFirst:w.outlineFirst,
  rules:formatRules(w.rules), writing:writingOptions(w.writing),
});
// 收起时只暂存有改动的项，避免覆盖切换模型等操作带来的新值。
const original=JSON.parse(JSON.stringify(options));
Object.assign(options,props.draft);
if(w.format!=='auto' || props.articleGenre==='html' || w.report && w.reportOnly)options.strip=false;
function pendingChanges(){
  const entries=Object.entries(options).filter(([key,value])=>JSON.stringify(value)!==JSON.stringify(original[key]));
  return entries.length ? Object.fromEntries(entries) : null;
}
defineExpose({pendingChanges});
const genre=computed(()=>props.articleGenre);
watch(()=>[w.genre,w.format,props.articleGenre],()=>{
  if(w.format!=='auto' || genre.value==='html')options.strip=false;
  active.value='type';
  nextTick(()=>{if(dialog.value)dialog.value.querySelector('#type-panel').scrollTop=0;});
});
const level=computed(()=>levels[w.intensity-1]);
const proofreading=computed(()=>w.intensity<=2);
const localOptions=computed(()=>options.segmentEnabled);
const advisor=computed(()=>w.generalChannels.find(c=>c.id===options.segmentChannel));
const needsChannel=computed(()=>localOptions.value && options.segmentAssist && !advisor.value);
const thinking=computed({
  get:()=>selectedThinking(advisor.value,options.generalThinking),
  set:value=>{options.generalThinking[options.segmentChannel]=value;},
});
const eligible=computed(()=>supportsOutline(genre.value,w.intensity,'base',options.strip));
function switchTab(key){
  active.value=key;
  nextTick(()=>dialog.value?.querySelector('[aria-selected="true"]')?.focus({preventScroll:true}));
}
function stepTab(event){
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  event.preventDefault();
  if(event.key==='Home'||event.key==='End')switchTab(event.key==='Home'?'type':'general');
  else {
    const current=event.target?.id==='general-tab'?'general':'type';
    switchTab(current==='general'?'type':'general');
  }
}
function resetFormat(){
  const key=genre.value;
  if(profile.value.format){
    resetFormatRules(options.rules,profile.value.format);
    options.strip=false;
  }else{
    options.writing[key]=writingOptions()[key];
    if(key==='novel')options.preset='base';
  }
  dialog.value.querySelector('#type-panel').scrollTop=0;
}
function save(){
  if(needsChannel.value){switchTab('general');return;}
  Object.assign(w,options);
  emit('close');
}
function onEscape(e){if(e.key==='Escape'){e.preventDefault();emit('close');}}
onMounted(()=>{
  window.addEventListener('keydown',onEscape);
  dialog.value.querySelector('[aria-selected="true"]').focus({preventScroll:true});
});
onUnmounted(()=>window.removeEventListener('keydown',onEscape));
</script>

<template>
  <dialog open ref="dialog" id="rewrite-settings" class="settings-drawer" aria-label="改写设置">
    <header class="drawer-head">
      <h2 id="settings-title">{{profile.name}}设置</h2>
      <button class="icon" aria-label="关闭" @click="emit('close')" title="取消并关闭"><X/></button>
    </header>
    <div role="tablist" class="tabs" aria-label="设置分类" @keydown="stepTab">
      <button v-for="[key,title,icon] of tabs" :key="key" :id="key+'-tab'" role="tab" :aria-selected="active===key"
        :tabindex="active===key?0:-1" :aria-controls="key+'-panel'" @click="switchTab(key)">
        <component :is="icon"/>{{title}}
      </button>
    </div>
    <div v-show="active==='type'" class="drawer-body" id="type-panel" role="tabpanel" aria-labelledby="type-tab">
      <RewriteRules v-if="profile.format" :options="options" :genre="genre" />
      <div v-else class="fields">
        <WritingOptions :options="options" :genre="genre"/>
        <template v-if="genre==='novel'">
          <label v-if="!localOptions">提示词模板
            <select v-model="options.preset" :disabled="proofreading">
              <option v-for="p in w.presets" :key="p.id" :value="p.id">{{ p.id === 'base' ? '自动匹配 · 仓库 01 · 小说' : p.name }}</option>
            </select>
          </label>
          <small v-if="!localOptions && proofreading">轻度和适度使用独立校对规则，已选模板从标准档起生效。</small>
          <small v-if="localOptions">逐段模式使用当前的叙事和对白偏好。关闭逐段改写后可选小说模板。</small>
        </template>
      </div>
    </div>
    <div v-show="active==='general'" class="drawer-body" id="general-panel" role="tabpanel" aria-labelledby="general-tab">
      <div class="fields">
        <div class="outline-option">
          <SwitchSetting v-model="options.segmentEnabled" label="逐段模式"
            description="开启后用十档强度逐段改写。关闭后沿用改写渠道，使用通用五档提示和分批规则。"/>
        </div>
        <div v-if="localOptions" class="outline-option">
          <SwitchSetting v-model="options.segmentChecks.free" label="自由改写"
            description="直接查看模型首轮改写。暂停数值、语义、步骤、长度比例和改动幅度检查，仍保护格式和选区，拦截空白与循环输出。"/>
          <small v-if="options.segmentChecks.free" class="caution">模型可能改错事实、数值和单位。结果会另存为新版本，关闭后恢复下方设置。</small>
          <SwitchSetting :model-value="!options.segmentChecks.free && options.segmentChecks.numbers" label="检查技术数值和单位"
            :disabled="options.segmentChecks.free" @update:model-value="options.segmentChecks.numbers=$event"
            description="发现数字、单位或引导步数变化时保留原文。"/>
        </div>
        <div v-if="localOptions" class="outline-option">
          <SwitchSetting v-model="options.segmentAssist" label="AI 辅助分段"
            :description="options.segmentChecks.free?'通用渠道只建议分段位置，正文由改写渠道生成。':'让通用渠道通读可改写正文，建议切点并标记关键事实。'"/>
          <div class="advisor" v-if="options.segmentAssist">
            <SwitchSetting :model-value="!options.segmentChecks.free && options.segmentChecks.clarify" :label="options.segmentChecks.semantic?'消歧补改与兜底':'改写前消歧'"
              :disabled="options.segmentChecks.free" @update:model-value="options.segmentChecks.clarify=$event"
              :description="options.segmentChecks.free?'自由改写时暂停消歧和兜底。':options.segmentChecks.semantic?'先由改写渠道写初稿。未通过的片段消歧后补改一次，仍有问题时由所选通用模型沿用原分段和改写风格修正。':'通用模型先解释歧义词，再交给改写渠道生成正文。开启语义核对后可自动兜底。'"/>
            <SwitchSetting :model-value="!options.segmentChecks.free && options.segmentChecks.semantic" label="AI 语义核对"
              :disabled="options.segmentChecks.free" @update:model-value="options.segmentChecks.semantic=$event"
              :description="options.segmentChecks.clarify && !options.segmentChecks.free?'对照最初原文核对初稿和补改稿。兜底稿通过本地检查后自动采用。':'对照原文核对改写稿。关闭后跳过语义核对与兜底。'"/>
            <label>分段用的通用渠道
              <select v-model="options.segmentChannel" :disabled="!w.generalChannels.length" aria-label="分段用的通用渠道">
                <option value="" disabled>请选择通用渠道</option>
                <option v-for="c in w.generalChannels" :key="c.id" :value="c.id">{{c.name}} · {{c.model}}</option>
              </select>
            </label>
            <small v-if="!w.generalChannels.length" role="alert">请先在渠道管理中启用一个通用渠道。</small>
            <small v-else-if="needsChannel" role="alert">请选择一个可用的通用渠道后保存。</small>
            <template v-if="advisor">
              <label>思考级别
                <select v-model="thinking" aria-label="思考级别">
                  <option v-for="id in thinkingLevels(advisor.model)" :key="id" :value="id">{{thinkingLabels[id]}}</option>
                </select>
              </label>
              <small>本浏览器按通用渠道保存，分段、语义核对和文章校对共用。实际效果取决于模型服务。</small>
            </template>
            <small>通用渠道{{options.segmentChecks.free || !options.segmentChecks.semantic?'仅在改写前请求一次':options.segmentChecks.clarify?'分段和核对最多请求三次，兜底每 16 段再请求一次，可参考最多 3 段合格改写稿':'每篇最多请求两次，含语义核对'}}，可能产生费用。选区或 PDF 黄红区只发送范围内的正文。</small>
          </div>
        </div>
        <section v-if="localOptions" class="explain">
          <b>改写强度 {{ w.segmentStrength }} 档 · {{ segmentLevels[w.segmentStrength-1].label }}</b>
          <p v-if="options.segmentChecks.free">自由改写时，强度只调整生成参数，每个有效片段生成一次。</p>
          <template v-else>
            <p v-if="options.segmentSafeFallback">单段文字改动超过 {{ segmentLevels[w.segmentStrength-1].limit }}% 时，自动保留原文，段数可在扫描报告查看。比例按文字增删计算，忽略空白和标点。</p>
            <p v-else>关闭幅度回退时，改写通过所选检查后就会采用。开启后超过 {{ segmentLevels[w.segmentStrength-1].limit }}% 的改动会保留原文。</p>
            <p v-if="w.segmentStrength>=7 && !(options.segmentAssist && options.segmentChecks.clarify && options.segmentChecks.semantic)">较长的段落改动不足 {{ segmentLevels[w.segmentStrength-1].retryBelow }}% 或未通过校验时，再用原文生成一次，优先采用通过校验且改动较多的一版。</p>
            <small v-if="options.segmentAssist && options.segmentChecks.clarify && options.segmentChecks.semantic">首轮按所选强度生成。校验失败时，每段最多保守补改一次，可能增加改写用量。</small>
            <small v-else>仅处理中文段落。1–6 档每段一次，7–10 档每段最多两次。强度越高越需要核对细节。</small>
          </template>
          <SwitchSetting v-model="options.segmentFixedPrompt" label="附加改写提示"
            :description="options.segmentFixedPrompt ? '开启后每段额外发送一条通用改写说明。关闭后首轮只发送片段正文，重新生成时仍发送检查要求。' : '已关闭，首轮只发送片段正文。需要重新生成时仍会发送相应检查要求。'"/>
          <SwitchSetting v-if="!options.segmentChecks.free" v-model="options.segmentSafeFallback" label="按幅度保留原文"
            :description="options.segmentSafeFallback ? '开启后超过 '+segmentLevels[w.segmentStrength-1].limit+'% 的改写会保留原文。' : '关闭后不按改动比例退回原文，仍检查技术条件、格式和重复输出。'"/>
        </section>
        <section v-else class="explain">
          <b>{{ level.label }} · {{ level.unit }}</b>
          <p v-for="rule in level.rules" :key="rule">{{ rule }}</p>
          <small v-if="level.maxRatio != null">正文改动比例{{ ratioGuide(level) }}，仅用于改后提醒。</small>
          <small v-else-if="genre === 'tutorial' && !options.strip">重点处理含多项操作、条件或结果的段落，保留自然叙述和简短图注。</small>
          <small v-else>按需要改动，通顺的段落可以原样保留。</small>
          <details>
            <summary>查看五档区别</summary>
            <div class="ladder" v-for="entry in levels" :key="entry.label" :class="{chosen:level.label === entry.label}">
              <b>{{ entry.label }}</b><span>{{ entry.instruction }}</span>
            </div>
          </details>
        </section>
        <label v-if="genre!=='html' && w.format==='auto'">格式处理
          <select v-model="options.strip">
            <option :value="false">保留原格式</option>
            <option :value="true" :disabled="w.report && w.reportOnly">仅改写纯文本，移除图片和代码块</option>
          </select>
        </label>
        <details v-if="options.strip && w.draft">
          <summary>预览将发送的纯文本</summary>
          <pre class="preview">{{ plainText(w.draft) || '没有正文' }}</pre>
        </details>
        <div class="outline-option" v-if="!localOptions && (genre === 'article' || genre === 'tutorial')">
          <label class="inline"><input type="checkbox" v-model="options.outlineFirst" :disabled="!eligible">先提炼事实再改写</label>
          <small v-if="!eligible">仅在深度或极致档且保留原格式时生效。</small>
          <small v-else>每批先整理语气、事实和段落用途，再按提纲成文。增加一次模型请求，可能增加费用。提纲未通过校验的段落会直接改写。</small>
          <small v-if="eligible && options.outlineFirst && genre === 'tutorial'">保留标题、图文和操作顺序。启用时暂停极致档自动补改。</small>
        </div>
        <div v-if="!localOptions && genre === 'tutorial' && !options.strip && !(eligible && options.outlineFirst)">
          <label class="inline"><input type="checkbox" v-model="options.retryLight">极致档自动补改</label>
          <small>重点段改动不足 {{ tutorialRebuild.change }}%，或原文至少 {{ tutorialRebuild.minHan }} 个汉字且按序保留了 {{ tutorialRebuild.retained }}% 以上时，把原文拆成分句交给模型重写。校验失败的重点段也会尝试修复。每批最多追加一次模型请求，可能增加费用。</small>
        </div>
        <div class="performance" v-if="!localOptions">
          <label>批次并发数
            <select v-model="options.concurrency" aria-label="批次并发数">
              <option :value="0">自动 · 当前最多 {{ batchLimit(w.channel?.model) }} 批</option>
              <option v-for="n in 4" :key="n" :value="n">{{ n === 1 ? '1 批 · 串行' : n + ' 批并行' }}</option>
            </select>
          </label>
          <small>仅影响分批改写，结果仍按原文顺序显示。遇到限流或显存紧张时选 1 批。</small>
          <template v-if="isDeepSeek(w.channel?.model)">
            <label class="inline"><input type="checkbox" v-model="options.disableThinking">请求关闭 DeepSeek 思考模式</label>
            <small>可缩短等待时间。兼容渠道可能忽略该参数或不支持它，默认沿用渠道设置。</small>
          </template>
        </div>
      </div>
    </div>

    <footer>
      <button v-if="active==='type'" class="reset" title="恢复本类型预设" @click="resetFormat"><RotateCcw/>恢复预设</button>
      <span class="grow"></span>
      <button class="secondary" @click="emit('close')">取消</button>
      <button class="primary" :disabled="needsChannel && active==='general'" @click="save"><Check/>保存设置</button>
    </footer>
  </dialog>
</template>

<style scoped>
.settings-drawer{position:fixed;z-index:20;inset:var(--drawer-top,0px) 0 0 auto;margin:0;width:var(--settings-width);height:calc(100dvh - var(--drawer-top,0px));max-height:100dvh;max-width:100vw;border-radius:18px 0 0 18px;overflow:hidden;box-shadow:-12px 0 48px #182e3926}
.settings-drawer[open]{display:flex;flex-direction:column}
.drawer-head{display:flex;align-items:center;justify-content:space-between;padding:18px 20px 12px 24px}
.drawer-head h2{font-size:19px;color:#20333c}
.tabs{display:flex;gap:20px;padding:0 24px;border-bottom:1px solid var(--line)}
.tabs button{border:0;border-bottom:2px solid transparent;border-radius:0;gap:7px;min-height:42px;padding:0 4px 7px;color:#5d707c}
.tabs button[aria-selected=true]{color:#007864;border-color:var(--accent);font-weight:650}
.tabs button:hover{background:none;color:var(--accent)}
.drawer-body{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:20px 24px 25px;scrollbar-width:thin}
.drawer-body .fields{padding:0;gap:16px}
.fields small{font-size:12px;line-height:1.65;color:#627682}
.fields label.inline{cursor:pointer;gap:8px}
.fields input[type=checkbox]{width:16px;height:16px;margin:0}
.outline-option:has(.switch-setting){padding:8px 12px}
.fields label:has(input:disabled){cursor:default;color:var(--muted)}
.explain { padding:12px 14px; background:var(--bg); border-radius:9px; }
.performance { display:grid; gap:7px; }
.performance .inline { margin-top:3px; }
.outline-option { padding:10px 12px; border:1px solid var(--line); border-radius:9px; }
.outline-option:has(.switch-setting button[aria-checked=true]) { border-color:#9dd6c9; background:#f3fbf9; }
.outline-option small { display:block; margin-top:4px; }
.advisor{margin:10px 0 4px;display:grid;gap:4px;min-width:0}
.advisor label,.advisor select{width:100%;min-width:0;max-width:100%}
.advisor small[role=alert]{color:#965411}
.fields .caution{background:#fff4df;color:#845309;padding:8px 10px;border-radius:7px}
.explain > b,.chosen b { color:#057564; }
.explain small { display:block; margin:6px 0; }
.ladder { display:grid; grid-template-columns:38px 1fr; gap:6px; margin-top:7px; font-size:13px; }
.ladder b { font-size:13px; }
.preview { font-family:inherit; white-space:pre-wrap; max-height:20vh; overflow:auto; }
.settings-drawer footer{flex:none;border-top:1px solid var(--line);gap:8px;padding:15px 22px}
.settings-drawer footer button{min-height:40px}
.reset{font-size:13px;padding-inline:0}
@media(max-width:440px){
  .settings-drawer{border-radius:0}
  .drawer-head{padding:13px 12px 6px 16px}
  .tabs{padding-inline:14px;gap:12px}
  .drawer-body{padding:16px}
  .settings-drawer footer{padding:12px}
  .settings-drawer footer button{padding:7px 10px;font-size:13px}
  .settings-drawer .reset{padding-inline:0}
}
@media(prefers-reduced-motion:no-preference){
  .settings-drawer[open]{animation:slide-in .16s ease-out}
  @keyframes slide-in{from{transform:translateX(40px);opacity:.45}}
}
</style>
