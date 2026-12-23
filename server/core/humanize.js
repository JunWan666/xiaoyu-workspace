// humanize.js — 提示词组装 + 消息构建
import { editInstructions, defaultLevel } from '../../shared/rewrite.js';
import { assemblePrompt } from './prompts.js';

export function buildMessages({ text, genre, presetId = 'base', extra = '', intensity = defaultLevel, compact = true, selection = null }) {
  extra = typeof extra === 'string' ? extra : '';
  const scope = editInstructions(intensity, compact, genre, !!selection);
  // 轻度和适度不让全文重塑类模板覆盖逐句编辑的限制。
  const sys = intensity <= 2
    ? ['你是中文校对编辑。只返回编辑后的正文。', extra.trim() ? '附加要求（在本档允许的范围内）\n' + extra.trim() : '', scope].filter(Boolean).join('\n\n')
    : assemblePrompt({ genre, presetId, extra }) + '\n\n' + scope;
  return [
    { role: 'system', content: sys },
    { role: 'user', content: text },
  ];
}
