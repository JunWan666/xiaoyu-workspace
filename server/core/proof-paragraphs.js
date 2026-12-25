import {markdownTree} from '../../shared/markdown-tree.js';

// 按 Markdown 块的起点分批，围栏代码、表格、列表和段内软换行不拆开。
function blocks(text,markdown){
  const starts=markdown ? markdownTree(text).children.map(n=>n.position.start.offset)
    : Array.from(text.matchAll(/^[ \t]*\S[^\r\n]*/gm),m=>m.index);
  if(!starts.length)return [0,text.length];
  starts[0]=0;
  return [...starts,text.length];
}

export function proofBatches(text,original='',markdown=false,budget=4800){
  const single=[{text,original,offset:0,lineOffset:0}];
  if(text.length+original.length<=budget)return single;
  const right=blocks(text,markdown);
  const left=original ? blocks(original,markdown) : right.map(()=>0);
  // 两稿段落不齐时不能猜测对应关系，保留全文上下文。
  if(left.length!==right.length)return single;
  const result=[];
  let start=0,lineOffset=0;
  function append(end){
    const chunk=text.slice(right[start],right[end]);
    result.push({text:chunk,original:original.slice(left[start],left[end]),offset:right[start],lineOffset});
    lineOffset+=(chunk.match(/\n/g)||[]).length;
    start=end;
  }
  for(let i=1;i<right.length;i++){
    if(i>start+1 && right[i]-right[start]+left[i]-left[start]>budget)append(i-1);
  }
  append(right.length-1);
  return result;
}
