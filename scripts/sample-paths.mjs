import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const article = join(root, '测试文章', 'Bili2Text：把 B 站视频变成可检索文字稿的开源工具');
export const localMarkdown = article + '.md';
export const exampleMarkdown = join(root, 'examples', 'markdown-tutorial.md');
export const sampleMarkdown = existsSync(localMarkdown) ? localMarkdown : exampleMarkdown;
export const samplePdf = article + '.pdf';
// 只有显式指定旧资料目录，才额外使用归档的对照样本。
export const legacyRoot = process.env.XIAOYU_LEGACY_SAMPLES || root;
