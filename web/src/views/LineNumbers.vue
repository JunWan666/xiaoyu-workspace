<script setup>
import { ref,watch,onMounted,onUnmounted } from 'vue';
import { layout } from '../linkedScroll.js';

const props=defineProps({editor:HTMLElement,content:[String,Object],fontSize:Number,showDeletions:Boolean});
const visible=ref([]),lineHeight=ref(0);
let starts=[],frame=0;
function sync(){
  const el=props.editor;
  if(!el)return;
  const top=el.scrollTop,limit=top+el.clientHeight;
  let lo=0,hi=starts.length;
  while(lo<hi){
    const mid=(lo+hi)>>1;
    if(starts[mid]+lineHeight.value<=top)lo=mid+1;
    else hi=mid;
  }
  const lines=[];
  for(let i=lo;i<starts.length && starts[i]<limit;i++){
    lines.push({number:i+1,y:starts[i]-top});
  }
  visible.value=lines;
}

function measure(){
  frame=0;
  const el=props.editor;
  if(!el?.clientWidth)return;
  const css=getComputedStyle(el);
  const padding=parseFloat(css.paddingTop);
  const line=parseFloat(css.lineHeight);
  const plain=el instanceof HTMLTextAreaElement;
  // 文本框复用原文排版，修订区直接读取当前可见节点，包含已显示的删除文字。
  const mirror=plain?layout(el,el.value):null;
  try{
    const root=mirror?.box||el;
    const range=mirror?.range||document.createRange();
    const origin=root.getBoundingClientRect().top-(plain?0:el.scrollTop);
    const ratio=plain && el.scrollHeight>el.clientHeight
      ? (el.scrollHeight-2*padding)/(root.getBoundingClientRect().height-2*padding) : 1;
    const step=line*ratio;
    const lines=[padding];
    const nodes=plain?[mirror.node]:Array.from(el.children)
      .filter(child=>child.style.display!=='none' && !child.hasAttribute('aria-hidden'))
      .map(child=>child.firstChild).filter(n=>n?.nodeType===Node.TEXT_NODE);
    for(const node of nodes){
      const s=node.data;
      for(let p=s.indexOf('\n');p!==-1;p=s.indexOf('\n',p+1)){
        range.setStart(node,p);
        range.setEnd(node,p+1);
        const r=range.getClientRects()[0];
        const next=r?padding+Math.round((r.top+r.height/2-origin-padding)/line+.5)*step:0;
        lines.push(Math.max(lines.at(-1)+step,next));
      }
    }
    starts=lines;
    lineHeight.value=step;
    sync();
  }finally{mirror?.box.remove();}
}
function schedule(){
  if(!frame)frame=requestAnimationFrame(measure);
}
watch(()=>props.editor,(el,old,cleanup)=>{
  if(!el)return;
  const observer=new ResizeObserver(schedule);
  observer.observe(el);
  el.addEventListener('scroll',sync,{passive:true});
  schedule();
  cleanup(()=>{
    el.removeEventListener('scroll',sync);
    observer.disconnect();
  });
},{immediate:true,flush:'post'});
watch(()=>[props.content,props.fontSize,props.showDeletions],schedule,{flush:'post'});
onMounted(()=>document.fonts?.addEventListener('loadingdone',schedule));
onUnmounted(()=>{
  document.fonts?.removeEventListener('loadingdone',schedule);
  cancelAnimationFrame(frame);
});
</script>

<template>
  <div class="line-numbers" aria-hidden="true" :style="{lineHeight:lineHeight+'px'}">
    <span v-for="row in visible" :key="row.number" :style="{top:row.y+'px'}">{{row.number}}</span>
  </div>
</template>

<style scoped>
.line-numbers{position:absolute;inset:0 auto 0 0;width:var(--gutter);overflow:hidden;user-select:none;
  pointer-events:none;font:12px Consolas,monospace;font-variant-numeric:tabular-nums;color:#758994;
  background:#fafcfc;border-right:1px solid #edf1f2}
.line-numbers span{position:absolute;right:8px}
@media(max-width:1100px){.line-numbers{font-size:11px}.line-numbers span{right:5px}}
</style>
