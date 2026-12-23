// 在浏览器中保留原包。只把可安全替换的正文交给写作台，原样复用样式、关系、媒体和页眉。
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import diff from 'fast-diff';

const ns='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const xmlSpace='http://www.w3.org/XML/1998/namespace';
const xmlPath='word/document.xml';

function plan(files){
  if(!files[xmlPath])throw Error('未找到 Word 正文，请选择未加密的 DOCX。');
  const xml=new DOMParser().parseFromString(strFromU8(files[xmlPath]),'application/xml');
  if(xml.querySelector('parsererror')||xml.documentElement.namespaceURI!==ns)throw Error('无法解析 Word 正文。');
  const units=[];
  const get=(el,tag)=>el.getElementsByTagNameNS(ns,tag);
  for(const p of get(xml,'p')){
    const style=get(p,'pStyle')[0]?.getAttributeNS(ns,'val')||'';
    if(/^(?:heading|title|标题|副标题|caption|目录|toc)/i.test(style))continue;
    let ancestor=p.parentElement,locked=false;
    while(ancestor){
      if(['tbl','txbxContent','sdt','del','ins','hyperlink'].includes(ancestor.localName)){locked=true;break;}
      ancestor=ancestor.parentElement;
    }
    if(locked||['hyperlink','drawing','object','pict','tab','br','cr','fldSimple','fldChar','instrText','ins','del','sdt','footnoteReference','endnoteReference','sym','lastRenderedPageBreak'].some(k=>get(p,k).length))continue;
    if(p.getElementsByTagNameNS('*','oMath').length)continue;
    const nodes=Array.from(get(p,'t'));
    const body=nodes.map(e=>e.textContent).join('');
    if(!/\p{Script=Han}/u.test(body)||/[\r\n]/.test(body))continue;
    units.push({body,nodes});
  }
  if(!units.length)throw Error('没有可改写的中文普通段落，标题、表格和带对象的段落会保留。');
  return {xml,units};
}

function patchRuns({body,nodes},text){
  if(text===body)return;
  let index=0,offset=0;
  const original=nodes.map(n=>n.textContent),out=nodes.map(()=>'');
  for(const [type,piece] of diff(body,text)){
    if(type===1){out[index]+=piece;continue;}
    let pos=0;
    while(pos<piece.length){
      if(offset===original[index].length && index+1<nodes.length){index++;offset=0;continue;}
      const n=Math.min(piece.length-pos,original[index].length-offset);
      if(!n)throw Error('Word 段落无法安全对齐，已停止导出。');
      if(type===0)out[index]+=piece.slice(pos,pos+n);
      pos+=n;offset+=n;
    }
  }
  nodes.forEach((e,i)=>{
    e.textContent=out[i];
    if(/^\s|\s$/.test(out[i]))e.setAttributeNS(xmlSpace,'xml:space','preserve');
  });
}

export async function readWord(file){
  let files,expanded=0,entries=0;
  try {
    files=unzipSync(new Uint8Array(await file.arrayBuffer()),{filter:f=>{
      expanded+=f.originalSize;
      if(++entries>2500 || expanded>96*1024**2 || /(^[\\/]|(?:^|[\\/])\.\.(?:[\\/]|$))/.test(f.name))throw Error('无法安全读取文档');
      return true;
    }});
  }catch{throw Error('DOCX 无法解包，请检查文件格式、大小和加密状态。');}
  const {units,xml}=plan(files);
  const text=units.map(u=>u.body).join('\n');
  return {text,count:units.length,exportBytes(output){
    const lines=output.replace(/\r\n?/g,'\n').split('\n');
    if(lines.length!==units.length)throw Error('改写后的段数变化，已停止写入 Word，请核对净稿。');
    units.forEach((unit,i)=>patchRuns(unit,lines[i]));
    const raw=new XMLSerializer().serializeToString(xml);
    return zipSync({...files,[xmlPath]:strToU8(raw)},{level:1});
  }};
}
