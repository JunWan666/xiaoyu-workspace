import {scrollMap} from './linkedScroll.js';
import {computed,ref,watch,onUnmounted,nextTick,toRef} from 'vue';
import {findEnd} from './revisions.js';

export function useFollowing(w,{input,resultArea,clean,revisions,sourceMirror,sourceMarker,revisionSource,selection,syncSourceMarker,showDeletions,fontSize}){
  const following=ref(true),sourceOffset=ref(0);
  const linked=toRef(w.preferences,'linked');
  function toggleLink(){linked.value=!linked.value;}
  watch(linked,on=>{
    if(on){if(w.running)follow();else refresh();}
  });
  const percent=computed(()=>{
    if(!w.running)return 0;
    const p=w.progress;
    if(p?.total)return Math.min(100,Math.round(100*p.processed/p.total));
    return Math.min(99,Math.round(100*sourceOffset.value/Math.max(1,w.draft.length)));
  });
  let frame=0,last=0,pausedTop=0,run=0,queued=false;
  const right=()=>clean.value?resultArea.value:revisions.value?.element;
  const expected=new WeakMap();
  let mapping=null,geometry='',resyncFrame=0;
  function invalidate(){mapping=null;}
  function canLink(){
    return !w.page && linked.value && input.value && right() && (!w.running || !following.value) && !w.strip && !(w.dirty && w.output);
  }
  function scrollTo(el,top){
    if(Math.abs(el.scrollTop-top)<.5)return;
    el.scrollTop=top;
    expected.set(el,el.scrollTop);
    if(el===input.value)syncSourceMarker();
  }
  function link(from){
    if(!canLink())return;
    const a=input.value,b=right();
    const source=revisionSource.value;
    const view=clean.value?null:revisions.value?.state;
    const output=w.displayOutput || source;
    const other=from?a:b;
    const key=[a.clientWidth,b.clientWidth,a.clientHeight,b.clientHeight,a.scrollHeight,b.scrollHeight,clean.value,showDeletions.value].join('/');
    if(!mapping||geometry!==key){
      geometry=key;
      const units=w.result?.humanize?.unitRanges;
      mapping=scrollMap(a,b,source,output,units,view,showDeletions.value);
    }
    scrollTo(other,mapping(from,from?b.scrollTop:a.scrollTop));
  }
  function onScroll(e,from){
    if(!from)syncSourceMarker();
    const el=e.target;
    const top=expected.get(el);
    expected.delete(el);
    if(top!=null && Math.abs(el.scrollTop-top)<1)return;
    if(!canLink())return;
    if(resyncFrame){
      if(!from)return;
      // 视图切换后的首帧若用户已在右栏滚动，就以新的阅读位置为准。
      cancelAnimationFrame(resyncFrame);
      resyncFrame=0;
    }
    link(from);
  }
  function onPointer(e){
    if(e.offsetX>=e.currentTarget.clientWidth)pause();
  }
  // 右侧重新挂载、清空或切换删除线时，以左边的可见原文作为固定位置。
  function refresh(){
    invalidate();
    if(w.running && following.value){track();return;}
    if(resyncFrame)return;
    resyncFrame=requestAnimationFrame(()=>{
      resyncFrame=0;
      if(!w.running)link(0);
    });
  }
  function rendered(){
    invalidate();
    if(w.running){if(following.value)track();return;}
    if(!w.paragraphRun)refresh();
  }
  watch(()=>[w.page,w.draft,w.result?.id,w.error,showDeletions.value,fontSize.value],refresh,{flush:'post'});
  watch(()=>[w.displayOutput,w.cursor],invalidate,{flush:'sync'});
  let observer;
  watch(()=>[input.value,right()],([a,b])=>{
    observer?.disconnect();
    if(!a||!b)return;
    observer=new ResizeObserver(refresh);
    observer.observe(a);observer.observe(b);
    refresh();
  },{flush:'post',immediate:true});
  watch(()=>w.paragraphRun?.paragraph,id=>{
    if(id)following.value=w.preferences.autoFollow;
  });
  function pause(){
    if(w.running||w.paragraphRun)following.value=false;
  }
  function scrollKeys(e){
    if(['Home','End','PageUp','PageDown','ArrowUp','ArrowDown'].includes(e.key))pause();
  }
  function follow(){
    following.value=true;
    // 原位重写用 ParagraphCursor 对准右栏，再沿同一段同步左栏。
    if(w.paragraphRun){
      nextTick(()=>{if(w.paragraphRun&&following.value)link(1);});
    }else track();
  }
  function track(){
    if(!w.running||queued)return;
    const id=run;
    queued=true;
    frame=requestAnimationFrame(async()=>{
      queued=false;
      if(!w.running||id!==run)return;
      const source=revisionSource.value;
      const offset=w.cursor ?? (w.displayOutput ? findEnd(source,w.displayOutput) : w.progress?.firstOffset ?? selection.value?.start ?? 0);
      last=Math.max(last,Math.min(source.length,offset));
      sourceOffset.value=source.includes('\r') ? source.slice(0,last).replace(/\r\n?/g,'\n').length : last;
      await nextTick();
      if(!w.running||id!==run)return;
      const el=input.value,mirror=sourceMirror.value;
      syncSourceMarker();
      if(!following.value)return;
      if(linked.value && el && mirror && sourceMarker.value){
        const top=sourceMarker.value.offsetTop;
        const right=revisions.value?.element;
        const anchor=right && window.innerWidth>760 ? right.getBoundingClientRect().top-el.getBoundingClientRect().top+right.clientHeight*.43 : el.clientHeight*.43;
        el.scrollTop=Math.max(0,top-Math.max(0,Math.min(anchor,el.clientHeight*.75)));
        syncSourceMarker();
      }
      if(clean.value&&resultArea.value)resultArea.value.scrollTop=resultArea.value.scrollHeight;
      else revisions.value?.align();
    });
  }
  watch(()=>w.running,(running,was)=>{
    run++;cancelAnimationFrame(frame);queued=false;
    if(running){
      last=sourceOffset.value=0;
      following.value=w.preferences.autoFollow;
      track();
    }else if(was&&following.value&&w.result){
      // 完成时最后一次流式事件可能与 done 在同一帧，保留局部选区的落点。
      const target=w.progress?.lastEnd ?? w.cursor;
      if(target!=null && target<revisionSource.value.length && (w.result.humanize?.selection || w.result.humanize?.reportScope)){
        const top=revisions.value?.element?.scrollTop ?? 0;
        nextTick(()=>{
          if(revisions.value?.element)revisions.value.element.scrollTop=top;
        });
        return;
      }
      nextTick(()=>{
        if(w.running||!following.value)return;
        if(linked.value && input.value) input.value.scrollTop=input.value.scrollHeight;
        if(resultArea.value)resultArea.value.scrollTop=resultArea.value.scrollHeight;
        else revisions.value?.finish();
        syncSourceMarker();
      });
    }
  });
  watch(()=>[w.cursor,w.output,w.progress],track,{flush:'post'});
  watch(clean,async(now)=>{
    if(!w.running&&!w.paragraphRun){refresh();return;}
    const prev=now?revisions.value?.element:resultArea.value;
    pausedTop=prev?.scrollTop??0;
    await nextTick();
    const el=now?resultArea.value:revisions.value?.element;
    if(!following.value&&el)el.scrollTop=pausedTop;
    track();
  });
  onUnmounted(()=>{cancelAnimationFrame(frame);cancelAnimationFrame(resyncFrame);observer?.disconnect();});
  return {linked,toggleLink,following,follow,pause,sourceOffset,scrollKeys,track,percent,onScroll,onPointer,rendered,refresh};
}
