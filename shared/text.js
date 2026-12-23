// 导入预览、模型输入和复制共用同一套规则。保留标题文字和引用内容。
export function plainText(raw) {
  return raw.replace(/\r\n?/g, '\n')
    .replace(/^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm, '')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^ *(?:#{1,6}|>|[-*+]) +/gm, '')
    .replace(/^\|[\s:|-]+\|[ \t]*$/gm, '')
    .replace(/^\|(.+)\|[ \t]*$/gm, (_, cells) => cells.split('|').map(x => x.trim()).join('  '))
    .replace(/(\*\*|__|~~|`)([^\n]+?)\1/g, '$2')
    .replace(/\n{3,}/g, '\n\n').trim();
}

export function scoreBand(value) {
  return value < 0.5 ? '绿' : value < 0.99 ? '黄' : '红';
}

export const percentKeys = ['human', 'suspect', 'ai'];
export function validShares(value) {
  if (!value || !percentKeys.every(k => Number.isFinite(value[k]) && value[k] >= 0 && value[k] <= 100)) return false;
  const sum = percentKeys.reduce((n,k) => n + Math.round(value[k] * 100), 0);
  return Math.abs(sum - 10000) <= 1;
}
