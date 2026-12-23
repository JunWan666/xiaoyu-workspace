import { ref } from 'vue';

export const notice = ref(null);
let timer;
export function notify(message, error = false) {
  notice.value = { message, error };
  clearTimeout(timer);
  timer = setTimeout(() => { notice.value = null; }, error ? 5500 : 2400);
}
const dates = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
export const dateText = iso => iso ? dates.format(new Date(iso)) : '';
export const genreName = { html:'HTML 正文', article: '普通文章', tutorial: 'Markdown 教程', essay: '散文随笔', novel: '小说' };
export function versionName(v) {
  if (v.humanize?.revisedFrom) return '段落修订';
  if (v.humanize) return (genreName[v.humanize.genre] || '') + '改写';
  return v.label?.replace(/^v\d+\s*/i, '') || '手动编辑';
}
export function count(text) {
  return Array.from(text.replace(/\s/g, '')).length.toLocaleString('zh-CN');
}
export function bandClass(band) {
  return { 绿: 'green', 黄: 'yellow', 红: 'red' }[band];
}
export async function copyText(text,success='已复制正文') {
  try {
    await navigator.clipboard.writeText(text);
    notify(success);
    return true;
  } catch {
    const tmp = document.createElement('textarea');
    tmp.value = text;
    document.body.appendChild(tmp);
    tmp.select();
    const ok = document.execCommand('copy');
    tmp.remove();
    notify(ok ? success : '复制失败，请手动复制', !ok);
    return ok;
  }
}
export function scoreText(score) {
  if (score?.shares) return '人工 ' + score.shares.human.toFixed(2) + '%';
  return score?.aigc ?? '录入分数';
}
export function recordedTemplate(h) {
  if (h.template) return h.template.name;
  return ({repo01:'仓库 01', repo02:'仓库 02', base:'旧版默认'})[h.presetId] || h.presetId;
}
