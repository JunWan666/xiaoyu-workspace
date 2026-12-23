import {previewPrefix} from './preview-output.js';
import { segmentLevels } from '../../shared/rewrite.js';
import { editFraction } from './edit-review.js';

const marker = /\[\[MD_+\d+\]\]/g;
const ordinal = /〔\d+〕/g;
const size = text => Array.from(text.replace(marker,'').replace(/[\s\p{P}]/gu,'')).length;
const negatives = /不能|禁止|不要|不必|不用|无需|不可|不得|不需要|不允许|别(?:再|把|去|用|选|点|忘|填|开|关|带|改)/;
const instruction = '换一种说法，保留原意、操作顺序、名称和数值，只返回这一段。';

// 按句末标点切分，优先在逗号处拆开长句，保留不足 8 个单元的尾片。
// Markdown 外层结构仍由 markdown.js 负责。
const sentenceEnd = /[；;。！？!?]+|……|…+/u;
const commaEnd = /[，,、]+/gu;
export const segmentPrompt = '将下面的文本改写成意思相同但表达不同的版本，看起来像人类写的而不是AI生成的。';

function splitLongSegment(part) {
  if (part.length <= 80) return [part];
  const commas = [];
  let cursor = 0;
  for (const match of part.matchAll(commaEnd)) {
    const end = match.index + match[0].length;
    commas.push(part.slice(cursor, end));
    cursor = end;
  }
  if (cursor < part.length) commas.push(part.slice(cursor));
  if (commas.length <= 1) {
    const chunks = [];
    for (let at = 0; at < part.length; at += 80) chunks.push(part.slice(at, at + 80));
    return chunks;
  }
  return commas.flatMap(chunk => chunk.length > 80 ? splitLongSegment(chunk) : [chunk]);
}

export function splitRewriteText(text) {
  const output = [];
  let pending = '';
  const flush = () => {
    if (!pending) return;
    output.push(pending);
    pending = '';
  };
  const accept = part => {
    if (!part) return;
    if (part.length > 80) {
      flush();
      for (const chunk of splitLongSegment(part)) accept(chunk);
      return;
    }
    if (part.length < 11) {
      pending += part;
      return;
    }
    flush();
    output.push(part);
  };
  const lines = String(text ?? '').replace(/\r\n?/gu, '\n').split('\n');
  for (const line of lines) {
    if (!line) {
      flush();
      output.push(line);
      continue;
    }
    let cursor = 0;
    for (const match of line.matchAll(new RegExp(sentenceEnd.source, 'gu'))) {
      const end = match.index + match[0].length;
      accept(line.slice(cursor, end));
      cursor = end;
    }
    if (cursor < line.length) accept(line.slice(cursor));
    flush();
  }
  return output;
}

// 每段独立编号，模型看不到链接、路径或命令。输入中已有同形符号时也作为固定内容保护。
function mask(body) {
  const tokens = [];
  const content = body.replace(/\[\[MD_+\d+\]\]|〔\d+〕/g, part => '〔'+tokens.push(part)+'〕');
  function decode(output, partial=false) {
    if (partial) output=output.replace(/〔\d*$/u,'');
    let count = 0, invalid = false;
    const line = output.replace(ordinal, token=>{
      count++;
      if (token !== '〔'+count+'〕' || count>tokens.length) invalid=true;
      return tokens[count-1] ?? '';
    });
    if (invalid || (!partial && count!==tokens.length)) return null;
    return line;
  }
  return {content,decode};
}

function additionalIssue(body,line) {
  const count = size(body);
  if (count >= 12 && (size(line) < count*.62 || size(line) > count*1.6)) return '本地改写过短或扩写过多';
  if (/选(?:择|中|好|取)?(?:了|一个|好)?(?:输出|保存|安装|下载)?(?:目录|文件夹|路径)/.test(body) && !/选|指定|设置(?:好|为)/.test(line)) return '选择目录或路径的步骤可能缺失';
  if (/(?:^|[^*])\*\*(?!\*)/u.test(line) && (line.match(/\*\*/g)||[]).length%2) return '加粗标记未配对';
  if (negatives.test(body) !== negatives.test(line)) return '否定或限制条件可能变化';
  if (/[\p{Script=Han}]/u.test(body) && !/[\p{Script=Han}]/u.test(line)) return '中文正文缺失';
  if (/^(?:改写后|改写结果|以下是|好的[，,]|原文[：:])/.test(line) && !body.startsWith(line.slice(0,3))) return '模型返回了额外说明';

  return '';
}

