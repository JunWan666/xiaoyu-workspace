// 页面和模型共用检查范围，避免两边的说明不一致。
export const checks={
  language:[
    ['错别字','错字、漏字和同音误用'],
    ['语法','成分残缺、搭配不当和语序问题'],
    ['标点','断句、引号和括号配对'],
    ['术语','专有名词和术语的前后写法']
  ],
  compare:[
    ['语义变化','事实、数值、单位、否定条件和操作顺序'],
    ['遗漏','改写时丢失的信息或操作'],
    ['新增','原文没有依据的说法'],
    ['术语','产品名和技术术语是否被替换']
  ]
};

// 比较整句是否照抄时忽略空格及标点。数字、单位、短术语常常只有一种正确写法。
export function wording(text){
  return text.normalize('NFKC').replace(/[\s\p{P}]/gu,'');
}

export function repeatsSource(phrase,originalQuote){
  if(!phrase||!originalQuote)return false;
  const normalized=wording(originalQuote);
  return (normalized.length>=8 || /[。！？!?]$/u.test(originalQuote.trim()))
    && normalized===wording(phrase);
}

// 仅核对能够从文字直接识别的内容，语义仍需由作者复核。
export function matchingDetails(source,candidate){
  const literals=value=>Array.from(value.matchAll(/`[^`\n]+`|https?:\/\/[^\s)\]，。！？]+|\d+(?:[.:]\d+)*(?:[ \t]*(?:%|％|毫秒|秒|分钟|小时|天|周|个月|年|次|个|条|[KMGT]i?B|Hz|ms|fps))?/gi),
    ([s])=>/^\d/.test(s)?s.replace(/[ \t]/g,'').replace('％','%'):s).join('\n');
  const negative=/(不能|不得|禁止|不要|不允许|无需|不必|不用|不可|不应该|不支持|不可以|请勿|严禁|别再|没法|无法)/;
  return literals(source)===literals(candidate)&&negative.test(source)===negative.test(candidate);
}
