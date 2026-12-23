import { reportBand } from './detection-report.js';

// 两份报告各自匹配自己的稿件。仅比较能唯一定位的完整片段，不能用片段序号直接相减。
function linePositions(lines) {
  const positions = new Map();
  for (const [i,line] of lines.entries()) {
    if (!line.trim()) continue;
    positions.set(line,positions.has(line) ? -1 : i);
  }
  return positions;
}

const normalize = text => text.replace(/\r\n?/g, '\n');
function uniqueOffset(text, part) {
  const at = text.indexOf(part);
  if (at < 0 || text.indexOf(part, at + 1) >= 0) return -1;
  return at;
}

// 表格分隔线会占满预览。仅在摘录里省略，计数仍使用原始字符。
function excerpt(text, limit=100) {
  const compact = text.replace(/^[ \t|:-]*-{3,}[ \t|:-]*$/gm,'').replace(/\s+/g,' ').trim();
  if (!compact) return '（空白或表格分隔线）';
  const chars = Array.from(compact);
  return chars.length > limit ? chars.slice(0,limit).join('') + '…' : compact;
}

export function compareReports(before, after) {
  const a = normalize(before.text), b = normalize(after.text);
  const left = before.report.segments, right = after.report.segments;
  const changes = [], unaligned = [];
  let matched = 0, stableGreen = 0, matchedGreen = 0, lostGreen = 0, gainedGreen = 0;
  // 原段在新稿中不能与另一原段重叠。删除边界处的重复词时可能同时命中两个原段。
  const matches = left.map((s,i) => {
    const original = a.slice(s.start,s.end);
    const start = a === b ? s.start : uniqueOffset(b,original);
    if (start < 0 || (a !== b && uniqueOffset(a,original) < 0)) return null;
    return {i,start,end:start+original.length};
  });
  let furthest = null;
  for (const hit of matches.filter(Boolean).sort((x,y)=>x.start-y.start)) {
    if (furthest && hit.start < furthest.end) {
      matches[hit.i] = null;
      matches[furthest.i] = null;
    }
    if (!furthest || hit.end > furthest.end) furthest = hit;
  }
  for (const [i,s] of left.entries()) {
    if (!matches[i]) {
      unaligned.push(i+1);
      continue;
    }
    const {start,end} = matches[i];
    matched++;
    if (reportBand(s.score) === 'human') matchedGreen++;
    for (const [j,t] of right.entries()) {
      if (t.start >= end) break;
      const lo = Math.max(start,t.start), hi = Math.min(end,t.end);
      if (lo >= hi) continue;
      const from = reportBand(s.score), to = reportBand(t.score);
      const part = b.slice(lo,hi), count = Array.from(part).length;
      if (from === to) {
        if (from === 'human') stableGreen+=count;
        continue;
      }
      if (from === 'human') lostGreen+=count;
      if (to === 'human') gainedGreen+=count;
      changes.push({from,to,source:i+1,target:j+1,count,excerpt:excerpt(part)});
    }
  }
  // 只在行和结构仍对应时，比较改过的整行。跨色行、插行、换序不推断局部分值。
  const ax = a.split('\n'), bx = b.split('\n');
  const edited = [];
  const shape = line => line.match(/^\s*(?:#{1,6} |!\[|>|[-*+] |\d+[.)] |\||\x60{3}|~{3})/)?.[0] ?? (line.trim() ? 'text' : '');
  const prev = linePositions(ax), next = linePositions(bx);
  const comparable = ax.length === bx.length && ax.every((l,i) =>
    l === bx[i] || (shape(l) === shape(bx[i]) && !/^\s*#{1,6} /.test(l) && !next.has(l) && !prev.has(bx[i]))
  ) && (matched > 0 || ax.some((l,i) => l === bx[i] && l.trim().length >= 12 && prev.get(l) === i && next.get(l) === i));
  if (comparable) {
    let aa=0, bb=0, u=0, v=0;
    for (let i=0;i<ax.length;i++) {
      const x=ax[i], y=bx[i];
      while (u<left.length && left[u].end<=aa) u++;
      while (v<right.length && right[v].end<=bb) v++;
      const p=left[u], q=right[v];
      if (x.trim() && y.trim() && p && q && p.end>=aa+x.length && q.end>=bb+y.length) {
        const from=reportBand(p.score),to=reportBand(q.score);
        if (x.trim()!==y.trim() && from!==to) edited.push({line:i+1,from,to,source:u+1,target:v+1,before:excerpt(x,130),after:excerpt(y,130)});
      }
      aa+=x.length+1; bb+=y.length+1;
    }
  }
  // 大改稿常找不到整片。单独列出两稿内唯一、未修改且整行落在单一颜色里的文字，和整片统计分开。
  const unchangedLines = [];
  if (!matched) {
    function wholeLines(lines, segments) {
      let pos = 0, index = 0;
      return lines.map(line => {
        const start = pos;
        pos += line.length + 1;
        while (index < segments.length && segments[index].end <= start) index++;
        return segments[index]?.end >= start + line.length ? reportBand(segments[index].score) : null;
      });
    }
    const old = wholeLines(ax,left), current = wholeLines(bx,right);
    for (const [line,i] of prev) {
      const j = next.get(line);
      if (i < 0 || !(j >= 0) || !old[i] || !current[j] || old[i] === current[j]) continue;
      if ((line.match(/\p{Script=Han}/gu) || []).length < 10 || /^\s*(?:[#!|<]|https?:)/.test(line)) continue;
      unchangedLines.push({line:i+1, target:j+1,from:old[i],to:current[j],excerpt:excerpt(line,130)});
    }
  }
  return {unchangedLines,matched,matchedGreen,stableGreen,lostGreen,gainedGreen,changes,unaligned,comparable,edited};
}