export function segmentMessages(content,system) {
  return [...(system ? [{role:'system',content:system}] : []),{role:'user',content}];
}

// 独立的小标题没有可改写的正文。保留它在原文中的位置，继续处理后面的段落。
function isLabel(body) {
  const label=body.trim().replace(/\*\*|__/g,'');
  return /^(?:[\p{Script=Han}]{1,6}|[a-zA-Z]{1,10}[\p{Script=Han}]{1,4})[：:]$/u.test(label);
}

// 只检查新增文字产生的循环，忽略相邻词间空格，原文已有的重复保留。
function hasLoop(text,source,from=0) {
  const tail=text.slice(Math.max(0,from-192));
  const runs=/(.)\1{7,}|(.{2,3})\2{3,}|(.{4,64})\3{2,}/gu;
  for(const match of tail.matchAll(runs)){
    const unit=match[1]||match[2]||match[3];
    if(!/\p{L}/u.test(unit) || source.includes(match[0]))continue;
    return true;
  }
  return false;
}

// 直接用原文生成每个候选，避免连续转述放大事实偏差。只发布通过工作台校验的文本。
export async function rewriteSegment(item, options) {
  const {strength,extra,generate,validate,preview,signal,phase,previewInterval=65,fixedPrompt=false,safeFallback=true} = options;
  const {body} = item;
  if (!/\p{Script=Han}/u.test(body)) return {item,line:body,raw:body,skip:true};
  if (isLabel(body)) return {item,line:body,raw:body,label:true};
  if (item.segmentShort || body.length < 8) return {item,line:body,raw:body,skip:true};
  const policy = segmentLevels[strength-1];
  const {content,decode} = mask(body);
  const length = size(body);
  const source=content.replace(/\s/g,'');
  const loopReason='模型连续重复输出，已中止本段';
  async function attempt(retry) {
    const system = [fixedPrompt ? segmentPrompt : '', retry ? instruction : '', extra?.trim()].filter(Boolean).join('\n');
    let stream='',last=-Infinity,shown='';
    let raw;
    const attemptSignal=new AbortController();
    let rejected='',compactStream='';
    const fallback=reason=>({item,line:body,raw:'',reason,change:0});
    const maxLength=Math.max(180,body.length*3+40);
    try {
      raw=await generate(content,system,delta=>{
        if(signal?.aborted || rejected)return;
        stream+=delta;
        const from=compactStream.length;
        compactStream+=delta.replace(/\s/g,'');
        if(stream.length>maxLength || /\n\s*\n\s*\S/.test(stream)){
          rejected='模型扩写过多或返回多段，已中止本段';
        }else if(hasLoop(compactStream,source,from)){
          rejected=loopReason;
        }
        if(rejected){
          attemptSignal.abort();
          return;
        }
        if (retry || !preview || performance.now()-last < previewInterval) return;
        // 短行和开始重复的词组等校验后再显示，避免预览连续刷屏。
        if(length<6)return;
        last=performance.now();
        const stable=previewPrefix(stream.trimStart(),content);
        const partial=stable.includes('[[MD_') ? null : decode(stable,true);
        if(partial&&partial.length>shown.length&&!/[\r\n]/.test(partial)){shown=partial;preview(partial);}
      },retry?'retry':'direct',attemptSignal.signal);
    } catch(error) {
      signal?.throwIfAborted();
      if(!rejected && error.code!=='MODEL_LENGTH')throw error;
      return fallback(rejected||'本段超过模型输出上限');
    }
    signal?.throwIfAborted();
    if(rejected || !raw?.trim())return fallback(rejected||'本段没有可用的正文');
    if(raw!==stream && hasLoop(raw.replace(/\s/g,''),source))return fallback(loopReason);
    const decoded=raw.includes('[[MD_') ? null : decode(raw.trim());
    const line=decoded || body;
    const change=editFraction(body,line)*100;
    const reason=decoded===null ? '行内标记缺失或顺序改变' :
      /[\r\n]/.test(line) ? '模型改变了分段' : validate(line) || additionalIssue(body,line);
    // 只有幅度超标时按选定力度自动保留，不混入数字、格式错误的人工复核列表。
    if (safeFallback && !reason && change > policy.limit) return {item,line:body,limited:true,change:0,raw:body};
    return {item,line,reason,change,raw:decoded ?? ''};
  }
  const first=await attempt(false);
  if (first.reason===loopReason || !policy.retryBelow || length<18 || (!first.reason && first.change>=policy.retryBelow)) return first;
  phase();
  const second=await attempt(true);
  if (second.reason || second.limited || (!first.reason && second.change<=first.change)) return first;
  return second;
}
