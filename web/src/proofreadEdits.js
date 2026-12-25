import {repeatsSource,matchingDetails,wording} from '../../shared/proofread.js';

export function canApply(text,item){
  return !item.done && !!item.suggestion?.trim() && item.suggestion!==item.quote &&
    Number.isInteger(item.start) && item.start>=0 && item.end===item.start+item.quote.length &&
    text.slice(item.start,item.end)===item.quote;
}

// 冲突组中所有建议都留给用户选择，不按模型返回顺序抢先写入第一条。
export function planEdits(text,issues,compare){
  const reasons=new Map(),pending=[];
  issues.forEach((item,index)=>{
    if(item.done)return;
    if(!canApply(text,item))reasons.set(index,'没有可直接替换的文字');
    else if(compare&&!item.originalQuote)reasons.set(index,'缺少原文依据，请单独核对');
    else if(compare&&repeatsSource(item.suggestion,item.originalQuote))reasons.set(index,'与原文相同，可换个说法');
    else if(!matchingDetails(compare?item.originalQuote:item.quote,item.suggestion))reasons.set(index,'数值、条件或技术内容需要核对');
    else if(!compare&&item.kind==='标点'&&wording(item.quote)!==wording(item.suggestion))reasons.set(index,'标点之外的文字也有变化');
    else if(!compare&&item.kind==='错别字'&&wording(item.quote).length>wording(item.suggestion).length)reasons.set(index,'可能多删了文字，请单独核对');
    pending.push(index);
  });
  pending.sort((a,b)=>issues[a].start-issues[b].start);
  let furthest;
  for(const i of pending){
    if(furthest!==undefined && issues[i].start<issues[furthest].end){
      reasons.set(i,'与其他建议重叠，请单独处理');
      reasons.set(furthest,'与其他建议重叠，请单独处理');
    }
    if(furthest===undefined || issues[i].end>issues[furthest].end)furthest=i;
  }
  return {indices:pending.filter(i=>!reasons.has(i)),reasons};
}

// 以同一份草稿为基准，一次写入所有选中范围。保留旧对象供撤销使用。
export function applyEdits(text,issues,indices){
  const chosen=new Set(indices);
  const edits=indices.map(i=>issues[i]).sort((a,b)=>a.start-b.start);
  let cursor=0;
  const parts=[];
  for(const edit of edits){
    if(!canApply(text,edit)||edit.start<cursor)throw Error('文字已变动或范围重叠，请重新校对。');
    parts.push(text.slice(cursor,edit.start),edit.suggestion);
    cursor=edit.end;
  }
  const draft=parts.join('')+text.slice(cursor);
  // 后端按起点排序。前面的修改可能同时改变字符偏移和后续行号。
  let shift=0,lines=0,next=0;
  const updated=issues.map((item,index)=>{
    if(item.done)return item;
    while(next<edits.length&&edits[next].end<=item.start){
      const {suggestion,quote}=edits[next++];
      shift+=suggestion.length-quote.length;
      lines+=suggestion.split('\n').length-quote.split('\n').length;
    }
    const start=item.start+shift;
    if(chosen.has(index))return {...item,start,end:start+item.suggestion.length,line:item.line+lines,done:'已采用'};
    if(next<edits.length&&edits[next].start<item.end)return {...item,done:'需重新校对'};
    return {...item,start,end:item.end+shift,line:item.line+lines};
  });
  return {draft,issues:updated};
}

// 手动输入只取消实际碰到的建议。其余位置按编辑前后的公共前后缀平移。
export function rebaseIssues(before,after,issues){
  if(before===after)return issues;
  let start=0,end=before.length,tail=after.length;
  while(start<end&&start<tail&&before[start]===after[start])start++;
  while(end>start&&tail>start&&before[end-1]===after[tail-1]){end--;tail--;}
  const shift=tail-end;
  const lineDelta=after.slice(start,tail).split('\n').length-before.slice(start,end).split('\n').length;
  return issues.flatMap(item=>{
    if(item.done||item.end<=start)return [item];
    if(item.start<end)return [];
    const moved={...item,start:item.start+shift,end:item.end+shift,line:item.line+lineDelta};
    return after.slice(moved.start,moved.end)===item.quote?[moved]:[];
  });
}
