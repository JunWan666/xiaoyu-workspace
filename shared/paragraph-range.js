// 段号从 1 开始。原文和结果的片段之间只能有相同的空白，不能越过固定结构或未改写的正文。
export function paragraphRange(units,first,last,source,output){
  if(!Number.isInteger(first)||!Number.isInteger(last)||first<1||last<first||last>units.length)return null;
  const start=units[first-1],end=units[last-1];
  if(first===last)return start;
  for(let i=first;i<last;i++){
    const left=units[i-1],right=units[i];
    if(left.source[1]>right.source[0]||left.output[1]>right.output[0])return null;
    const gap=source.slice(left.source[1],right.source[0]);
    if(gap.trim()||gap!==output.slice(left.output[1],right.output[0]))return null;
  }
  return {source:[start.source[0],end.source[1]],output:[start.output[0],end.output[1]]};
}

export function selectedUnits(units,output,start,end){
  if(start!==end){
    const text=output.slice(start,end);
    if(!text.trim())return null;
    start+=text.length-text.trimStart().length;
    end-=text.length-text.trimEnd().length;
  }
  const first=units.findIndex(({output:[a,b]})=>a<=start&&(start===end?start<=b:start<b));
  if(first<0)return null;
  let last=first;
  while(last<units.length&&units[last].output[1]<end)last++;
  if(last===units.length||units[last].output[0]>end)return null;
  return {first:first+1,last:last+1};
}
