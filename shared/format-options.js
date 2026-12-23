export const formatModes = [
  {id:'auto',label:'自动识别',title:'沿用文章类型和文件格式'},
  {id:'text',label:'纯文本改写',title:'按纯文本改写，不识别文档语法'},
  {id:'markdown',label:'Markdown改写',title:'按所选规则保留标题、代码和图片等元素'},
  {id:'html',label:'HTML改写',title:'识别标签，只改选定的文字内容'},
];

// 排列和勾选预设来自本机参考程序 6.1 的 Rewrite.Md 与 Rewrite.Html。
export const markdownGroups=[
  ['标题',Array.from({length:6},(_,i)=>['h'+(i+1),'H'+(i+1),'#'.repeat(i+1)+' '+ '一二三四五六'[i]+'级标题'])],
  ['代码',[['code','代码块','围栏和缩进代码']]],
  ['链接与媒体',[['links','链接','[文字](网址)'],['images','图片','![说明](图片地址)'],['autolinks','自动链接','<https://…>']]],
  ['结构块',[['tables','表格','| 列 A | 列 B |'],['quotes','引用','> 引用内容',false],['lists','列表','- 项目 / 1. 项目',false],['tasks','任务列表','- [ ] 待办 / - [x] 完成'],['breaks','分隔线','--- 或 ***'],['footnotes','脚注','文字[^1] 与脚注定义']]],
  ['特殊块',[['htmlBlocks','内嵌 HTML','<div>…</div>'],['yaml','YAML 头','--- title: … ---'],['formula','数学公式','$x²$ 或 $$…$$']]],
];
export const htmlGroups=[
  ['正文与结构',[['htmlHeadings','标题','h1 至 h6',false],['htmlTables','表格','table'],['htmlLinks','链接','链接文字'],['htmlImages','图片','图片替代文字'],['htmlCode','代码','pre、code、kbd']]],
  ['页面元素',[['htmlScriptStyle','脚本与样式','脚本与样式中的注释'],['htmlMetadata','元数据','标题、页面描述'],['htmlVectorMath','矢量图与公式','SVG 文字和公式注释'],['htmlMedia','媒体','音视频备用文字'],['htmlComments','注释','<!-- 注释 -->']]],
];
export const optionalRules=[['inline','行内代码','反引号内文字',false],['bold','加粗文字','成对的加粗标记',false],['captions','短图注','“如下图”等引导语']];
export const protectionOptions=[...markdownGroups,...htmlGroups].flatMap(([,items])=>items).concat(optionalRules);
export function formatRules(values={}){
  return Object.fromEntries(protectionOptions.map(([key,,,initial=true])=>[key,typeof values?.[key]==='boolean'?values[key]:initial]));
}
export function resetFormatRules(rules,format){
  const rows=(format==='html'?htmlGroups:markdownGroups).flatMap(([,items])=>items);
  if(format==='markdown')rows.push(...optionalRules);
  const defaults=formatRules();
  for(const [key] of rows)rules[key]=defaults[key];
}
