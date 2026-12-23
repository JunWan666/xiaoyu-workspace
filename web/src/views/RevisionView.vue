<script setup>
import { ref, shallowRef, watch, nextTick, onUnmounted } from 'vue';
import { revision } from '../revisions.js';

const props = defineProps({
  source: String, output: String, paragraphRunning:Boolean, running: Boolean, complete: Boolean, cursor: Number, tailStart: Number, following: Boolean,
  showDeletions: { type: Boolean, default: true },
});
const panel = ref(), marker = ref(), position = ref(22);
const state = shallowRef({ ops: [], tail: '', inserted: 0, deleted: 0 });
const emit = defineEmits(['counts','pause','scroll','rendered']);
let timer, last = -Infinity, observer;

function align() {
  if(!panel.value || !marker.value)return;
  const y=marker.value.offsetTop, el=panel.value;
  position.value=y;
  if(props.following)el.scrollTop=Math.max(0,y-el.clientHeight*.43);
}
function finish(){if(panel.value)panel.value.scrollTop=panel.value.scrollHeight;}
function pause(){if(props.running||props.paragraphRunning)emit('pause');}
function onPointer(e){if(e.offsetX>=e.currentTarget.clientWidth)pause();}
function onKey(e){if(['Home','End','PageUp','PageDown','ArrowUp','ArrowDown'].includes(e.key))pause();}
defineExpose({align,finish,element:panel,state});
function update() {
  timer = undefined;
  last = performance.now();
  state.value = revision(props.source, props.output, props.complete, props.cursor, props.tailStart);
  emit('counts', { inserted:state.value.inserted, deleted:state.value.deleted });
  nextTick(()=>{align();emit('rendered');});
}
watch(() => [props.source, props.output, props.running, props.complete, props.cursor, props.tailStart], (_, old) => {
  if (!props.running || !old?.[2]) {
    clearTimeout(timer);
    update();

    return;
  }
  if (!timer) timer = setTimeout(update, Math.max(0, 48 - (performance.now() - last)));
}, { immediate: true });
watch(() => props.showDeletions, () => {align();emit('rendered');}, { flush: 'post' });
watch(panel, el => {
  observer?.disconnect();
  if (el) {
    observer = new ResizeObserver(align);
    observer.observe(el);
  }
});
onUnmounted(() => { clearTimeout(timer); observer?.disconnect(); });
</script>

<template>
  <div ref="panel" class="revisions" tabindex="0" role="region" aria-label="修订内容"
    @wheel.passive="pause" @touchmove.passive="pause" @scroll="emit('scroll',$event)" @pointerdown="onPointer" @keydown="onKey">
    <template v-for="(op,i) in state.ops" :key="i">
      <ins v-if="op.kind === 1">{{ op.text }}</ins>
      <del v-else-if="op.kind === -1" v-show="showDeletions">{{ op.text }}</del>
      <span v-else>{{ op.text }}</span>
    </template><span v-if="running" ref="marker" class="scan-head" aria-hidden="true"></span><span class="unprocessed">{{ state.tail }}</span>
    <div v-if="running" class="sweep" :style="{ top: position + 'px' }" aria-hidden="true"></div>
  </div>
</template>

<style scoped>
.revisions {
  position:relative; width:100%; height:100%; overflow:auto; overflow-anchor:none;
  padding:22px 26px; white-space:pre-wrap; overflow-wrap:anywhere; scrollbar-width:thin;
  font:inherit; font-size:var(--editor-font,16px); line-height:2; letter-spacing:.24px; color:#293a44;
  scrollbar-color:#d7dfde transparent;
}
.revisions::after {content:'\200b';}
.revisions:focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
ins,del { border-radius:3px; box-decoration-break:clone; -webkit-box-decoration-break:clone; }
ins { color:#08753e; background:#d8f6e2; text-decoration:none; }
del { color:#ba3838; background:#ffe5e4; text-decoration:line-through; text-decoration-thickness:1.5px; user-select:none; }
.scan-head { position:relative; display:inline-block; width:0; height:1.12em; vertical-align:text-bottom; }
.scan-head::before {
  content:""; position:absolute; inset:0 auto 0 -1px; width:2px; background:#00a58a;
  border-radius:1px; box-shadow:0 0 6px #00b197a0; animation:pulse 1.1s ease-in-out infinite alternate;
}
.sweep {
  position:absolute; pointer-events:none; height:1.95em; margin-top:-.44em; left:10px; right:10px;
   overflow:hidden; border-radius:5px;
  background:linear-gradient(180deg,#1ecda705,#11c2a218); border-bottom:1px solid #1db79859;
}
.sweep::before {
  content:""; position:absolute; inset:0; background:linear-gradient(100deg,transparent 25%,#14be9b23 52%,transparent 78%);
  animation:trace 1.7s ease-in-out infinite;
}
.sweep::after {
  content:""; position:absolute; inset:auto 0 0; height:2px;
  background:linear-gradient(90deg,transparent,#14b49c 48%,transparent); animation:trace 1.7s ease-in-out infinite;
}
@keyframes trace { from { transform:translateX(-95%); } to { transform:translateX(95%); } }
@keyframes pulse { to { opacity:.35; } }
@media (prefers-reduced-motion:reduce) {
  .sweep,.sweep::before,.sweep::after,.scan-head::before { animation:none; transition:none; }
}
@media(max-width:960px) { .revisions { padding:16px; } }
@media(max-width:760px) { .revisions { line-height:1.75; } }
</style>
