import {fromMarkdown} from 'mdast-util-from-markdown'
import {gfm} from 'micromark-extension-gfm'
import {gfmFromMarkdown} from 'mdast-util-gfm'
import {frontmatter} from 'micromark-extension-frontmatter'
import {frontmatterFromMarkdown} from 'mdast-util-frontmatter'
import {math} from 'micromark-extension-math'
import {mathFromMarkdown} from 'mdast-util-math'

const parser={
  extensions:[gfm(),math(),frontmatter(['yaml'])],
  mdastExtensions:[gfmFromMarkdown(),mathFromMarkdown(),frontmatterFromMarkdown(['yaml'])],
};

export function markdownRanges(text,rules){
  const tree=fromMarkdown(text,parser);
  const spans=[];
  const add=(start,end,kind)=>{if(end>start)spans.push({start,end,kind});};
  function visit(node){
    const {start:{offset:start},end:{offset:end}}=node.position;
    const raw=()=>text.slice(start,end);
    let key;
    switch(node.type){
      case 'heading': key='h'+node.depth;break;
      case 'code':key='code';break;
      case 'image':case 'imageReference':key='images';break;
      case 'linkReference':case 'definition':key='links';break;
      case 'link':key=raw().startsWith('[')?'links':'autolinks';break;
      case 'blockquote':key='quotes';break;
      case 'listItem':key=typeof node.checked==='boolean'?'tasks':'lists';break;
      case 'table':key='tables';break;
      case 'footnoteDefinition':case 'footnoteReference':key='footnotes';break;
      case 'thematicBreak':key='breaks';break;
      case 'html':key='htmlBlocks';break;
      case 'yaml':key='yaml';break;
      case 'inlineMath':case 'math':key='formula';break;
      case 'strong':key='bold';break;
      case 'inlineCode':key='inline';break;
    }
    if(key&&rules[key]){
      // 子列表按自己的类型判断，避免保护了父列表就连带锁定另一种列表。
      if(node.type==='listItem' && node.children.some(c=>c.type==='list')){
        let cursor=start;
        for(const c of node.children.filter(c=>c.type==='list')){
          add(cursor,c.position.start.offset,key);visit(c);cursor=c.position.end.offset;
        }
        add(cursor,end,key);
      }else add(start,end,key);
      return;
    }
    for(const child of node.children||[])visit(child);
  }
  visit(tree);
  // 内联 HTML 的开始、结束标签常是两个独立节点，成对保护中间文字。
  if(rules.htmlBlocks){
    const tags=new Map();
    for(const tag of spans.filter(p=>p.kind==='htmlBlocks')){
      const raw=text.slice(tag.start,tag.end);
      const m=raw.match(/^<(\/?)([a-z][\w:-]*)\b[^>]*>$/i);
      if(!m||/\/>$/.test(raw))continue;
      const k=m[2].toLowerCase();
      if(m[1]){
        const begin=tags.get(k)?.pop();
        if(begin!=null)add(begin,tag.end,'htmlBlocks');
      }else{
        if(!tags.has(k))tags.set(k,[]);
        tags.get(k).push(tag.start);
      }
    }
  }
  return spans.sort((a,b)=>a.start-b.start || b.end-a.end);
}

export function maskMarkdown(text,rules,replace){
  const spans=markdownRanges(text,rules);
  // 常见的非标准表格、单独的引用式链接和未声明脚注也能保留原位置。
  const extra=[
    // Typora 等编辑器允许目标含空格，标准解析器可能只返回普通文字。
    ['images',/!\[[^\]\n]*\]\((?:[^()\r\n]|\([^()\r\n]*\))*\)/g],
    ['links',/(?<!!)\[[^\]\n]*\]\((?:[^()\r\n]|\([^()\r\n]*\))*\)/g],
    ['inline',/\x60+[^\x60\n]+\x60+/g],
    ['tables',/^[ \t]*\|.*\|[ \t]*\r?$/gm],
    ['formula',/\\\[[\s\S]*?\\\]|\\\([^\n]*?\\\)/g],
    ['footnotes',/\[\^[^\]\r\n]+\]/g],
    ['links',/(?<!!)\[[^\]\n]+\]\[[^\]\n]*\]/g],
    ['images',/!\[[^\]\n]*\]\[[^\]\n]*\]/g],
    ['autolinks',/https?:\/\/[^\s<>，。！？\])]+/gi],
  ];
  for(const [kind,pattern] of extra){
    if(kind!=='inline'&&!rules[kind])continue;
    for(const match of text.matchAll(pattern)){
      const start=match.index,end=start+match[0].length;
      spans.push({start,end,kind});
    }
  }
  spans.sort((a,b)=>a.start-b.start||b.end-a.end);
  let result='',offset=0;
  for(const {start,end} of spans){
    if(start<offset)continue;
    result+=text.slice(offset,start)+replace(text.slice(start,end));
    offset=end;
  }
  return result+text.slice(offset);
}
