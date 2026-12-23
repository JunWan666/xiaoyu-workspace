<script setup>
import {ref,watch,onUnmounted} from 'vue';
import {textareaSelection} from '../linkedScroll.js';

const props=defineProps({editor:HTMLElement,offset:Number,content:String,showDeletions:Boolean,follow:Boolean});
const position=ref(null);
let frame=0;

// 修订区里的删除文字只参与排版，不计入净稿偏移。
function revisionCaret(el,offset){
  const range=document.createRange();
  let last;
  for(const child of el.children){
    if(child.tagName==='DEL'||child.classList.contains('unprocessed'))continue;
    const node=child.firstChild;
    if(!node || node.nodeType!==Node.TEXT_NODE)continue;
    last=node;
    if(offset<=node.length){
      range.setStart(node,offset);
      range.collapse(true);
      return range.getClientRects()[0];
    }
    offset-=node.length;
  }
  if(last){
    range.setStart(last,last.length);
    range.collapse(true);
    return range.getClientRects()[0];
  }
}
function measure(){
  frame=0;
  const el=props.editor;
  if(!el?.clientWidth)return;
  const plain=el instanceof HTMLTextAreaElement;
  const offset=plain?props.content.slice(0,props.offset).replace(/\r\n?/g,'\n').length:props.offset;
  const rect=plain?textareaSelection(el,offset,offset)[0]:revisionCaret(el,offset);
  if(!rect){position.value=null;return;}
  const bounds=el.getBoundingClientRect();
  const height=parseFloat(getComputedStyle(el).lineHeight);
  let y=(rect.top+rect.bottom-height)/2-bounds.top;
  if(props.follow && (y<0 || y+height>el.clientHeight)){
    const old=el.scrollTop;
    el.scrollTop+=y<0?y-height:y+height*2-el.clientHeight;
    y-=el.scrollTop-old;
  }
  const x=Math.min(el.clientWidth-2,Math.max(0,rect.left-bounds.left));
  position.value={top:y+'px',height:height+'px','--head':x+'px'};
}
function schedule(){
  if(!frame)frame=requestAnimationFrame(measure);
}
watch(()=>props.editor,(el,old,cleanup)=>{
  if(!el)return;
  el.addEventListener('scroll',schedule,{passive:true});
  const observer=new ResizeObserver(schedule);
  observer.observe(el);
  schedule();
  cleanup(()=>{observer.disconnect();el.removeEventListener('scroll',schedule);});
},{immediate:true,flush:'post'});
watch(()=>[props.offset,props.content,props.showDeletions,props.follow],schedule,{flush:'post'});
onUnmounted(()=>cancelAnimationFrame(frame));
</script>

<template>
  <div class="paragraph-cursor" aria-hidden="true">
    <div v-if="position" class="scan-row" :style="position"></div>
  </div>
</template>

<style scoped>
.paragraph-cursor{position:absolute;inset:0;overflow:hidden;pointer-events:none}
.scan-row{position:absolute;left:0;right:0;background:linear-gradient(180deg,#12b28e04,#12b28e16);border-bottom:1px solid #15a78875}
.scan-row::after{content:'';position:absolute;left:var(--head);width:2px;top:16%;bottom:14%;background:#009d80;box-shadow:0 0 5px #00bc9366}
@media(prefers-reduced-motion:no-preference){.scan-row::after{animation:pulse .68s ease-in-out infinite alternate}}
@keyframes pulse{to{opacity:.4}}
</style>
