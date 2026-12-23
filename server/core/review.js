// 只核对可从文本复验的要求，不将规则命中解释为检测概率。
export function reviewVersion(source, output, report, template, mode) {
  const checks = [];
  const { cadence, lexicon } = report;
  const add = (title, detail, passed = null) => checks.push({ title, detail, passed });
  if (mode === 'markdown') {
    const patterns = [
      ['标题', /^ {0,3}#{1,6}[ \t]+.+$/gm],
      ['插图', /!\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)|<img\b[^>]*>/gi],
      ['代码块', /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*\r?$/gm],
      ['链接', /(?<!!)\[[^\]\n]+\]\((?:[^()\n]|\([^()\n]*\))*\)/g],
    ];
    for (const [title, re] of patterns) {
      const before = source.match(re) || [], after = output.match(re) || [];
      if (!before.length && !after.length) continue;
      const same = before.length === after.length && before.every((s,i) => s === after[i]);
      add(title, same ? before.length + ' 处原样保留' : before.length + ' → ' + after.length + ' 处，内容或顺序有变化', same);
    }
  }
  if (['repo01','repo02','localV6'].includes(template)) {
    const limit = template === 'repo02' ? 24 : 18;
    const valid = cadence.periods > 0;
    add('逗句比', valid ? cadence.cp + '（参考 2.0–4.2）' : '没有句号', valid ? cadence.cp >= 2 && cadence.cp <= 4.2 : null);
    add('每句号汉字数', valid ? cadence.perPeriod + '（参考 30–55）' : '没有句号', valid ? cadence.perPeriod >= 30 && cadence.perPeriod <= 55 : null);
    add('单句超过 90 字', cadence.walls + ' 处', cadence.walls === 0);
    const count = limit === 18 ? cadence.longClauseCount : cadence.over24;
    add('分句超过 ' + limit + ' 字', count + ' 处', count === 0);
    if (template === 'localV6') add('口语词 / 百字', lexicon.wDensity + '（参考 0.8–2.2）', lexicon.wDensity >= 0.8 && lexicon.wDensity <= 2.2);
  }
  add('人工复核', mode === 'markdown' ? '步骤、术语与事实是否准确' : '事实、人物关系与语义是否保留');
  return checks;
}
