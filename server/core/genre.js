// genre.js — 体裁判定：tutorial / novel / essay（可被 UI 覆盖）
// 依据 12-17 夜班对照：小说(场景+对话+真名字)=0.425 绿 / 散文(内心独白+回忆弧)=0.9841 黄贴红
export function detectGenre(text) {
  const headings = (text.match(/^#{1,6}\s/gm) || []).length;
  const codeBlocks = Math.floor((text.match(/```/g) || []).length / 2);
  const images = (text.match(/!\[/g) || []).length;
  const tableRows = (text.match(/^\|/gm) || []).length;
  // 对话密度：引号内字符占比
  const quoted = (text.match(/[“"「][^”"」]{2,}[”"」]/g) || []).join('');
  const total = [...text.replace(/\s/g, '')].length || 1;
  const dialogueRatio = quoted.length / total;
  const tcHits = (text.match(/如下图|综上|首先|其次|值得注意|不仅|而且|即可|一键|手把手/g) || []).length;

  const scores = {
    tutorial: headings * 2 + codeBlocks * 2 + images + tableRows + Math.min(tcHits, 10),
    novel: dialogueRatio * 100 + ((text.match(/[。！？]/g) || []).length > 20 ? 5 : 0),
    essay: 10,
  };
  const reasons = [];
  if (headings >= 3) reasons.push(`标题×${headings}`);
  if (codeBlocks >= 1) reasons.push(`代码块×${codeBlocks}`);
  if (images >= 3) reasons.push(`图片×${images}`);
  if (tcHits >= 3) reasons.push(`教程套语×${tcHits}`);
  if (dialogueRatio >= 0.15) reasons.push(`对话占比${(dialogueRatio * 100).toFixed(0)}%`);

  let genre = 'article';
  if (codeBlocks || images || tableRows || headings >= 2 || (scores.tutorial >= 6 && scores.tutorial > scores.novel)) genre = 'tutorial';
  else if (scores.novel > scores.tutorial && dialogueRatio >= 0.12) genre = 'novel';
  if (genre === 'article' && reasons.length === 0) reasons.push('普通文章');

  return { genre, reasons, dialogueRatio: +dialogueRatio.toFixed(3), scores };
}

// 让编辑器、自动识别和批量任务使用相同的类型优先级。
export function resolveWritingType(text, genre, format, detected) {
  if (format === 'markdown') return 'tutorial';
  if (format === 'text') return 'article';
  if (format === 'html') return 'html';
  if (genre && genre !== 'auto') return genre;
  if (/^\s*(?:<!doctype\s+html|<(?:html|body|article|section|p|div|main|h[1-6])(?:\s|>))/i.test(text)) return 'html';
  return detected ?? detectGenre(text).genre;
}
