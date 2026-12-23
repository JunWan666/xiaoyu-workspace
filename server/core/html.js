import { parse } from 'parse5';
import { formatRules } from '../../shared/format-options.js';

const tags={
  htmlHeadings:'h1 h2 h3 h4 h5 h6',
  htmlMetadata:'title meta',
  htmlTables:'table',
  htmlLinks:'a',
  htmlImages:'img picture',
  htmlCode:'pre code kbd samp',
  htmlVectorMath:'svg math',
  htmlMedia:'audio video object canvas',
  htmlScriptStyle:'script style',
};
const groups=new Map(Object.entries(tags).flatMap(([key,list])=>list.split(' ').map(name=>[name,key])));

export function htmlPlan(text,ranges,options){
  const rules=formatRules(options);
  const root=parse(text,{sourceCodeLocationInfo:true,scriptingEnabled:true});
  const spans=[];
  function add(start,end,kind='text'){
    const raw=text.slice(start,end);
    for(const part of raw.matchAll(/[^\r\n]+/g)){
      const from=start+part.index,to=from+part[0].length;
      for(const r of ranges){
        if(r.end<=from)continue;
        if(r.start>=to)break;
        const a=Math.max(from,r.start),b=Math.min(to,r.end);
        const str=text.slice(a,b),body=str.trim();
        if(!/\p{Script=Han}/u.test(body))continue;
        const begin=a+str.length-str.trimStart().length;
        spans.push({begin,end:begin+body.length,body,kind});
      }
    }
  }
  function walk(node){
    const group=groups.get(node.tagName),loc=node.sourceCodeLocation;
    if(rules[group] || ['template','noscript','textarea','iframe','select'].includes(node.tagName) ||
       node.attrs?.some(a=>a.name==='translate'&&a.value==='no'))return;
    if(loc && node.nodeName==='#comment'){
      const raw=text.slice(loc.startOffset,loc.endOffset);
      if(!rules.htmlComments && raw.startsWith('<!--')&&raw.endsWith('-->'))add(loc.startOffset+4,loc.endOffset-3,'comment');
      return;
    }
    if(loc && node.nodeName==='#text'){
      const parent=node.parentNode?.tagName;
      if(parent==='script'||parent==='style'){
        // 不把可执行代码、字符串或样式交给模型。只允许独立的说明注释。
        const raw=text.slice(loc.startOffset,loc.endOffset);
        if(/^\s*\/\*[^*]*\*\/\s*$/u.test(raw))
          add(loc.startOffset+raw.indexOf('/*')+2,loc.startOffset+raw.lastIndexOf('*/'),'comment');
      }else if(!['script','style'].includes(parent))add(loc.startOffset,loc.endOffset);
    }
    if(loc?.attrs){
      const attr=node.tagName==='img'?'alt':node.tagName==='meta'&&node.attrs.some(a=>a.name==='name'&&a.value==='description')?'content':'';
      const a=loc.attrs[attr];
      if(a){
        const raw=text.slice(a.startOffset,a.endOffset),m=raw.match(/^[\w:-]+\s*=\s*(["'])([\s\S]*)\1$/);
        if(m)add(a.endOffset-1-m[2].length,a.endOffset-1,'attribute');
      }
    }
    for(const child of node.childNodes||[])walk(child);
  }
  walk(root);
  spans.sort((a,b)=>a.begin-b.begin);
  let offset=0;
  const batches=[];
  for(const {begin,end,body,kind} of spans){
    if(begin<offset)continue;
    batches.push([{before:text.slice(offset,begin),body,section:'',blocks:[],html:true,htmlKind:kind}]);
    offset=end;
  }
  return {batches,tail:text.slice(offset),pattern:/\[\[MD_+\d+\]\]/g,restore:s=>s};
}
export function htmlIssue(body,line,kind){
  const entities=s=>(s.match(/&(?:#[0-9]+|#x[\da-f]+|[a-z][\da-z]+);/gi)||[]).join('|');
  if((kind==='attribute' && /["']/.test(line)) || (kind==='comment' && /--|\*\/|\/\*/.test(line)))return 'HTML 内容分隔符发生变化';
  if(/[<>]/.test(line) || entities(body)!==entities(line) || (body.match(/&/g)||[]).length!==(line.match(/&/g)||[]).length)return 'HTML 标签或字符实体发生变化';
  return '';
}
