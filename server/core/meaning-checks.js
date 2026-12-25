// 区分缩写与跨词边界的偶然重合，避免把正常的“参与”“报名”当成错误。
const segmenter=new Intl.Segmenter('zh',{granularity:'word'});
const concepts=[
  {
    source:/(?:改|调)参(?!数|与|加|选|赛|考|观|会|展|演|军|照|股|谋|议|评|试)/u,
    expansion:'调整参数',
    valid:/参数|(?:调|改)参(?!与|加|选|赛|考|观|会|展|演|军|照|股|谋|议|评|试)/u,
    conflict:/参(?:与|加|选|赛|考|观|会|展|演|军|照|股|谋|议|评|试)|报名|投票|候选人/u,
  },
  {
    source:/(?:调|改)价(?!格|值|位|目|款)/u,
    expansion:'调整价格',
    valid:/价格|定价|售价|(?:调|改)价(?!值|目)/u,
    conflict:/价值观|价目表|评价/u,
  },
];

function matches(text,rule){
  const match=rule.source.exec(text);
  if(!match)return null;
  // 原本就是长词的一部分时不做扩展，如“修改参与者”。
  if(match.index>0 && /[修更调]/u.test(text[match.index-1]) && match[0][0]==='改')return null;
  return match[0];
}

export function termExpansion(text){
  for(const rule of concepts){
    const from=matches(text,rule);
    if(from)return {from,to:rule.expansion};
  }
}

// 只在短标记末尾的两个字被分属两个更长的词时报警。
// 原词完整保留、同义改述未命中此字面模式时，仍由语义核对判断。
function brokenBoundary(original,revised,keep){
  if(!keep?.length)return '';
  for(const phrase of keep){
    if(!/^\p{Script=Han}{2,10}$/u.test(phrase) || !original.includes(phrase) || revised.includes(phrase))continue;
    const tail=phrase.slice(-2);
    if(!revised.includes(tail) || termExpansion(tail))continue;
    const words=[...segmenter.segment(phrase)];
    if(words.at(-1)?.segment.length!==1 || words.at(-2)?.segment.length!==1)continue;
    const targets=[...segmenter.segment(revised)];
    const split=targets.find((word,i)=>word.segment.length>1 && word.segment.endsWith(tail[0]) &&
      targets[i+1]?.segment.length>1 && targets[i+1].segment.startsWith(tail[1]));
    if(split && revised.indexOf(tail)===revised.lastIndexOf(tail))return '关键短语「'+phrase+'」可能被拆成了不同词义';
  }
  return '';
}

export function meaningIssue(original,revised,keep){
  for(const rule of concepts){
    const term=matches(original,rule);
    if(!term)continue;
    const conflict=rule.conflict.exec(revised)?.[0];
    if(conflict && !original.includes(conflict) && !rule.valid.test(revised)){
      return '「'+term+'」的动作对象被改成了「'+conflict+'」';
    }
  }
  // 区分“某属性的产品”和“某人做了发布动作”，只在原文没有该动作时拦截。
  if(/开源(?:的)?(?:[\p{Script=Han}]{0,6})(?:工具|框架|软件|平台|项目|库|模型)/u.test(original) &&
    /适配|支持|兼容/u.test(original) &&
    (revised.match(/开源了/g)||[]).length>(original.match(/开源了/g)||[]).length){
    return '把开源属性改成了新增的开源动作';
  }
  const required=/(?<!不|无|非|无需|没有|不是|并不|按)(?:要求|必须|强制|务必)/u;
  if(/建议|推荐|舒适线/u.test(original) && !required.test(original) && required.test(revised) &&
     !/没有硬性要求|不作硬性要求|不做硬性要求|无强制要求/u.test(revised))return '把建议或参考条件改成了硬性要求';
  return brokenBoundary(original,revised,keep);
}
