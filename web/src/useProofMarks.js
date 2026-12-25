import {ref,shallowRef,watch,onMounted,onUnmounted,onDeactivated,onActivated,nextTick} from 'vue';
import {layout} from './linkedScroll.js';

// 用与 textarea 相同的换行和字体做一次测量。下划线不截获光标、选区或输入法事件。
export function useProofMarks(editor,draft,issues,selected,changing){
  const marks=shallowRef([]),card=ref(),position=ref({visibility:'hidden'});
  let rects=[],frame=0,hoverTimer,leaveTimer,pinned=false,hoverIndex=-1,lastY=null;
  const cancelHover=()=>{clearTimeout(hoverTimer);clearTimeout(leaveTimer);hoverIndex=-1;};
  function close(){
    cancelHover();
    pinned=false;selected.value=-1;lastY=null;
  }
  function place(){
    const el=editor.value,panel=card.value;
    if(!el||!panel||selected.value<0)return;
    const bounds=el.getBoundingClientRect();
    const candidates=marks.value.filter(m=>m.index===selected.value);
    const anchor=candidates.find(m=>m.y===lastY)||candidates[0];
    if(!anchor||bounds.top+anchor.top+anchor.height<0||bounds.top+anchor.top>innerHeight){
      position.value={visibility:'hidden'};return;
    }
    const left=Math.min(innerWidth-panel.offsetWidth-10,Math.max(10,
      Math.min(bounds.right-panel.offsetWidth-4,bounds.left+anchor.x-12)));
    const y=bounds.top+anchor.top;
    const below=y+anchor.height+5, above=y-panel.offsetHeight-5;
    let top=below+panel.offsetHeight<innerHeight-8?below:above;
    if(top<8)top=Math.max(8,innerHeight-panel.offsetHeight-8);
    position.value={left:Math.round(left)+'px',top:Math.round(top)+'px'};
  }
  function sync(){
    const el=editor.value;
    if(!el)return;
    const y=el.scrollTop;
    marks.value=rects.filter(r=>r.y+r.height>y && r.y<y+el.clientHeight)
      .map(r=>({...r,top:r.y-y}));
    nextTick(place);
  }
  function measure(){
    frame=0;
    const el=editor.value;
    if(!el?.clientWidth)return;
    rects=[];
    if(!issues.value.some(i=>!i.done)){marks.value=[];return;}
    const {box,node,range}=layout(el,el.value);
    try{
      const origin=box.getBoundingClientRect();
      const inset=parseFloat(getComputedStyle(el).paddingTop);
      const ratio=el.scrollHeight>el.clientHeight?(el.scrollHeight-2*inset)/(origin.height-2*inset):1;
      issues.value.forEach((issue,index)=>{
        if(issue.done || issue.start<0 || el.value.slice(issue.start,issue.end)!==issue.quote)return;
        range.setStart(node,issue.start);range.setEnd(node,issue.end);
        for(const r of range.getClientRects()){
          if(!r.width)continue;
          rects.push({index,x:r.left-origin.left,width:r.width,height:r.height,
            y:inset+(r.top-origin.top-inset)*ratio,kind:issue.kind});
        }
      });
    }finally{box.remove();}
    sync();
  }
  function schedule(){
    if(!frame)frame=requestAnimationFrame(measure);
  }
  function show(index,pin=true,y=null){
    if(index<0||issues.value[index]?.done||!issues.value[index]||changing.value>=0)return;
    cancelHover();pinned=pin;lastY=y;
    selected.value=index;
    if(frame){cancelAnimationFrame(frame);measure();}
    sync();
  }
  function leave(){
    if(pinned || changing.value>=0)return;
    cancelHover();
    leaveTimer=setTimeout(close,220);
  }
  function enter(){clearTimeout(leaveTimer);}
  function hit(event){
    const b=editor.value.getBoundingClientRect();
    const x=event.clientX-b.left,y=event.clientY-b.top;
    return marks.value.find(m=>x>=m.x-1 && x<m.x+m.width+1 && y>=m.top-2 && y<=m.top+m.height+5);
  }
  function hover(event){
    if(event.pointerType==='touch'||event.buttons||changing.value>=0)return;
    const mark=hit(event);
    if(!mark){if(hoverIndex!==-1 || selected.value!==-1)leave();return;}
    if(pinned && selected.value!==mark.index)pinned=false;
    enter();
    if(selected.value===mark.index || hoverIndex===mark.index)return;
    cancelHover();hoverIndex=mark.index;
    hoverTimer=setTimeout(()=>show(mark.index,false,mark.y),130);
  }
  function click(event){
    if(changing.value>=0)return;
    const el=editor.value;
    if(el.selectionStart!==el.selectionEnd){close();return;}
    const mark=hit(event);
    if(mark)show(mark.index,true,mark.y);
    else close();
  }
  function outside(event){
    if(selected.value>=0 && changing.value<0 && !card.value?.contains(event.target) &&
      !event.target.closest?.('.issue-nav') && event.target!==editor.value)close();
  }
  function escape(event){
    if(event.key==='Escape'&&!event.isComposing&&selected.value>=0){
      event.preventDefault();event.stopPropagation();
      if(changing.value<0)close();
    }
  }
  watch([editor,card],([el,panel],_,cleanup)=>{
    const observer=new ResizeObserver(schedule);
    if(el)observer.observe(el);
    if(panel)observer.observe(panel);
    cleanup(()=>observer.disconnect());
    schedule();
  },{flush:'post'});
  watch([draft,issues,()=>issues.value.length],schedule,{flush:'post'});
  watch(selected,()=>{position.value={visibility:'hidden'};nextTick(place);},{flush:'post'});
  onMounted(()=>{
    window.addEventListener('resize',schedule);
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('scroll',place,true);
    window.addEventListener('keydown',escape,true);
    document.fonts?.addEventListener('loadingdone',schedule);
  });
  onActivated(schedule);
  onDeactivated(close);
  onUnmounted(()=>{
    cancelAnimationFrame(frame);cancelHover();
    window.removeEventListener('resize',schedule);
    document.removeEventListener('pointerdown',outside,true);
    document.removeEventListener('scroll',place,true);
    window.removeEventListener('keydown',escape,true);
    document.fonts?.removeEventListener('loadingdone',schedule);
  });
  return {marks,card,position,show,close,sync,hover,click,leave,enter,schedule};
}
