// 只保存原文中的 UTF-16 偏移和报告数值。PDF 原件、登录信息和页眉页脚不入库。
export const reportBand = score => score < 0.5 ? 'human' : score < 0.99 ? 'suspect' : 'ai';
const compact = s => s.replace(/\s+/gu, '');
const mismatch = '报告与当前原文不一致，请使用送检时的完整原文和对应 PDF。';
const malformed = '未识别到完整的片段表和详情，请使用包含片段明细的文字版 PDF 检测报告。';
const check = (ok, message = malformed) => { if (!ok) throw new Error(message); };
const boundary = (s,i) => i === s.length || !/[\uDC00-\uDFFF]/.test(s[i]);

// 不同编辑器可能增删引用内的空行，或根据列宽重排表格分隔线。
// 只在原稿可确认的 Markdown 位置对齐，代码块、表格内容、命令和普通正文仍逐字核对。
function alignMarkdown(text, details) {
  let pdfFence = null;
  const pieces = details.map(d => d.body.filter((line,i,lines) => {
    const marker = line.match(/^(\x60{3,}|~{3,})/)?.[1];
    if (marker && !pdfFence) pdfFence = marker;
    else if (marker && marker[0] === pdfFence[0] && marker.length >= pdfFence.length) pdfFence = null;
    return pdfFence || !(line === '>' && lines[i-1]?.startsWith('>') && lines[i+1]?.startsWith('>'));
  }).join(''));
  const pdf = pieces.join('');
  let cursor = 0, src = 0, fence = null;
  const ends = [];
  const positions = new Map();
  let end = 0;
  for (const part of pieces) {
    check(part.length, mismatch);
    end += part.length;
    positions.set(end, ends.length);
    ends.push(null);
  }
  const lines = text.split('\n');
  for (const [index,line] of lines.entries()) {
    const marker = line.match(/^ {0,3}(\x60{3,}|~{3,})/)?.[1];
    const divider = !fence && /^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/.test(line);
    const emptyQuote = !fence && line.trim() === '>' && lines[index-1]?.trimStart().startsWith('>')
      && lines[index+1]?.trimStart().startsWith('>');
    if (marker && !fence) fence = marker;
    else if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
    if (!emptyQuote) {
      for (let i=0; i<line.length; i++) {
        if (/\s/u.test(line[i])) continue;
        if (divider && line[i] === '-') {
          const from = cursor;
          while (pdf[cursor] === '-') cursor++;
          check(cursor-from >= 3, mismatch);
          while (line[i+1] === '-') i++;
        } else {
          check(line[i] === pdf[cursor], mismatch);
          cursor++;
        }
        if (positions.has(cursor)) ends[positions.get(cursor)] = src+i+1;
      }
    }
    src += line.length+1;
  }
  check(cursor === pdf.length && ends.every(n=>n!=null),mismatch);
  ends[ends.length-1] = text.length;
  return ends;
}

