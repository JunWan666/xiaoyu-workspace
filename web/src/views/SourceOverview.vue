<script setup>
import {ref,watch,onMounted,onUnmounted} from 'vue';
import {sourceLayout,blockBackground,drawOverview} from '../sourceLayout.js';

const props=defineProps({editor:HTMLTextAreaElement, text:String, report:Object, colors:Boolean, enabled:Boolean, fontSize:Number,label:{type:String,default:'原文'}});
const emit=defineEmits(['navigate']);
const rail=ref(),canvas=ref(),scrollable=ref(false);
const thumb=ref({top:0,height:0,percent:0});
const hint=ref('点击定位，拖动浏览全文');
const dragging=ref(false);
let blocks=[],watcher,frame=0,writeTimer,dragOffset=0;
function sync(){
  const el=props.editor,track=rail.value;
  if(!el || !track || !track.clientHeight)return;
  const available=track.clientHeight;
  const height=Math.min(available,Math.max(14,available*el.clientHeight/el.scrollHeight));
  const fraction=Math.min(1,Math.max(0,el.scrollTop/Math.max(1,el.scrollHeight-el.clientHeight)));
  thumb.value={top:(available-height)*fraction,height,percent:Math.round(fraction*100)};
}
function clear(el){
  if(!el)return;
  el.style.removeProperty('background-image');
  el.style.removeProperty('background-size');
  blocks=[];
}
function render(){
  frame=0;
  const el=props.editor;
  if(!el?.clientWidth||!el.clientHeight)return;
  const needed=props.enabled && !!props.text && el.scrollHeight>el.clientHeight+1;
  if(needed!==scrollable.value){
    scrollable.value=needed;
    // 缩略图占用宽度会触发重新换行，等实际编辑框宽度确定后再测量。
    schedule();
    return;
  }
  if(!needed&&!props.report){clear(el);return;}
  const metrics=sourceLayout(el,props.report?.segments||[],needed);
  blocks=metrics.blocks;
  el.style.backgroundSize=props.colors && blocks.length?metrics.width+'px '+metrics.height+'px':'';
  el.style.backgroundImage=props.colors?blockBackground(metrics):'';
  if(needed && canvas.value)drawOverview(canvas.value,metrics);
  sync();
}
function schedule(){
  if(!frame)frame=requestAnimationFrame(render);
}
watch(()=>props.editor,(el,old,cleanup)=>{
  if(!el)return;
  watcher=new ResizeObserver(schedule);
  watcher.observe(el);
  el.addEventListener('scroll',sync,{passive:true});
  schedule();
  cleanup(()=>{
    el.removeEventListener('scroll',sync);
    watcher.disconnect();
    clear(el);
  });
},{immediate:true,flush:'post'});
watch(()=>props.text,()=>{
  clearTimeout(writeTimer);
  if(!props.report)clear(props.editor);
  writeTimer=setTimeout(schedule,70);
},{flush:'post'});
watch(()=>[props.report,props.colors,props.enabled,props.fontSize],()=>{
  if(!props.report)clear(props.editor);
  schedule();
},{flush:'post'});
onMounted(()=>{
  document.fonts?.addEventListener('loadingdone',schedule);
  window.addEventListener('resize',schedule);
});
onUnmounted(()=>{
  document.fonts?.removeEventListener('loadingdone',schedule);
  window.removeEventListener('resize',schedule);
  cancelAnimationFrame(frame);
  clearTimeout(writeTimer);
});
function jump(index){
  if(frame){cancelAnimationFrame(frame);render();}
  const block=blocks[index];
  if(block)move(block.top-16);
}
function move(y){
  emit('navigate');
  props.editor.scrollTop=y;
  sync();
}
function pointerDown(event){
  if(event.button!==0||!event.isPrimary)return;
  const track=rail.value;
  track.focus({preventScroll:true});
  track.setPointerCapture(event.pointerId);
  const y=event.clientY-track.getBoundingClientRect().top;
  const {top,height}=thumb.value;
  dragOffset=y>=top && y<=top+height?y-top:height/2;
  dragging.value=true;
  pointerMove(event);
}
function pointerMove(event){
  const el=props.editor,track=rail.value;
  const y=event.clientY-track.getBoundingClientRect().top;
  if(dragging.value && track.hasPointerCapture(event.pointerId)){
    move((y-dragOffset)/Math.max(1,track.clientHeight-thumb.value.height)*(el.scrollHeight-el.clientHeight));
  }
  const offset=y/track.clientHeight*el.scrollHeight;
  const index=blocks.findIndex(b=>offset>=b.top && offset<=b.bottom);
  const block=blocks[index];
  hint.value=block?'第 '+(index+1)+' 段 · '+({human:'人工',suspect:'疑似 AI',ai:'AI'})[block.band]+' '+block.score.toFixed(4):'点击定位，拖动浏览全文';
}
function keys(event){
  const el=props.editor,y=el.scrollTop,step=parseFloat(getComputedStyle(el).lineHeight);
  const pos={Home:0,End:el.scrollHeight,PageUp:y-el.clientHeight,PageDown:y+el.clientHeight,ArrowUp:y-step,ArrowDown:y+step};
  if(!Object.hasOwn(pos,event.key))return;
  event.preventDefault();
  move(pos[event.key]);
}
function wheel(event){
  if(event.ctrlKey||!event.deltaY)return;
  const el=props.editor;
  const unit=event.deltaMode===1?parseFloat(getComputedStyle(el).lineHeight):event.deltaMode===2?el.clientHeight:1;
  event.preventDefault();
  move(el.scrollTop+event.deltaY*unit);
}
defineExpose({jump});
</script>

<template>
  <div v-if="scrollable" ref="rail" class="minimap" :class="{dragging}" tabindex="0" role="slider"
    aria-orientation="vertical" :aria-label="label+'缩略图'" aria-valuemin="0" aria-valuemax="100"
    :aria-valuenow="thumb.percent" :aria-valuetext="label+'进度 '+thumb.percent+'%'" :title="hint"
    @pointerdown.prevent="pointerDown" @pointermove="pointerMove" @lostpointercapture="dragging=false"
    @pointercancel="dragging=false" @wheel="wheel" @keydown="keys">
    <canvas ref="canvas" aria-hidden="true"></canvas>
    <span class="viewport" :style="{height:thumb.height+'px',transform:'translateY('+thumb.top+'px)'}"></span>
  </div>
</template>

<style scoped>
.minimap{position:relative;flex:none;width:var(--map-width);align-self:stretch;overflow:hidden;
  border-left:1px solid #e4ecec;cursor:pointer;touch-action:none;user-select:none;background:#f8fafa}
.minimap canvas,.viewport{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.viewport{border:1px solid #127d73;border-radius:3px;background:#138c8129;box-shadow:0 0 0 1px #ffffffc9 inset}
.minimap:hover .viewport,.minimap.dragging .viewport{background:#04807440;border-color:#00695c}
.minimap.dragging{cursor:grabbing}
.minimap:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
</style>
