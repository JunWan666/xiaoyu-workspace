// 相同的百分比经过多次增删和换行后可能相差数段。以正文位置配对，再测两栏各自的实际行高。
function lineStarts(text) {
  const starts=[0];
  for(let i=0;i<text.length;i++)if(text[i]==='\n')starts.push(i+1);
  return starts;
}

function anchors(source,output,units) {
  const left=lineStarts(source), right=lineStarts(output);
  if(left.length===right.length)return left.map((n,i)=>[n,right[i]]);
  if(!units?.length)return [];
  return units.flatMap(u=>[[u.source[0],u.output[0]],[u.source[1],u.output[1]]]);
}

// 修订区显示删除线时，删除内容占据版面，但不占用净稿偏移。
function displayText(view,output,pairs,showDeleted) {
  if(!view || !showDeleted)return output;
  const {ops,tail}=view;
  let text='',pos=0,idx=0;
  for(const op of ops){
    if(op.kind!==-1){
      const end=pos+op.text.length;
      while(idx<pairs.length && pairs[idx][1]<end){
        const row=pairs[idx++];
        row[1]=text.length+row[1]-pos;
      }
      pos=end;
    }
    text+=op.text;
  }
  while(idx<pairs.length)pairs[idx++][1]+=text.length-pos;
  return text+tail;
}

// 净稿选区和双栏定位复用相同的字体、可用宽度及换行规则。
export function layout(editor,text){
  const box=document.createElement('div');
  const css=getComputedStyle(editor);
  box.style.cssText='position:fixed;visibility:hidden;pointer-events:none;left:0;top:0;box-sizing:border-box;white-space:pre-wrap;overflow-wrap:break-word;contain:layout style;';
  for(const key of ['fontFamily','fontWeight','fontSize','fontStyle','letterSpacing','lineHeight','padding','tabSize','wordBreak','textIndent','overflowWrap'])box.style[key]=css[key];
  box.style.width=editor.clientWidth+'px';
  const node=document.createTextNode(text+'\u200b');
  box.append(node);
  document.body.append(box);
  const range=document.createRange();
  return {box,node,range};
}

export function textareaSelection(editor,start,end){
  const {box,node,range}=layout(editor,editor.value);
  try{
    range.setStart(node,start);
    range.setEnd(node,end);
    const container=editor.getBoundingClientRect();
    const y=container.top-box.getBoundingClientRect().top-editor.scrollTop;
    const x=container.left-box.getBoundingClientRect().left-editor.scrollLeft;
    return Array.from(range.getClientRects(),r=>({left:r.left+x,right:r.right+x,top:r.top+y,bottom:r.bottom+y}));
  }finally{box.remove();}
}

// 只在内容、视图或尺寸变化后的第一次滚动时排版。一次性读取所有锚点，滚动期间只查表。
function measure(editor,text,pairs,index) {
  const {box,node,range}=layout(editor,text);
  const result=[];
  try{
    const y=box.getBoundingClientRect().top;
    for(const pair of pairs){
      const pos=Math.min(text.length,pair[index]);
      range.setStart(node,pos);
      range.setEnd(node,pos+1);
      result.push(range.getBoundingClientRect().top-y);
    }
  }finally{box.remove();}
  return result;
}

export function scrollMap(left,right,source,output,units,view,showDeleted) {
  const pairs=anchors(source,output,units);
  const max=[left,right].map(el=>Math.max(0,el.scrollHeight-el.clientHeight));
  const stops=[[0,0]];
  if(pairs.length>1 && pairs.length<=12000 && max.every(Boolean)){
    const render=displayText(view,output,pairs,showDeleted);
    const a=measure(left,source,pairs,0),b=measure(right,render,pairs,1);
    // 以两栏重合区域的上部作为阅读参考线。页首和页尾始终同时到达。
    const dy=right.getBoundingClientRect().top-left.getBoundingClientRect().top;
    const stacked=Math.abs(dy)>=left.clientHeight;
    const y=stacked?0:Math.max(0,dy)+Math.min(left.clientHeight,right.clientHeight)*.24;
    for(let i=0;i<pairs.length;i++){
      const x=a[i]-y,z=b[i]-y+(stacked?0:dy);
      const last=stops.at(-1);
      if(x>last[0]+1 && z>last[1]+1 && x<max[0]-1 && z<max[1]-1)stops.push([x,z]);
    }
  }
  stops.push(max);
  return (from,top)=>{
    const to=1-from;
    if(top<=.5||!max[from])return 0;
    if(top>=max[from]-1)return max[to];
    let lo=0,hi=stops.length-1;
    while(hi-lo>1){
      const mid=(lo+hi)>>1;
      if(stops[mid][from]<=top)lo=mid;
      else hi=mid;
    }
    const p=stops[lo],q=stops[hi];
    return p[to]+(q[to]-p[to])*(top-p[from])/(q[from]-p[from]);
  };
}
