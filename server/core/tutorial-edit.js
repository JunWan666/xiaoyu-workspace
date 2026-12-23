import { minorEditPercent } from '../../shared/rewrite.js';
import { editFraction } from './edit-review.js';

// 只给含多项信息的说明段指定任务。自然前言、引用和短图注不强行改写。
export function tutorialTask(item, intensity, fromReport = false) {
  const opening = /(?:^| \/ )(?:前言|引言|序言|写在前面|题记)$/.test(item.section);
  if (item.quote || (opening && !fromReport)) return '';
  const s = item.body.replace(/\[\[MD_+\d+\]\]/g, '□').replace(/[\x60*_]/g, '');
  const size = Array.from(s.replace(/[^\p{L}\p{N}]/gu, '')).length;
  if (size < 24 || !/\p{Script=Han}/u.test(s)) return '';
  const clauses = s.split(/[。！？；，,：]/u).filter(v => v.trim()).length;
  const actions = s.match(/打开|点击|点(?=开|一下|选|进|右|左|上|下|继续|生成|导出)|填入|填写?|选择?|输入|复制|安装|下载|登录|配置|启动|重启|导[出入]|保存|上传|拖[到入进]|扫码|访问|切换|粘[贴上]|生成|连接|连上|启用|修改|添加|加进|设置|合成|调用/g) || [];
  if (/日志|提示(?!词)|(?:排查|检查|核对|对照).{0,12}(?:发现|显示|确认|结果)/.test(s) && /失败|异常|报错|变慢|卡顿|掉速|慢了|超时|对不上|不一致|(?:大小|字节数|版本).{0,6}不一样|掉到/.test(s)) {
    return '保留实际看到的现象和核对依据。交代原文如何判断能否继续，做过处理就写明处理后的结果，别推测原因或补造排障步骤。';
  }
  const verify = /(?:确认|检查|验证|查看).{0,10}(?:(?:服务|运行|启动|容器|连接|部署)状态|安装|版本|结果)/;
  const completed = /(?:日志|提示|显示|出现)[^。！？]{0,20}(?:成功|就绪|正常(?:启动|运行|连接)|(?:安装|下载|导入|部署|启动)完成)/;
  if (/安装|部署|启动|重启|导入|连接|下载/.test(s) && (verify.test(s) || completed.test(s))) {
    return '按实际顺序说清操作和验证方法。保留原有的完成标志。只有检查步骤时别编造成功结果，也别把命令已执行写成服务已可用。';
  }
  if (item.blocks?.[0] === '表格' && /表格|这张表|对照|对比|以下|如下|下[面方]|列[出在]|各项|填写|参数|配置|选项/.test(s)) {
    return '这段后面是表格。结合原有操作说明读者要对照或填写什么，保留条件和例外。不要猜表格列名、复述整张表或添加其他段的数据。';
  }
  if (/\d/.test(s) && /耗时|耗电|用时|命中率|吞吐量|帧率|读速|(?:tok(?:en)?s?|[kmgt]i?b)\/s|\d\s*(?:fps|毫秒|秒钟?|ms\b)/i.test(s)
    && /瞬时|实时|峰值|均速|平均|速度|耗时|耗电|用时|命中率|吞吐量|帧率|读速|实测|测试/.test(s)) {
    return '对照实测时，把数值和对应的设备、操作、时点或统计范围放在一起。区分瞬时值与全程平均值、他人数据与作者亲测。不要把相关性写成因果。';
  }
  if (opening) return '依据本段已有的具体问题或观察，交代作者要验证什么。开头已有自然经历可沿用，不编造测试、背景或读者反应。';
  if (/(?:检查|检测|自检)/.test(s) && s.includes('、') && /通过|继续|下一步|全绿/.test(s)) {
    return '从读者打开后看到的页面讲起，顺着界面说清检查哪些内容、出现什么结果才能继续。可用“等”概括次要示例，保留操作条件和必须使用的地址。';
  }
  if (intensity === 5 && /建议|可选|默认|推荐/.test(s) && /选|安装|下载|设置|填|配置|切换/.test(s)) {
    return '把读者此时要做的选择放到前面。说清各选项对应什么条件、默认会怎样、哪些事可以省掉。只写原文交代过的内容。';
  }
  if (intensity === 5 && size >= 40 && /我/.test(s) && /试了|测试|实测|跑|用过|生成|合成/.test(s) && clauses >= 3) {
    return '把亲测过程讲具体，分清作者做了什么、工具代做了什么。把这次的条件和结果放在一起，其他使用建议另说。';
  }
  if (/别带|不带|注意|限制|禁止|失败|报错|拦[截下]|无法|不能|只填|否则/.test(s) && (actions.length || clauses >= 3)) {
    return '写清什么情况下会出问题或要避开什么，再把处理办法落到具体操作上。保留原来的否定和限制。';
  }
  if (/默认|建议|推荐|如果|要是|可选|也能|或者|只要|前提/.test(s) && actions.length && (actions.length >= 2 || clauses >= 4)) {
    return '把选择或建议和它适用的条件写在一起。不同情况分别说清，别把建议说成必须。';
  }
  if (actions.length >= 2 && clauses >= 3) {
    return '沿着实际操作往下讲。分清哪一步由读者做，哪一步软件自己完成，把结果接到对应步骤后面。';
  }
  if (size >= 40 && actions.length && (item.blocks.length || clauses >= 4)) {
    return '明确操作对象，讲清做完能看到什么或接下来能做什么，只使用文中给出的信息。';
  }
  if (intensity === 5 && size >= 48 && clauses >= 3 && /接口|服务|配置|地址|设备|命令|安装|权限|模型|参数|连接|部署|网络|文件|端口|运行|功能|目录|客户端/.test(s)) {
    return '先理清这一段要解决的问题，再把做法、依据或使用限制串起来，保留作者自己的判断。';
  }
  return '';
}

