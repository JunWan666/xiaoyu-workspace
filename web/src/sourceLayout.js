import { layout } from './linkedScroll.js';
import { reportBand } from '../../shared/detection-report.js';

const palette = {
  human:   {paper:'#e5f6ee', map:'#caedde', ink:'#248b68'},
  suspect: {paper:'#fff5df', map:'#ffecbf', ink:'#b3802b'},
  ai:      {paper:'#ffeded', map:'#ffd7d6', ink:'#c95751'},
};

// 原文的软换行由浏览器排版。用同宽的单个文本节点测量，末尾的空行也占行高。
export function sourceLayout(editor,segments,withMap) {
  const text=editor.value;
  const {box,node,range}=layout(editor,text);
  try {
    const width=editor.clientWidth, height=editor.scrollHeight;
    const css=getComputedStyle(editor), line=parseFloat(css.lineHeight);
    const padding=parseFloat(css.paddingTop), inset=parseFloat(css.paddingLeft),rightInset=parseFloat(css.paddingRight);
    const origin=box.getBoundingClientRect();
    // 缩放时 textarea 和普通元素对子像素行高的取整可能不同。
    const ratio=height>editor.clientHeight ? (height-2*padding)/(origin.height-2*padding) : 1;
    const yOf=r=>padding+Math.round((r.top+r.height/2-origin.top-padding)/line-.5)*line*ratio;
    const rowHeight=line*ratio;
    const rows=[];
    if(withMap){
      range.selectNodeContents(node);
      for(const r of range.getClientRects()){
        if(!r.width)continue;
        const y=yOf(r);
        const left=r.left-origin.left, right=r.right-origin.left;
        const prev=rows.at(-1);
        if(prev && prev.y===y && left-prev.right<1)prev.right=right;
        else rows.push({y,left,right});
      }
    }
    const blocks=segments.map(({start,end,score})=>{
      // 空白分隔行在相邻色块间平分，两个片段共用一行时保留精确的横向边界。
      while(start<end && /\s/.test(text[start]))start++;
      while(end>start && /\s/.test(text[end-1]))end--;
      range.setStart(node,start);
      range.setEnd(node,end);
      const rects=range.getClientRects();
      const first=rects[0],last=rects[rects.length-1];
      return {band:reportBand(score),score,top:yOf(first),bottom:yOf(last)+rowHeight,
        startX:first.left-origin.left};
    });
    for(let i=1;i<blocks.length;i++){
      const a=blocks[i-1],b=blocks[i];
      if(a.bottom>b.top+.5){
        a.cutEnd=b.cutStart=b.startX;
      }else{
        const mid=(a.bottom+b.top)/2;
        a.bottom=mid-2;
        b.top=mid+2;
      }
    }
    return {width,height,inset,rightInset,rowHeight,rows,blocks};
  } finally { box.remove(); }
}

// 图片只包含几何坐标和颜色，由文本框原生滚动，滚动事件不重画背景。
export function blockBackground({width,height,inset,rightInset,rowHeight,blocks}){
  if(!blocks.length)return '';
  const gap=Math.min(9,Math.round(rightInset*.6)),left=inset-gap,right=width-rightInset+gap;
  const shapes=[];
  function rect(x,y,to,bottom,color,radius=0){
    if(to<=x || bottom<=y)return;
    shapes.push('<rect x="'+x+'" y="'+y+'" width="'+(to-x)+'" height="'+(bottom-y)+'" rx="'+radius+'" fill="'+color+'"/>');
  }
  for(const {band,top,bottom,cutStart,cutEnd} of blocks){
    const ink=palette[band].paper;
    if(cutStart==null && cutEnd==null){
      rect(left,top,right,bottom,ink,5);
      continue;
    }
    if(bottom-top<=rowHeight+.5){
      rect(cutStart??left,top,cutEnd??right,bottom,ink);
      continue;
    }
    const y1=cutStart==null?top:top+rowHeight;
    const y2=cutEnd==null?bottom:bottom-rowHeight;
    if(cutStart!=null)rect(cutStart,top,right,y1,ink);
    rect(left,y1,right,y2,ink);
    if(cutEnd!=null)rect(left,y2,cutEnd,bottom,ink);
  }
  const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+width+' '+height+'" preserveAspectRatio="none">'+shapes.join('')+'</svg>';
  return 'url("data:image/svg+xml,'+encodeURIComponent(svg)+'")';
}

export function drawOverview(canvas,{width,height,inset,rightInset,rowHeight,rows,blocks}){
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w || !h)return;
  const dpr=window.devicePixelRatio||1;
  canvas.width=Math.round(w*dpr);
  canvas.height=Math.round(h*dpr);
  const ctx=canvas.getContext('2d');
  ctx.scale(canvas.width/w,canvas.height/h);
  const sy=h/height,sx=(w-10)/(width-inset-rightInset);
  for(const b of blocks){
    const {map,ink}=palette[b.band];
    const y=Math.round(b.top*sy),len=Math.max(1,Math.round(b.bottom*sy)-y-1);
    ctx.fillStyle=map;
    ctx.fillRect(0,y,w,len);
    ctx.fillStyle=ink;
    ctx.fillRect(0,y,2,len);
  }
  let index=0;
  ctx.globalAlpha=.68;
  for(const {y,left,right} of rows){
    while(index<blocks.length && blocks[index].bottom<=y+.5)index++;
    const color=palette[blocks[index]?.band];
    ctx.fillStyle=color?.ink||'#748b96';
    const x=5+(left-inset)*sx;
    ctx.fillRect(x,Math.floor((y+rowHeight*.3)*sy),Math.max(1,(right-left)*sx),Math.max(.7,Math.min(2,rowHeight*sy*.48)));
  }
}
