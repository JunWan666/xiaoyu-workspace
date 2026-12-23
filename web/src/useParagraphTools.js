import {computed,ref,nextTick,watch,onMounted,onUnmounted} from 'vue';
import {textareaSelection} from './linkedScroll.js';
import {notify} from './ui.js';
import {paragraphRange,selectedUnits} from '../../shared/paragraph-range.js';

// 修订视图包含删除线，段落偏移只按净稿文字计算。
function revisionOffset(el,node,offset){
  const range=document.createRange();
  range.selectNodeContents(el);
  range.setEnd(node,offset);
  const fragment=range.cloneContents();
  fragment.querySelectorAll('del,.unprocessed').forEach(n=>n.remove());
  return fragment.textContent.length;
}

function readSelection(el,clean,output){
  if(clean){
    const {selectionStart:a,selectionEnd:b}=el;
    const original=n=>output.includes('\r\n') ? n+(el.value.slice(0,n).match(/\n/g)||[]).length : n;
    return {start:original(a),end:original(b),rects:textareaSelection(el,a,b),backward:el.selectionDirection==='backward'};
  }
  const sel=window.getSelection();
  if(!sel?.rangeCount || !el.contains(sel.anchorNode) || !el.contains(sel.focusNode))return;
  const range=sel.getRangeAt(0);
  if(range.collapsed && range.startContainer.parentElement?.closest('del'))return;
  const start=revisionOffset(el,range.startContainer,range.startOffset);
  const end=range.collapsed?start:revisionOffset(el,range.endContainer,range.endOffset);
  return {start,end,rects:[...range.getClientRects()],backward:sel.focusNode===range.startContainer && sel.focusOffset===range.startOffset};
}

export function useParagraphTools(w,{clean,revisions,resultArea,showDeletions,fontSize}){
  const tools=ref(null),activeParagraph=ref(0),lastParagraph=ref(0),placement=ref({visibility:'hidden'});
  const spans=computed(()=>w.result?.humanize?.mdMode==='strip'?[]:w.result?.humanize?.unitRanges||[]);
  const canEdit=computed(()=>!w.busy && !w.page && !w.modal && !w.dirty && !!spans.value.length);
  const activeSpan=computed(()=>paragraphRange(spans.value,activeParagraph.value,lastParagraph.value,w.source?.text,w.output));
  const unitCount=computed(()=>lastParagraph.value-activeParagraph.value+1);
  const canRestore=computed(()=>activeSpan.value && w.source.text.slice(...activeSpan.value.source)!==w.result.text.slice(...activeSpan.value.output));
  const panel=()=>clean.value?resultArea.value:revisions.value?.element;
  let anchor,observer,frame=0;
  function hideTools(){
    activeParagraph.value=0;
    lastParagraph.value=0;
    placement.value={visibility:'hidden'};
    observer?.disconnect();
    anchor=null;
  }
  function positionTools(){
    const el=panel(),bar=tools.value;
    if(!el||!bar||!anchor)return;
    const top=anchor.top-el.scrollTop,bottom=anchor.bottom-el.scrollTop;
    if(bottom<=0||top>=el.clientHeight){hideTools();return;}
    const width=bar.offsetWidth,height=bar.offsetHeight,gap=9;
    const left=Math.max(5,Math.min(anchor.x-width/2,el.clientWidth-width-5));
    const y=top>=height+gap?top-height-gap:bottom+gap;
    placement.value={top:Math.max(3,Math.min(el.clientHeight-height-3,y))+'px',left:left+'px'};
  }
  async function pickParagraph(event){
    if(!canEdit.value || event?.key==='Escape'){hideTools();return;}
    if(event?.type==='keyup' && !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','Shift','Enter'].includes(event.key)&&!((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='a'))return;
    const el=panel();
    if(!el)return;
    const bounds=el.getBoundingClientRect();
    const sel=readSelection(el,clean.value,w.output);
    if(!sel){hideTools();return;}
    const {start,end,backward}=sel;
    const chosen=selectedUnits(spans.value,w.output,start,end);
    if(!chosen||!paragraphRange(spans.value,chosen.first,chosen.last,w.source.text,w.output)){
      hideTools();
      if(event?.type==='mouseup'&&end>start&&w.output.slice(start,end).trim()){
        notify('选区包含不可改写的内容，请只选连续正文，避开标题、图片和代码块。');
      }
      return;
    }
    const rects=sel.rects.filter(r=>r.bottom>bounds.top && r.top<bounds.bottom && r.bottom>r.top);
    const rect=backward?rects[0]:rects.at(-1);
    if(!rect){hideTools();return;}
    if(start===end && event?.type==='mouseup' && event.detail &&
        (event.clientY<rect.top-9 || event.clientY>rect.bottom+9 || Math.abs(event.clientX-rect.left)>24)){
      hideTools();return;
    }
    // 多行选区优先把工具栏放在整块文字外，避免盖住选区的上一行。
    anchor={top:rects[0].top-bounds.top+el.scrollTop,bottom:rects.at(-1).bottom-bounds.top+el.scrollTop,
      x:(rect.left+rect.right)/2-bounds.left};
    activeParagraph.value=chosen.first;
    lastParagraph.value=chosen.last;
    await nextTick();
    if(!anchor||!tools.value)return;
    positionTools();
    if(!anchor)return;
    observer?.disconnect();
    const width=el.clientWidth;
    observer=new ResizeObserver(()=>{if(width!==el.clientWidth)hideTools();else positionTools();});
    observer.observe(el);
  }
  let dragging=false;
  function dismiss(e){
    dragging=!!panel()?.contains(e.target)&&e.button===0;
    if(!tools.value?.contains(e.target))hideTools();
  }
  function finishDrag(e){
    // 松开鼠标的位置可能已经落到行号栏、空白边距或面板外。
    if(dragging&&!panel()?.contains(e.target))pickParagraph(e);
    dragging=false;
  }
  function escape(e){
    if(e.key==='Escape' && activeParagraph.value){
      hideTools();
      panel()?.focus({preventScroll:true});
    }
  }
  function touchPick(){
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(()=>pickParagraph());
  }
  function focusChanged(e){
    if(e.target!==panel() && !tools.value?.contains(e.target))hideTools();
  }
  // 原文删除线重排会留下旧的浏览器选区，导致再次框选变成拖拽旧文字。
  watch(showDeletions,()=>{
    const sel=window.getSelection();
    if(sel?.anchorNode && revisions.value?.element?.contains(sel.anchorNode))sel.removeAllRanges();
  });
  watch([()=>w.result?.id,canEdit,clean,showDeletions,fontSize],hideTools);
  onMounted(()=>{
    document.addEventListener('pointerdown',dismiss,true);
    document.addEventListener('mouseup',finishDrag,true);
    document.addEventListener('focusin',focusChanged);
    document.addEventListener('keydown',escape);
  });
  onUnmounted(()=>{
    document.removeEventListener('pointerdown',dismiss,true);
    document.removeEventListener('mouseup',finishDrag,true);
    document.removeEventListener('focusin',focusChanged);
    document.removeEventListener('keydown',escape);
    cancelAnimationFrame(frame);
    observer?.disconnect();
  });
  return {tools,activeParagraph,lastParagraph,unitCount,placement,activeSpan,canRestore,canEdit,hideTools,pickParagraph,touchPick,positionTools};
}
