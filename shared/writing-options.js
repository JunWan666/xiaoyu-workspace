// 文章类型决定面板内容。偏好由服务端按当前类型拼接，原始附加要求保持独立。
export const writingTypes = {
  article: {
    name:'普通文章', tab:'行文与措辞',
    fields:[
      {key:'tone',label:'行文语气',choices:[
        ['original','沿用原文',''],
        ['casual','自然口语','用日常说话的方式表达，保留原文人称，不刻意添加称呼或语气词。'],
        ['formal','简洁正式','用简洁、正式的书面表达，保留事实和限定条件。'],
      ]},
      {key:'wording',label:'措辞偏好',choices:[
        ['original','沿用原文',''],
        ['concise','精简重复','删去重复表达和多余修饰，保留独立信息。'],
        ['simple','通俗易懂','用容易理解的词语解释原意，保留专有名词和技术数据。'],
      ]},
    ],
  },
  novel: {
    name:'小说', tab:'叙事与对白',
    fields:[
      {key:'pace',label:'叙事节奏',choices:[
        ['original','沿用原文',''],
        ['brisk','紧凑明快','收紧叙事节奏，减少重复动作和解释，保持情节顺序和人物关系。'],
        ['calm','舒缓细腻','让叙述更舒缓，保留原有感受与细节，不添加新事件。'],
      ]},
      {key:'dialogue',label:'对白语气',choices:[
        ['original','沿用原文',''],
        ['spoken','口语自然','按人物身份润色对白，贴近日常口语，不改变说话人和对白原意。'],
        ['restrained','简短克制','让对白简短克制，保留角色称谓和语气差异。'],
      ]},
    ],
  },
  tutorial:{name:'Markdown 教程',tab:'格式保护',format:'markdown'},
  html:{name:'HTML 文档',tab:'格式保护',format:'html'},
};

export function writingOptions(values){
  const settings={};
  for(const [id,type] of Object.entries(writingTypes)){
    if(!type.fields)continue;
    settings[id]={};
    for(const {key,choices} of type.fields){
      const chosen=values?.[id]?.[key];
      settings[id][key]=choices.some(([k])=>k===chosen)?chosen:choices[0][0];
    }
  }
  return settings;
}

export function writingInstructions(genre,settings,extra){
  const lines=(writingTypes[genre]?.fields||[]).map(({key,choices})=>
    choices.find(([id])=>id===settings?.[genre]?.[key])?.[2]);
  if(typeof extra==='string')lines.push(extra.trim());
  return lines.filter(Boolean).join('\n');
}