export function tutorialBrief(batch, intensity, secondPass) {
  const groups = new Map();
  for (const [index, item] of batch.entries()) {
    if (!item.task) continue;
    if (!groups.has(item.task)) groups.set(item.task, []);
    groups.get(item.task).push(index + 1);
  }
  if (!groups.size) return '';
  const goal = secondPass
    ? '这是补改。每行是同一原段的分句数组，各行可能不相邻。把每行当作材料，按下列任务重新写成一段自然的教程正文。可以先说这一段要解决的事，再串起做法和条件。不要逐项翻写，不复用原有的开头和收尾来拼段。保留所有事实和操作顺序，标记、数值按原序保留。每行只交付成稿，不能输出数组、引号外壳、序号或解释。'
    : intensity === 5
      ? '重点段逐段重新组织。用作者的口吻，换一种讲法让第一次操作的人也能照着做。可以改变切入点、拆开连串动作、把原因放回对应步骤。改变句子的主干和衔接，不能仅换几个词、前后补几句或每段都用冒号引出图片。'
      : '重点段按原顺序梳理。把挤在一起的操作、条件或结果说清楚。';
  return '\n' + goal + '\n' + Array.from(groups, ([task, ids]) => '第' + ids.join('、') + '段，' + task).join('\n')
    + (secondPass ? '' : '\n未列出的自然叙述、简短步骤和图注可保留原话。所有输入段都要逐段返回，输出中不加段号。');
}

// 补改只用原稿，避免把首轮改错的事实再次交给模型。保留技术标记、括号和引号内的分隔符。
export function retryMaterial(body) {
  const parts = [];
  const groups = { '（':'）', '(':')', '“':'”', '「':'」', '《':'》', '"':'"', '\x60':'\x60' };
  const closers = [];
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === closers.at(-1)) closers.pop();
    else if (groups[c]) closers.push(groups[c]);
    else if (!closers.length && /[，。！？；：]/.test(c)) {
      parts.push(body.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < body.length) parts.push(body.slice(start));
  return JSON.stringify(parts);
}

// 最长公共子序列能发现只在原句里插词、在末尾加解释的情况。只对短段精算，限制耗时。
function orderedHanShare(before, after, minHan) {
  const han = s => s.match(/\p{Script=Han}/gu) || [];
  const a = han(before), b = han(after);
  if (a.length < minHan || a.length * b.length > 1_000_000) return null;
  const lengths = new Uint32Array(b.length + 1);
  for (const char of a) {
    let diagonal = 0;
    for (let i = 1; i <= b.length; i++) {
      const old = lengths[i];
      lengths[i] = char === b[i - 1] ? diagonal + 1 : Math.max(old, lengths[i - 1]);
      diagonal = old;
    }
  }
  return lengths[b.length] * 100 / a.length;
}

export function reviewTask(source, output, criteria) {
  const change = editFraction(source, output) * 100;
  const retained = criteria ? orderedHanShare(source, output, criteria.minHan) : null;
  const minor = change < (criteria?.change ?? minorEditPercent) || (retained != null && retained >= criteria.retained);
  return { minor, change: +change.toFixed(1), retained: retained == null ? null : +retained.toFixed(1) };
}