// 片段表与明细分别读取并互证。浏览器打印 PDF 可能把表格排在文本对象的最后。
export function matchReport(lines, source) {
  const text = source.replace(/\r\n?/g, '\n');
  check(text.trim(), '请先导入或粘贴原文，再选择对应的 PDF。');
  const rows = [], details = [];
  let title = false, current = null;
  for (const line of lines) {
    const s = compact(line);
    if (!s) continue;
    if (/AI生[成]?检测报告/i.test(s.normalize('NFKC'))) title = true;
    const header = s.match(/^NO[.．](\d+)片段(\d+)AIGC值[:：]?([01](?:\.\d+)?)$/i);
    if (header) {
      check(header[1] === header[2] && +header[1] === details.length + 1);
      current = { score: +header[3], body: [] };
      details.push(current);
    } else if (current) {
      current.body.push(s);
    } else {
      const row = s.match(/^(\d+)片段\1(\d+(?:\.\d+)?)%(\d+)([01]\.\d+)$/);
      if (!row) continue;
      check(+row[1] === rows.length + 1);
      rows.push({ percent: +row[2], chars: +row[3], score: +row[4] });
    }
  }
  check(title && rows.length && rows.length === details.length);
  const bodies = details.map((d, i) => {
    check(d.score === rows[i].score && d.body.length);
    return d.body.join('');
  });
  if (bodies.join('') !== compact(text)) {
    const ends = alignMarkdown(text, details);
    const report = validateReport(rows.map((r,i) => ({...r,start:ends[i-1] ?? 0,end:ends[i]})),text);
    return {...report, alignedMarkdown:true};
  }

  // 优先按原字符数定位，兼容 UTF-16 与 Unicode 字符计数。仅空白发生变化时逐字对齐。
  const total = rows.reduce((n,r) => n + r.chars, 0);
  const chars = Array.from(text);
  let pos = 0, cp = 0;
  const segments = rows.map((r, i) => {
    const start = pos;
    let end = total === text.length ? start + r.chars : -1;
    if (total !== text.length && total === chars.length) end = start + chars.slice(cp,cp+r.chars).join('').length;
    cp += r.chars;
    if (i === rows.length-1) end = text.length;
    if (end <= start || !boundary(text, end) || compact(text.slice(start,end)) !== bodies[i]) {
      let remaining = bodies[i].length;
      end = start;
      while (remaining && end < text.length) if (!/\s/u.test(text[end++])) remaining--;
      check(!remaining && compact(text.slice(start,end)) === bodies[i], mismatch);
    }
    pos = end;
    return { ...r, start, end };
  });
  return validateReport(segments, text);
}

export function validateReport(segments, text) {
  check(Array.isArray(segments) && segments.length && segments.length <= text.length);
  let offset = 0, total = 0;
  const counts = { human: 0, suspect: 0, ai: 0 };
  const shares = { ...counts };
  const clean = segments.map(row => {
    check(row && typeof row === 'object');
    const {start, end, score, percent, chars} = row;
    check(start === offset && Number.isInteger(end) && end > start && end <= text.length && boundary(text,end));
    check(Number.isFinite(score) && score >= 0 && score <= 1 && Number.isFinite(percent) && percent >= 0 && percent <= 100);
    const length = Array.from(compact(text.slice(start,end))).length;
    check(Number.isSafeInteger(chars) && length > 0 && chars >= length);
    total += chars;
    counts[reportBand(score)] += chars;
    shares[reportBand(score)] += percent;
    offset = end;
    return {start,end,score,chars,percent};
  });
  check(offset === text.length && Number.isSafeInteger(total));
  check(clean.every(r => Math.abs(r.chars / total * 100 - r.percent) <= 0.011));
  // 每个片段已经四舍五入过。即便只差 0.01 个百分点，也按原始字符数重新计算。
  const byLength = Math.round((shares.human + shares.suspect + shares.ai) * 100) !== 10000;
  for (const key in shares) shares[key] = +(byLength ? counts[key] * 100 / total : shares[key]).toFixed(2);
  // 首页圆环合计为百分之百。独立舍入仍有尾差时，按各类别的小数余量分摊。
  const gap = 10000 - Object.values(shares).reduce((sum,n)=>sum+Math.round(n*100),0);
  if (gap) {
    const remainder = k => counts[k] * 10000 / total - Math.round(shares[k]*100);
    const [key] = Object.keys(shares).sort((a,b)=>gap*(remainder(b)-remainder(a)));
    shares[key] = +(shares[key] + gap/100).toFixed(2);
  }
  return { segments: clean, shares };
}

// 编辑范围按原文相交，绝不包含人工特征片段。合并相邻的黄、红区，避免在句中拆开。
export function reportRanges(segments, selection = null) {
  const ranges = [];
  for (const s of segments) {
    if (reportBand(s.score) === 'human') continue;
    const start = Math.max(s.start,selection?.start ?? 0);
    const end = Math.min(s.end,selection?.end ?? Infinity);
    if (end <= start) continue;
    if (ranges.at(-1)?.end === start) ranges.at(-1).end = end;
    else ranges.push({ start,end });
  }
  return ranges;
}
