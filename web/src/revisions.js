import diff from 'fast-diff';

// 普通流没有原文偏移。按最新返回的句尾匹配原文，未匹配的尾部留待后续分片。
export function findEnd(source, output) {
  if (!output) return 0;
  const near = Math.min(source.length, output.length);
  for (const length of [12, 7, 4]) {
    if (output.length < length) continue;
    const anchor = output.slice(-length);
    const at = source.indexOf(anchor, Math.max(0, near - 150));
    if (at !== -1 && at <= near + 150) return at + length;
  }
  return near;
}

function compareLines(a, b) {
  if (a === b) return a ? [[0, a]] : [];
  if (a.length + b.length <= 2400) return diff(a, b);
  const left = a.split('\n'), right = b.split('\n');
  // 分行匹配让长教程中相同的图片、代码和标题保持不动。
  if (left.length === right.length && left.length > 1) {
    const ops = [];
    for (let i = 0; i < left.length; i++) {
      if (i) ops.push([0, '\n']);
      ops.push(...compareLines(left[i], right[i]));
    }
    return ops;
  }
  // 无换行或大幅重新分段时，限制单次比对的长度以保持流式交互。
  const ops = [];
  while (a.length || b.length) {
    const splitAt = s => s.length <= 1500 ? s.length : /[\uD800-\uDBFF]/.test(s[1499]) ? 1501 : 1500;
    const x = splitAt(a), y = splitAt(b);
    ops.push(...diff(a.slice(0,x), b.slice(0,y)));
    a = a.slice(x);
    b = b.slice(y);
  }
  return ops;
}

export function revision(source, output, complete, offset, tailStart) {
  let end = complete ? source.length : offset ?? findEnd(source, output);
  if (/[\uD800-\uDBFF]/.test(source.charAt(end - 1))) end++;
  const ops = [];
  let inserted = 0, deleted = 0;
  for (const [kind, text] of compareLines(source.slice(0,end), output)) {
    const prev = ops.at(-1);
    if (kind === 1) inserted += Array.from(text.replace(/\s/g, '')).length;
    if (kind === -1) deleted += Array.from(text.replace(/\s/g, '')).length;
    if (prev?.kind === kind) prev.text += text;
    else ops.push({ kind, text });
  }
  // 扫描光标可以位于当前片段内部，未处理区只从下一片段开始。
  const tailOffset=complete||tailStart==null ? end : Math.max(end,tailStart);
  return { ops, inserted, deleted, tail: source.slice(tailOffset) };
}
