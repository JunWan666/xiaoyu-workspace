// 只处理单个片段的临时快照。校验、重试、保存始终使用模型的完整返回值。
export function previewPrefix(text,original=''){
  if(!text||text.length<4)return text;
  const source=original.replace(/\s/gu,'');
  const compact=text.replace(/\s/gu,'');
  if(source.startsWith(compact))return text;

  // 忽略分词时带入的空格，但按原字符串的位置裁剪，保留首份及后续新句。
  const offsets=[0];
  for(let i=0;i<text.length;i++){
    if(!/\s/u.test(text[i]))offsets.push(i+1);
  }
  const cuts=[];
  for(const match of compact.matchAll(/(.{2,96}?)(?:\1)+/gu)){
    const unit=match[1];
    if(!/\p{L}/u.test(unit)||source.includes(match[0]))continue;
    let keep=unit.length;
    while(keep+unit.length<match[0].length&&source.includes(match[0].slice(0,keep+unit.length)))keep+=unit.length;
    cuts.push([offsets[match.index+keep],offsets[match.index+match[0].length]]);
  }
  for(const [a,b] of cuts.reverse())text=text.slice(0,a)+text.slice(b);

  // 刚过标点就又开始输出上一句时，先等下一帧。若新句分岔，下一次快照会正常显示。
  const tail=text.match(/[，。！？；、,.!?:：]\s*([^，。！？；、,.!?:：]{2,96})$/u);
  if(tail){
    const prefix=text.slice(0,tail.index).replace(/\s/gu,'').slice(-192);
    const fragment=tail[1].replace(/\s/gu,'');
    if(fragment.length>=2&&/\p{L}/u.test(fragment)&&prefix.includes(fragment)
        &&!source.includes(prefix.slice(-12)+tail[0].replace(/\s/gu,''))){
      return text.slice(0,tail.index+1);
    }
  }
  return text;
}
