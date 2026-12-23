import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { sampleMarkdown, samplePdf, localMarkdown, legacyRoot } from './sample-paths.mjs';
import { detectGenre } from '../server/core/genre.js';
import { resolvePrompt } from '../server/core/prompts.js';
import { scan } from '../server/core/scan.js';
import { reviewVersion } from '../server/core/review.js';

const read = path => readFileSync(path,'utf8').replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim();
const samples = join(legacyRoot, '其他');
const upstream = process.env.XIAOYU_SPECIMENS || join(legacyRoot,'benchmarks','specimens');
const entries = [{id:sampleMarkdown===localMarkdown?'Bili2Text':'Markdown 示例', file:sampleMarkdown}];
if (existsSync(samples)) {
  for (const [id,ref] of [['S0a','urban_suspense_v6_clean.md'],['S0b','urban_suspense_raw_ai.md']]) {
    const file = readdirSync(samples).find(s=>s.startsWith(id+'_') && s.endsWith('.txt'));
    if (file) entries.push({id, file:join(samples,file), base:join(upstream,ref)});
  }
}
const rows = entries.map(({id,file,base})=>{
  const t = read(file);
  const genre = detectGenre(t).genre;
  const template = resolvePrompt(genre);
  const sc = scan(t);
  const checks = reviewVersion(t,t,sc,template.id,genre==='tutorial'?'markdown':'whole');
  return {样本:id, ...(base ? {与仓库正文一致:existsSync(base) ? read(base) === t : '未找到对照文件'} : {}),
    汉字:sc.scale.proseCjk, 体裁:genre, 模板:template.id, 逗句比:sc.cadence.cp,
    每句号汉字数:sc.cadence.perPeriod, 超长分句:sc.cadence.longClauseCount,
    统计项待查看:checks.filter(item=>item.passed===false).length };
});
console.log('测试文章',basename(sampleMarkdown),sampleMarkdown===localMarkdown&&existsSync(samplePdf)?'· 已找到同名 PDF':'');
console.table(rows);
console.log('仅做本地文本核对。样本标签来自文件名，未请求模型或外部检测服务。');
