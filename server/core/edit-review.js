import diff from 'fast-diff';
import { levels, ratioGuide, segmentLevels } from '../../shared/rewrite.js';

// 按实际交给模型的正文统计，屏蔽受保护标记；中文与英文之间的自动排版不算改写。
const withoutMarks = text => text.replace(/\[\[MD_+\d+\]\]/g, '').replace(/\*\*|__|\x60/g, '');
const clean = text => withoutMarks(text).replace(/[\s\p{P}]/gu, '');
const sentences = s => withoutMarks(s).split(/(?:[。！？!?]+|(?<!\d)\.(?=\s|$)|\r?\n)+/u)
  .filter(part => /[\p{L}\p{N}]/u.test(part)).length;
const length = s => Array.from(s).length;

function editCount(before, after) {
  if (before === after) return 0;
  // 短段精确计算，超长无换行文本分块以限制单次比较的开销。
  if (before.length + after.length <= 3200) {
    return diff(before, after).reduce((n,[op,t]) => n + (op ? length(t) : 0), 0);
  }
  const a = Array.from(before), b = Array.from(after);
  let changed = 0;
  for (let pos = 0; pos < Math.max(a.length,b.length); pos += 800) {
    changed += editCount(a.slice(pos,pos+800).join(''), b.slice(pos,pos+800).join(''));
  }
  return changed;
}

// 和最终版本报告使用相同的计量方式。只用于判断哪些重点段落值得再处理。
export function editFraction(before, after) {
  const a = clean(before), b = clean(after);
  return editCount(a,b) / Math.max(1, length(a) + length(b));
}

export function createEditReview(intensity, strength) {
  const level = strength ? {unit:'逐段改写',maxRatio:segmentLevels[strength-1].limit/100} : levels[intensity - 1];
  let size = 0, changed = 0, original = 0, output = 0, beforeCount = 0, afterCount = 0;
  let units = 0, unchanged = 0, over = 0, under = 0;
  const detailNotes = [];
  function observe(before, after, details = []) {
    const a = clean(before), b = clean(after);
    if (!a && !b) return;
    const oldLength = length(a), newLength = length(b);
    original += oldLength;
    output += newLength;
    size += oldLength + newLength;
    changed += editCount(a,b);
    units++;
    if (details.length) detailNotes.push('第 ' + units + ' 段未逐项写出「' + details.join('」「') + '」，可对照原文核实');
    if (a === b) unchanged++;
    const oldSentences = sentences(before), newSentences = sentences(after);
    beforeCount += oldSentences;
    afterCount += newSentences;
    if (newSentences > oldSentences) over++;
    if (newSentences < oldSentences) under++;
  }
  function summarize() {
    const ratio = size ? changed / size : null;
    const sampleTooShort = original < 20;
    const direction = ratio == null || sampleTooShort ? null :
      level.maxRatio != null && ratio > level.maxRatio ? '偏大' :
      level.maxRatio == null ? '按需改动' : '在参考范围内';
    const notes = [...detailNotes];
    if (direction === '偏大') notes.push('改动比例超过本档参考上限');
    if (level.sentencePolicy === 'same' && (under || over)) notes.push('有 ' + (under + over) + ' 段的句数发生变化');
    if (level.sentencePolicy === 'split' && under) notes.push('有 ' + under + ' 段的句数减少');
    return {
      unit: level.unit, guide: ratioGuide(level), original, output, beforeCount, afterCount, units, unchanged,
      ratio: ratio == null ? null : +(ratio * 100).toFixed(1),
      direction: direction ?? '正文过短，仅供查看', notes,
    };
  }
  return {observe, summarize};
}

// 整篇请求只有在分段仍可对齐时才做逐段检查。
export function reviewWhole(review, input, output) {
  const lines = s => s.split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  const before = lines(input), after = lines(output);
  if (before.length === after.length) {
    before.forEach((s,i) => review.observe(s,after[i]));
  } else {
    review.observe(input,output);
  }
  const summary = review.summarize();
  if (before.length !== after.length) {
    summary.notes = summary.notes.filter(note => !note.includes('段的句数'));
    summary.notes.push('正文行数由 ' + before.length + ' 变成 ' + after.length + '，请核对分段');
    summary.unaligned = true;
  }
  return summary;
}
