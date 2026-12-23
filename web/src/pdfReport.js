import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { matchReport } from '../../shared/detection-report.js';

GlobalWorkerOptions.workerSrc = workerUrl;

// Chrome 打印的页眉和页脚可能包含登录链接，只读取页面内部的文本。
function pageLines(page, items) {
  const [,,width,height] = page.view;
  const rows = [];
  for (const item of items) {
    if (!item.str?.trim()) continue;
    const [,,,,x,y] = item.transform;
    if (y < height * .035 || y > height * .96 || x > width) continue;
    rows.push({x,y,str:item.str});
  }
  rows.sort((a,b) => b.y-a.y);
  const lines = [];
  for (const row of rows) {
    if (!lines.length || Math.abs(lines.at(-1)[0].y-row.y) > 2) lines.push([]);
    lines.at(-1).push(row);
  }
  return lines.map(group => group.sort((a,b) => a.x-b.x).map(t=>t.str).join(''));
}

export async function readReport(file, source) {
  const task = getDocument({ data:new Uint8Array(await file.arrayBuffer()), verbosity:0,
    useSystemFonts:true, isEvalSupported:false });
  const lines = [];
  try {
    const pdf = await task.promise;
    for (let pageNo=1; pageNo<=pdf.numPages; pageNo++) {
      const page = await pdf.getPage(pageNo);
      const {items} = await page.getTextContent();
      lines.push(...pageLines(page, items));
      page.cleanup();
    }
  } catch (e) {
    throw new Error(e.name === 'PasswordException' ? '请使用未加密的 PDF 检测报告。' : 'PDF 读取失败，请检查文件是否完整。');
  } finally {
    await task.destroy();
  }
  return matchReport(lines, source);
}
