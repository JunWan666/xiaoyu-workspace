import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rewriteMarkdown } from '../server/core/markdown.js';

test('教程的指令标签、引用和图片留在原处，前后文仍可改写', async () => {
  const text = [
    '教程开头。', '', '**批量整理、清理**', '', '- 指令：', '',
    '  > 写命令清理所有停止的docker容器、无用镜像，但是，不要删除正在运行的业务 ',
    '  > 这行也是引用。', '', '![操作](demo.png)', '', '### 定时任务', '', '教程结尾。',
  ].join('\r\n');
  const chunks = [];
  const result = await rewriteMarkdown(text, {
    generate: async input => {
      assert.equal(input, '教程开头。\n\n教程结尾。');
      return input.replaceAll('教程', '文章');
    },
    emit: s => chunks.push(s), progress: () => {},
  });
  assert.equal(result.full, text.replaceAll('教程', '文章'));
  assert.equal(chunks.join(''), result.full);
  assert.deepEqual(result.retained, []);
});

test('英文对话不进预览和净稿，保留出错段并明确原因，其他技术词照常显示', async () => {
  const text = '打开设置页面。\n\n然后查看服务状态。\n\nDocker Compose 正常运行。';
  const previews = [], chunks = [];
  const reply = "The user hasn't provided any specific instructions. I should ask them what they need.";
  const result = await rewriteMarkdown(text, {
    generate: async (input, instruction, onDelta) => {
      const response = input.replace('然后查看服务状态。', reply).replace('正常运行', '运行正常');
      onDelta(response);
      return response;
    },
    emit: s => chunks.push(s), progress: () => {}, preview: p => previews.push(p.partial),
  });
  assert.equal(result.full, text.replace('正常运行', '运行正常'));
  assert.equal(chunks.join(''), result.full);
  assert.ok(!previews.join('').includes('The user'));
  assert.deepEqual(result.retained, [2]);
  assert.equal(result.fallbackDetails[0].reason, '模型返回了额外说明');
});

test('教程配置行不发送给模型，保留地区、端口和原始排版，前后文可继续改写', async () => {
  const input = [
    '## 隧道配置', '', '登录后台。', '', '- 协议：http', '- 本地地址：7890',
    '  - 地区: China Top ', '- 域名类型：随机域名', '- **地区**：选择China Top',
    '', '点击更新。',
  ].join('\r\n');
  const output = [];
  const result = await rewriteMarkdown(input, {
    generate: async body => {
      assert.equal(body, '登录后台。\n\n点击更新。');
      return '打开后台。\n\n点击保存。';
    },
    emit: delta => output.push(delta), progress: () => {},
  });
  assert.equal(result.full, input.replace('登录后台', '打开后台').replace('点击更新', '点击保存'));
  assert.equal(output.join(''), result.full);
  assert.deepEqual(result.fallbackDetails, []);
});

test('保留技术数值，允许移除按钮名称的加粗标记', async () => {
  const original = '# 部署\n\n## 设置\n\n端口填写 5678 后再确认。\n\n**确认**按钮位于底部。\n\n最后保存。';
  const result = await rewriteMarkdown(original, {
    generate: async (input, prompt) => {
      assert.ok(prompt.includes('部署 / 设置'));
      return input.replace('5678','5679').replace('**确认**','确认').replace('最后保存','保存配置');
    },
    emit() {}, progress() {},
  });
  assert.equal(result.full,original.replace('**确认**','确认').replace('最后保存','保存配置'));
  assert.deepEqual(result.retained,[1]);
});

import { reviewVersion } from '../server/core/review.js';
import { scan } from '../server/core/scan.js';
import { resolvePrompt, assemblePrompt } from '../server/core/prompts.js';
test('跨段内容和代码块不拼成长句，超长分句可以按原文位置定位', () => {
  const long = '航'.repeat(55);
  const text = '# 标题\r\n' + long + '\r\n\r\n```js\n' + '甲'.repeat(125) + '\n```\n\n' + long;
  const s = scan(text);
  assert.equal(s.cadence.walls,0);
  assert.equal(s.cadence.longClauseCount,2);
  for(const c of s.cadence.longClauses) assert.equal(text.slice(...c.range),long);
});
test('模板选择区分小说和技术教程，手动指定的选择有效', () => {
  assert.equal(resolvePrompt('novel').id,'repo01');
  assert.equal(resolvePrompt('tutorial','repo02').id,'repo02');
  assert.equal(resolvePrompt('tutorial').id,'tutorial');
  assert.ok(!assemblePrompt({genre:'tutorial'}).includes('剧情'));
  assert.ok(assemblePrompt({genre:'novel'}).includes('中文小说初稿'));
});

test('加粗范围和行内反引号可增减，结构与技术内容保持不变', async () => {
  const original = [
    '# **技术教程**', '', '- **补充区分**：这里介绍两个同名产品的区别。',
    '请打开浏览器访问本地9200端口，登录管理界面。',
    '点击 `更新` 按钮，继续下一步操作。',
    '运行 `docker compose up -d` 后再看服务状态。',
    '![面板](images/a.png)', '','```sh', 'echo 9200', '```',
  ].join('\n');
  const edit = input => input.replace('**补充区分**','补充说明')
    .replace('本地9200端口','本地 **`9200`** 端口')
    .replace('点击 `更新` 按钮','点击更新按钮')
    .replace('继续下一步操作','查看 `状态`')
    .replace('后再看服务状态','后查看**服务状态**');
  const streamed = [];
  const result = await rewriteMarkdown(original, {
    generate: async (input, instruction) => {
      assert.ok(!input.includes('docker compose up -d'));
      assert.ok(!instruction.includes('加粗文字与行内数字必须原样保留'));
      return edit(input);
    },
    emit: s => streamed.push(s), progress() {},
  });
  assert.deepEqual(result.retained, []);
  assert.equal(result.full,edit(original));
  assert.equal(streamed.join(''),edit(original));
  const checks = reviewVersion(original, result.full, scan(result.full), 'tutorial', 'markdown');
  assert.ok(!checks.some(c => c.passed === false));
});

test('新增行内排版不能掩盖端口替换、命令丢失或标题注入', async () => {
  const text = '请使用端口 9200 继续。\n\n请执行 `docker ps` 并确认列表中出现对应服务。\n\n最后查看日志。\n\n操作完成。';
  const result = await rewriteMarkdown(text, {
    generate: async input => input.replace('9200','**9201**')
      .replace(/\[\[MD_\d+\]\]/, '`docker info`')
      .replace('最后查看日志。','## 增加标题')
      .replace('操作完成。','操作已完成。'),
    emit() {}, progress() {},
  });
  assert.deepEqual(result.retained,[1,2,3]);
  assert.equal(result.full,text.replace('操作完成。','操作已完成。'));
});

test('仅改选区保留两端未选文字、图文顺序、段落和音频，流式输出等于最终正文', async () => {
  const source = ['## 说明','','前文。选中甲。','','![图](screen.png)','','<audio controls src="sample.mp3"></audio>','','选中乙。后文。'].join('\r\n');
  const selection = { start:source.indexOf('选中甲'), end:source.indexOf('后文') };
  let streamed = '';
  const r = await rewriteMarkdown(source,{
    selection, generate:async body=>{
      assert.equal(body,'选中甲。\n\n选中乙。');
      return body.replaceAll('选中','改写的');
    },
    emit(s){streamed+=s;}, progress(){},
  });
  assert.equal(r.full, source.replaceAll('选中','改写的'));
  assert.equal(streamed,r.full);
  assert.equal(r.retained.length,0);
});

test('保护标记改变长度也能定位选区，不向模型发送未选中行内链接', async () => {
  const source = '点击[链接](https://example.org/test)，只改这一句。然后打开 `status` 查看。';
  const selection = { start: source.indexOf('只改'), end: source.indexOf('然后') };
  const r = await rewriteMarkdown(source,{
    selection,generate:async body=>{assert.equal(body,'只改这一句。');return '只调整本句。';},
    emit(){},progress(){},
  });
  assert.equal(r.full, source.replace('只改这一句。','只调整本句。'));
});

test('手动选中的引用能改述，整篇改写保留示例，引用层级、行内命令与图片不变', async () => {
  const lines = [
    '## 说明', '', '前面的正文。', '', '- 指令：', '',
    '  > 帮我看一下 `df -h` 和 `docker ps` 的输出，看看哪些容器在重启。 ',
    '', '![演示](demo.png)', '', '  > 另外这条不要动。', '', '后面的正文。',
  ];
  const source = lines.join('\r\n');
  const start = source.indexOf('- 指令');
  const end = source.indexOf('  > 另外');
  const change = s => s.replace('帮我看一下', '请解读');
  const events = [];
  const selected = await rewriteMarkdown(source, {
    selection: { start, end },
    generate: async (input, instruction) => {
      assert.match(instruction, /引用的提问/);
      assert.match(input, /帮我看一下/);
      assert.doesNotMatch(input, /指令：|df -h|docker ps|另外这条|demo.png/);
      return change(input);
    },
    emit: chunk => events.push(chunk), progress() {},
  });
  assert.equal(selected.full, change(source));
  assert.equal(events.join(''), change(source));
  const entire = await rewriteMarkdown(source, {
    generate: async input => {
      assert.doesNotMatch(input, /帮我看一下|另外这条/);
      return input.replace('前面的正文', '前文');
    },
    emit() {}, progress() {},
  });
  assert.equal(entire.full, source.replace('前面的正文','前文'));
});
import { compactProse, greenShare } from '../shared/rewrite.js';
import { repositoryWindows } from '../server/core/estimate.js';
test('正文去空格，标题、网址、命令、代码块与英文词组不被改动',()=>{
  const input = '# 标题 CodeBuddy 工具\n还有同名开源 CodeBuddy 编码，使用 VS Code 编辑。\n看 [打开 Web UI 说明](https://example.com/a) 或 `npm run dev`。\n```sh\necho 这是 Test 代码\n```';
  assert.equal(compactProse(input), input.replace('开源 CodeBuddy 编码','开源CodeBuddy编码').replace('使用 VS Code 编辑','使用VS Code编辑'));
});
test('只改选区时保留外围文字的中英文空格和行内命令',async()=>{
  const s='使用 VS Code 编辑。还有同名开源 CodeBuddy 编码，输入 `npm run dev`。外部 API 服务。';
  const result=await rewriteMarkdown(s,{selection:{start:s.indexOf('还有'),end:s.indexOf('外部')},compact:true,
    generate:async t=>t,progress(){},emit(){}});
  assert.equal(result.full,s.replace('开源 CodeBuddy 编码','开源CodeBuddy编码'));
});
test('仓库窗口用字符数加权，严格档只收紧判定，空文档不出满分',()=>{
  const data=[{chars:100,score:.29},{chars:300,score:.30},{chars:400,score:.50}];
  assert.equal(greenShare(data,'strict'),12.5);
  assert.equal(greenShare(data,'original'),50);
  assert.equal(greenShare(repositoryWindows(''),'strict'),null);
  const src='  '+'文字。'.repeat(100)+'\r\n\r\n'+'示例。'.repeat(100)+'\n末尾';
  const windows=repositoryWindows(src);
  assert.equal(windows.length,2);
  assert.equal(windows[0].score,windows[1].score);
  assert.equal(src.slice(...windows[1].range),'示例。'.repeat(100)+'\n末尾');
});

import { buildMessages } from '../server/core/humanize.js';
import { createEditReview, reviewWhole } from '../server/core/edit-review.js';

test('轻度和适度不使用全文重写模板，保留体裁和选区限制', () => {
  const options = { text:'这个项目', genre:'tutorial', presetId:'repo01', selection:{ start:0, end:4 }, extra:'保留产品名' };
  for (const intensity of [1,2]) {
    const [system,user]=buildMessages({...options, intensity});
    assert.doesNotMatch(system.content,/小说初稿/);
    assert.match(system.content,/保留产品名/);
    assert.match(system.content,/不拆句/);
    assert.match(system.content,/命令、版本/);
    assert.match(system.content,/选区之外/);
    assert.equal(user.content,options.text);
  }
  assert.match(buildMessages({...options,intensity:3})[0].content,/小说初稿/);
});

test('同一处拆句在校对档会提示，标准档允许，排版不计为文字变化', () => {
  const a='打开 Docker 设置，保存修改。';
  const b='打开Docker设置。保存修改。';
  const small=reviewWhole(createEditReview(1),a,b);
  assert.equal(small.ratio,0);
  assert.ok(small.notes.some(s=>s.includes('句数')));
  assert.deepEqual(reviewWhole(createEditReview(3),a,b).notes,[]);
  assert.ok(reviewWhole(createEditReview(3),b,a).notes.some(s=>s.includes('句数减少')));
  assert.deepEqual(reviewWhole(createEditReview(4),b,a).notes,[]);
});

test('只按选中正文计算，区别不同档位的改动量提醒', async () => {
  const base='甲'.repeat(30);
  const full='# 标题\n\n'+base+'\n\n'+ '乙'.repeat(200);
  const review=createEditReview(1);
  await rewriteMarkdown(full,{selection:{start:full.indexOf('甲'),end:full.lastIndexOf('甲')+1},intensity:1,
    generate:async input=>input.slice(0,21)+'丙'.repeat(9),emit(){},progress(){},observe:review.observe});
  const stats=review.summarize();
  assert.equal(stats.ratio,30);
  assert.equal(stats.original,30);
  assert.equal(stats.direction,'偏大');
  const other='甲'.repeat(21)+'丙'.repeat(9);
  for(const i of [2,3,4]) assert.equal(reviewWhole(createEditReview(i),base,other).notes.length,0);
  for (const i of [4,5]) {
    const unchanged = reviewWhole(createEditReview(i),base,base);
    assert.equal(unchanged.ratio,0);
    assert.deepEqual(unchanged.notes,[]);
    assert.equal(unchanged.direction,'按需改动');
    assert.equal(reviewWhole(createEditReview(i),base,other).direction,'按需改动');
  }
});

test('只回退丢失步骤、否定或单位的段落，允许原义不变的改述', async () => {
  const input = [
    '这段视频有45秒，切出了26条字幕。',
    '改完保存重启软件。',
    '更新后无需重启。',
    '把域名填在这里，只填域名，别带\x60https://\x60前缀。',
    '请先保存配置，然后重启服务。',
    '大概3s就能生成，模型包占8.5GB。',
    '下载需要8.5GB空间。',
    '需要先保存再重启。',
  ].join('\n\n');
  const good = s => s.replace('请先保存配置，然后重启服务','保存配置后，重新启动服务')
    .replace('3s', '3 秒').replace('占8.5GB','占 **8.5 GB**');
  const chunks = [];
  const result = await rewriteMarkdown(input,{
    generate:async s => good(s).replace('45秒','45分钟').replace('改完保存重启软件','改完保存')
      .replace('无需重启','需要重启').replace('别带','要带').replace('8.5GB空间','8.5MB空间')
      .replace('先保存再重启','先重启再保存'),
    emit:s=>chunks.push(s), progress(){},
  });
  assert.equal(result.full,good(input));
  assert.equal(chunks.join(''),result.full);
  assert.deepEqual(result.retained,[1,2,3,4,7,8]);
  assert.match(result.fallbackDetails[0].reason,/单位/);
  assert.match(result.fallbackDetails[1].reason,/重启/);
  assert.match(result.fallbackDetails[3].reason,/否定/);
});

test('分段重试时只读上下文跟随实际边界，不泄漏代码、地址、其他章节或选区外的内容', async () => {
  const input = [
    '## 范围外标题', '前面文字。下面试听。',
    '<audio src="private.mp3"></audio>', '听到了就点继续。', '![截图](private.png)',
    '先执行下面的命令，再打开\x60private.cmd\x60检查服务状态。',
    '\x60\x60\x60sh', 'private code', '\x60\x60\x60', '执行完毕。尾部文字。',
  ].join('\n');
  const seen=[];
  const result = await rewriteMarkdown(input,{
    selection:{ start:input.indexOf('下面'),end:input.indexOf('尾部') },
    generate:async (s, prompt) => {
      assert.doesNotMatch(s+prompt,/范围外标题|前面文字|尾部文字|private/);
      seen.push(prompt);
      return seen.length === 1 ? '故意返回错误段数。' : s;
    },emit(){},progress(){},
  });
  assert.equal(result.full,input);
  assert.equal(seen.length,3);
  assert.match(seen[1],/音频.*图片/);
  assert.match(seen[1],/先执行下面的命令/);
  assert.match(seen[2],/代码块/);
  assert.match(seen[2],/听到了就点继续/);
  const sections = ['## 甲','只在甲出现。','## 乙','只在乙出现。'].join('\n');
  let n=0;
  await rewriteMarkdown(sections,{generate:async (s,p) => {
    if (++n === 1) return '段数错误';
    assert.doesNotMatch(p,/只在[甲乙]出现/);
    return s;
  }, emit(){},progress(){}});
  assert.equal(n,3);
});

const denseStep = '打开设置页面，选择输出目录，点击保存，下一次导出时文件就会放在这个目录里。';
const rephrased = '在设置页面先选好输出目录，再点保存。下次导出时，到刚才选的目录里就能找到文件了。';
const focused = { tutorial:true, intensity:5, retryLight:true, emit(){}, progress(){} };

test('极致档只补改近乎照录的重点段，保留首轮有效段和结构，只发布最终结果', async () => {
  const other = '遇到报错先打开设置，不要重复点击保存，检查服务器地址再试一次。';
  const done = '遇到报错，先到设置里核对服务器地址。别反复点击保存，检查好了再试一次。';
  const source = ['## 导出', denseStep, '![截图](private.png)', '看下图。', other].join('\r\n');
  const requests=[], chunks=[], progress=[], review=createEditReview(5);
  const out = await rewriteMarkdown(source,{...focused,
    generate:async (s,p) => {
      requests.push(s);
      if (requests.length===1) {
        assert.match(p,/重点段逐段重新组织/);
        assert.match(p,/第3段，写清什么情况下/);
        return s.replace(other,done).replace('点击保存','点击**保存**');
      }
      assert.match(p,/这是补改/);
      assert.match(p,/本次共 1 段/);
      assert.doesNotMatch(p,/private.png/);
      return rephrased;
    },emit:(s,n)=>chunks.push([s,n]), progress:step=>progress.push(step),observe:review.observe,
  });
  assert.equal(requests.length,2);
  assert.equal(JSON.parse(requests[1]).join(''),denseStep);
  assert.equal(out.full,source.replace(denseStep,rephrased).replace(other,done));
  assert.equal(chunks.map(c=>c[0]).join(''),out.full);
  assert.equal(chunks.at(-1)[1],source.length);
  assert.equal(out.focus.accepted,1);
  assert.equal(out.focus.total,2);
  assert.deepEqual(out.focus.minor,[]);
  assert.equal(review.summarize().units,3);
  assert.ok(progress.some(p=>p.retry===1));
});

test('补改不能丢步骤、数值或引用，异常保留首轮，不会无限补改', async () => {
  const line='打开设置，输入端口 5678，点击保存后重启服务，然后访问 `localhost` 查看页面。';
  const input='# 标题\r\n\r\n- '+line;
  for (const fail of ['format','unit','action','link','exception','echo','short']) {
    let calls=0;
    const out=await rewriteMarkdown(input,{...focused,generate:async s=>{
      if(++calls===1) return s.replace('设置','设置页');
      s = JSON.parse(s).join('');
      if(fail==='exception') throw new Error('timeout');
      if(fail==='format') return s+'\n\n多出一段。';
      if(fail==='unit') return s.replace('5678','4567');
      if(fail==='action') return s.replace('重启服务','退出程序');
      if(fail==='link') return s.replace(/\[\[MD_\d+\]\]/,'站点');
      if(fail==='short') return '完成了。';
      return s;
    }});
    assert.equal(out.full,input.replace('设置','设置页'));
    assert.equal(calls,2);
    assert.equal(out.focus.accepted,0);
    assert.equal(out.focus.failed,fail==='echo'?0:1);
    assert.equal(out.full.slice(...out.focus.minor[0].range),line.replace('设置','设置页'));
    assert.deepEqual(out.retained,[]);
  }
});
test('其余档位、非教程、关闭补改和仅有图注的文章不产生额外请求', async () => {
  for (const options of [{intensity:3},{intensity:4},{tutorial:false},{retryLight:false},{caption:true}]) {
    let calls=0;
    const text = options.caption?'## 示例\n试听如下。\n![图](a.jpg)':denseStep;
    const result = await rewriteMarkdown(text,{...focused,...options,generate:async (s,p)=>{
      calls++;
      if(options.intensity===4) assert.match(p,/重点段按原顺序梳理/);
      return s;
    }});
    assert.equal(calls,1);
    assert.equal(result.full,text);
  }
});
test('停止补改会中止任务，拆批重试不再触发第二轮', async () => {
  const controller = new AbortController();
  let calls=0;
  await assert.rejects(()=>rewriteMarkdown(denseStep,{...focused,signal:controller.signal,
    generate:async s=>{ if(++calls===2) controller.abort(); return s; },
    emit(){ assert.fail('中止后不能写出首轮内容'); },
  }),{name:'AbortError'});
  calls=0;
  const result=await rewriteMarkdown(denseStep+'\n'+denseStep,{...focused,generate:async s=>++calls===1?'只有一段':s});
  assert.equal(calls,3);
  assert.equal(result.focus.calls,0);
});

test('重点段补改若只给一句摘要，不覆盖已通过校验的首稿', async () => {
  const source = '点击打开文件，找到要导出的目录，选择原来的格式，然后点击导出就能在目录里看到文件。';
  const result=await rewriteMarkdown(source,{...focused,
    generate:async (s,p)=>p.includes('这是补改')?'导出文件即可。':s,
  });
  assert.equal(result.full,source);
  assert.equal(result.focus.failed,1);
});

import { reviewTask, retryMaterial } from '../server/core/tutorial-edit.js';
import { tutorialRebuild } from '../shared/rewrite.js';

test('极致档识别大段照抄后加长的段落，深度档和旧版报告保持原门槛', () => {
  const expanded = denseStep + '这个功能操作起来并不复杂，整个过程都非常直观，完成以后就可以接着进行下面的操作了。';
  const check = reviewTask(denseStep, expanded, tutorialRebuild);
  assert.ok(check.change > 25);
  assert.equal(check.retained,100);
  assert.equal(check.minor,true);
  assert.equal(reviewTask(denseStep, expanded).minor,false);
  assert.equal(reviewTask(denseStep, rephrased, tutorialRebuild).minor,false);
  assert.equal(reviewTask('保存设置。','保存设置以后退出。',tutorialRebuild).retained,null);
  const line = '选“本地，默认”，选目录（网络盘、共享盘），别带[[MD_22]]。';
  assert.deepEqual(JSON.parse(retryMaterial(line)),['选“本地，默认”，','选目录（网络盘、共享盘），','别带[[MD_22]]。']);
});

test('极致档对中度换词也再处理，回显数组和追加套话均不能覆盖首稿', async () => {
  const first = denseStep.replace('打开设置页面','先进入设置界面');
  const change = reviewTask(denseStep, first, tutorialRebuild).change;
  assert.ok(change > 8 && change < 25);
  for (const reply of ['echo','padding','rewrite']) {
    let calls=0;
    const result=await rewriteMarkdown(denseStep,{...focused,generate:async (s,p)=>{
      if(++calls===1) return first;
      assert.match(p,/分句数组/);
      const fragments=JSON.parse(s);
      assert.ok(fragments.length>1);
      assert.equal(fragments.join(''),denseStep);
      if(reply==='echo') return s;
      if(reply==='padding') return denseStep+'需要注意的是，上面这些操作，按照顺序做完以后，整个过程就全部完成了。';
      return rephrased;
    }});
    assert.equal(calls,2);
    assert.equal(result.full,reply==='rewrite'?rephrased:first);
    assert.deepEqual(result.focus.criteria,tutorialRebuild);
    assert.equal(result.focus.minor.length,reply==='rewrite'?0:1);
    assert.equal(result.focus.failed,reply==='echo'?1:0);
  }
});

test('首轮丢掉保护标记时，极致档可从原文修复，失败则单段恢复原文', async () => {
  const line='打开设置，选择导出目录，点击保存后再次导出，文件会放到 `D:/exports` 这个位置。';
  const text=['**3. 指定目录**','',line,'','![截图](secret.png)','','下面看效果。'].join('\n');
  const good='在设置页面里先选好导出目录，再点保存。下次导出的文件就能在 `D:/exports` 找到了。';
  for(const fix of [true,false]){
    let calls=0;
    const r=await rewriteMarkdown(text,{...focused,generate:async(s,p)=>{
      assert.doesNotMatch(s+p,/D:\/exports|secret.png/);
      assert.match(p,/3\. 指定目录/);
      if(++calls===1) return s.replace(/\[\[MD_\d+\]\]/,'别处');
      assert.match(p,/第1段依次保留/);
      const key=JSON.parse(s).join('').match(/\[\[MD_\d+\]\]/)[0];
      return good.replace('`D:/exports`',fix?key:'其他地方');
    }});
    assert.equal(calls,2);
    assert.equal(r.full,fix?text.replace(line,good):text);
    assert.deepEqual(r.retained,fix?[]:[1]);
    assert.equal(r.focus.repaired,fix?1:0);
  }
});

test('检查项可概括，保留首次打开的操作顺序并在报告里提示省略信息', async () => {
  const original = '第一次打开有四步图形引导。先是**系统检查**，内置Python环境、内存、显卡CUDA加速和镜像源`hf-mirror.com`全绿通过直接点继续：';
  const revision = '首次打开，会先来到**系统检查**页面，这个页面会进行Python环境、内存、显卡CUDA加速等检测，全绿通过后直接点继续：';
  for (const result of [revision, revision.replace('**系统检查**','系统检查'),revision.replace('**系统检查**','`系统检查`')]) {
    const review = createEditReview(5);
    const saved = await rewriteMarkdown(original,{...focused, observe:review.observe,
      generate:async(body,instruction)=>{
        assert.equal(body,original);
        assert.match(instruction,/从读者打开后看到的页面/);
        return result;
      },
    });
    assert.equal(saved.full,result);
    assert.deepEqual(saved.retained,[]);
    assert.equal(saved.focus.calls,0);
    assert.match(review.summarize().notes.join(),/hf-mirror\.com/);
    assert.match(review.summarize().notes.join(),/四步图形引导/);
  }
});

test('行内反引号和加粗可拆分、删除或改成别的排版，选区偏移不随标记长度变化', async () => {
  const lines = [
    'Windows选`.exe`，macOS选`.dmg`，然后安装。',
    '在`设置 > 共享和远程访问`里打开共享，默认使用`3900`端口。',
    '接着选**模型包**，界面分了`快速、均衡、质量、最大`四档。',
    '**所有项目通过后点继续。**',
  ];
  const revised = [
    'Windows下载**.exe**，macOS下载.dmg，装好就行。',
    '点开设置里的**共享和远程访问**，开启共享，默认端口是3900。',
    '选模型包时，可以选`快速`、`均衡`、**质量**或最大这四档。',
    '检查全都通过了就点继续。',
  ];
  const prefix='## 原文\r\n\r\n',suffix='\r\n\r\n![截图](example.png)\r\n后文不要动。';
  const source=prefix+lines.join('\r\n\r\n')+suffix;
  const out=await rewriteMarkdown(source,{reportRanges:[{start:prefix.length,end:source.length-suffix.length}],
    generate:async body=>{
      assert.equal(body,lines.join('\n\n'));
      return revised.join('\n\n');
    },emit(){},progress(){},
  });
  assert.equal(out.full, prefix+revised.join('\r\n\r\n')+suffix);
  assert.deepEqual(out.retained,[]);
});

test('排版可调，命令、地址、选项、后缀和数值仍校验，不能伪造镜像源', async () => {
  const lines = [
    '打开设置，输入镜像源`mirror.example.com`，点击确定。',
    '打开系统检查，检测内存、显卡和镜像源`mirror.example.com`，都通过后点继续。',
    '选择好`快速、均衡、质量、最大`这四档中的一个就可以。',
    'Windows下载`.exe`，macOS下载`.dmg`，按提示安装。',
    '打开浏览器，访问本机的`3900`端口，查看进度。',
    '运行 `docker compose up -d` 之后再检查容器有没有启动。',
  ];
  const out=await rewriteMarkdown(lines.join('\n'),{emit(){},progress(){},generate:async body=>{
    const parts=body.split('\n\n');
    assert.doesNotMatch(parts[0],/mirror\.example/);
    assert.doesNotMatch(body,/docker compose/);
    return [
      parts[0].replace(/\[\[MD_\d+\]\]/,''),
      parts[1].replace('mirror.example.com','other.example.com'),
      parts[2].replace('均衡、',''),
      parts[3].replace('.exe','.dmg'),
      parts[4].replace('3900','3901'),
      parts[5].replace(/\[\[MD_\d+\]\]/,'`$&`').replace('之后再检查','以后再看'),
    ].join('\n\n');
  }});
  assert.deepEqual(out.retained,[1,2,3,4,5]);
  assert.equal(out.full,lines.join('\n').replace('之后再检查','以后再看'));
  assert.match(out.fallbackDetails[1].reason,/域名/);
  assert.match(out.fallbackDetails[3].reason,/后缀/);
});

test('首轮损坏占位符而补改幅度小时，采用通过校验的补稿',async()=>{
  const text='打开设置，选择文件夹，点击保存，然后在 `D:/exports` 目录下确认文件是否已经导出。';
  const out=await rewriteMarkdown(text,{...focused,generate:async (body,prompt)=>{
    if(prompt.includes('这是补改')) return JSON.parse(body).join('').replace('然后','之后');
    return body.replace(/\[\[MD_\d+\]\]/,'');
  }});
  assert.equal(out.full,text.replace('然后','之后'));
  assert.equal(out.focus.repaired,1);
  assert.equal(out.focus.minor.length,1);
  assert.deepEqual(out.retained,[]);
});

test('允许概括引导和简化排版，仍拦截改写步数、颠倒端口限制', async () => {
  const text='首次打开有四步引导。\n不要填`3900`，先核对服务端口。\n填写完毕。';
  const out=await rewriteMarkdown(text,{generate:async s=>s.replace('四步','三步')
    .replace('不要填`3900`','填3900').replace('填写完毕','填好了'),emit(){},progress(){}});
  assert.deepEqual(out.retained,[1,2]);
  assert.equal(out.full,text.replace('填写完毕','填好了'));
});

import {prepareReview,decideParagraph} from '../server/core/paragraph-review.js';
import {selectedUnits} from '../shared/paragraph-range.js';

test('连续片段只写一次，保留空白、其他段落和待复核坐标，不能跨越保护区域',async()=>{
  const text='第一句的文字需要进一步修改。第二句也要在原来的基础上调整。\r\n\r\n换行后依然是正文。\r\n\r\n## 受保护的标题\r\n\r\n最后一段保留原样。';
  const original=await rewriteMarkdown(text,{format:'markdown',segmented:{strength:5},emit(){},progress(){},generate:async s=>s});
  const units=original.unitRanges;
  assert.equal(units.length,4);
  const v={id:'v2',text,humanize:{...original,mode:'markdown',intensity:3,retained:[1,3,4],fallbackDetails:[{paragraph:3},{paragraph:4}]}};
  assert.deepEqual(selectedUnits(units,text,0,units[0].output[1]),{first:1,last:1});
  assert.deepEqual(selectedUnits(units,text,0,units[2].output[0]),{first:1,last:2});
  assert.equal(selectedUnits(units,text,units[1].output[1],units[2].output[0]),null);
  const edit={paragraph:1,lastParagraph:3,scope:'body',action:'edit',parts:['修改第一句。','这一句也改好了。','下一行仍然有正文。']};
  const result=decideParagraph({text},v,edit);
  assert.equal(result.text,edit.parts[0]+edit.parts[1]+'\r\n\r\n'+edit.parts[2]+text.slice(units[2].output[1]));
  assert.deepEqual(result.humanize.retained,[4]);
  assert.deepEqual(result.humanize.fallbackDetails,[{paragraph:4}]);
  assert.equal(result.text.slice(...result.humanize.unitRanges[3].output),'最后一段保留原样。');
  assert.equal(decideParagraph({text},{...result,id:'v3'},{...edit,action:'keep'}).text,text);
  assert.throws(()=>decideParagraph({text},v,{...edit,lastParagraph:4,action:'keep'}),/原文位置/);
  assert.throws(()=>decideParagraph({text},v,{...edit,parts:['只写一段']}),/数量/);
  assert.throws(()=>decideParagraph({text},v,{...edit,parts:['第一句','', '下一行']}),/填写/);
  assert.equal(v.text,text);
});

test('单段失败保留首轮和补改候选，模型不能借别段标记取出链接',async()=>{
  const source={id:'src',text:'# 部署\n![保密图片](private.png)\n打开设置，选择导出目录，点击保存，重启后再检查端口 5678 的状态。'};
  const out=await rewriteMarkdown(source.text,{...focused,generate:async (s,p)=>
    p.includes('这是补改') ? JSON.parse(s).join('').replace('5678','4567') : s.replace('5678','1234')+'[[MD_2]]'});
  assert.equal(out.full,source.text);
  assert.deepEqual(out.retained,[1]);
  const detail=out.fallbackDetails[0];
  assert.equal(detail.candidates.length,2);
  assert.ok(!JSON.stringify(detail.candidates).includes('private.png'));
  const v={id:'v2',text:out.full,humanize:{...out,intensity:5,mode:'markdown'}};
  assert.throws(()=>decideParagraph(source,v,{paragraph:1,action:'accept',index:0}),/标记/);
  const result=decideParagraph(source,v,{paragraph:1,action:'accept',index:1});
  assert.equal(result.text,source.text.replace('5678','4567'));
  assert.deepEqual(result.humanize.fallbackDetails,[]);
  assert.equal(result.humanize.editReview.units,1);
  assert.equal(result.humanize.focus.minor.length,0);
  assert.equal(v.text,source.text);
});

test('同文重复和选区偏移，手改后只影响指定段，剩余项和净稿定位同步',async()=>{
  const line='用端口 1234 访问本地服务。';
  const source={text:'开头。'+line+'中间😀'+line+'结尾。\r\n下一行。'};
  const reportRanges=[source.text.indexOf(line),source.text.lastIndexOf(line)].map(start=>({start,end:start+line.length}));
  const out=await rewriteMarkdown(source.text,{emit(){},progress(){},reportRanges,generate:async s=>s.replaceAll('1234','1235')});
  const v={id:'a',text:out.full,humanize:{...out,intensity:3,mode:'markdown'}};
  const manual='请在浏览器里访问本机端口 1234。\n这里是新增说明。';
  const first=decideParagraph(source,v,{paragraph:1,action:'edit',text:manual});
  assert.equal(first.text,source.text.replace(line,manual.replace('\n','\r\n')));
  assert.deepEqual(first.humanize.retained,[2]);
  assert.equal(first.text.slice(...first.humanize.unitRanges[1].output),line);
  const saved={...first,id:'b'};
  const second=decideParagraph(source,saved,{paragraph:2,action:'keep'});
  assert.equal(second.changed,false);
  assert.deepEqual(second.humanize.retained,[]);
  assert.throws(()=>decideParagraph(source,{...saved,humanize:second.humanize},{paragraph:2,action:'keep'}),/已处理/);
  assert.throws(()=>decideParagraph(source,v,{paragraph:2,action:'edit',text:'   '}),/填写/);
});

test('旧版回退可从 PDF 原文范围恢复定位，不同段的相同开头不混淆',async()=>{
  const source={text:'## 教程\r\n固定段。\r\n普通句子。\r\n使用端口 5678。\r\n使用端口 5678。\r\n'};
  const ranges=[{start:source.text.indexOf('普通'),end:source.text.length}];
  const v={id:'old', text:source.text.replace('普通句子','修改过的普通句子'),
    humanize:{intensity:5,reportScope:{ranges},mode:'markdown',retained:[3],fallbackDetails:[{paragraph:3,excerpt:'使用端口 5678。'}]}};
  prepareReview(source,v);
  assert.equal(v.humanize.unitRanges[2].output[0],v.text.lastIndexOf('使用端口'));
  const saved=decideParagraph(source,v,{paragraph:3,action:'edit',text:'末段已手改。'});
  assert.ok(saved.text.endsWith('使用端口 5678。\r\n末段已手改。\r\n'));
  assert.equal(saved.humanize.editReview.units,3);
});

import { supportsOutline } from '../shared/rewrite.js';
const outlineOptions={ intensity:5,tutorial:true,outlineFirst:true,retryLight:true,progress(){},emit(){} };
const planOf=(...entries)=>JSON.stringify({tone:'作者带读者操作，保持口语',paragraphs:entries.map((facts,i)=>({id:i+1,role:'操作说明',facts}))});

test('提纲重写只用于自动匹配、保留格式的普通文章和教程高档位',()=>{
  for (const genre of ['article','tutorial']) {
    assert.equal(supportsOutline(genre,3),false);
    assert.equal(supportsOutline(genre,4),true);
    assert.equal(supportsOutline(genre,5,'base',true),false);
    assert.equal(supportsOutline(genre,5,'repo01'),false);
  }
  assert.equal(supportsOutline('novel',5),false);
});

test('计划只读取当前可编辑范围，成文用提纲，技术标记保留，首轮不显示 JSON，不叠加自动补改',async()=>{
  const prefix='## 绿色标题\r\n\r\n不参与的绿色原文。\r\n\r\n';
  const portion='这一步最容易忽略。先选择 3900 端口，保存后运行 \x60docker ps\x60 查看服务状态。';
  const suffix='\r\n\r\n![截图](private.png)\r\n不参与的下一段。';
  const chunks=[], previews=[],calls=[],events=[];
  const out=await rewriteMarkdown(prefix+portion+suffix,{...outlineOptions,
    reportRanges:[{start:prefix.length,end:prefix.length+portion.length}],
    progress:v=>events.push(v),emit:s=>chunks.push(s),preview:p=>previews.push(p.partial),
    generate:async (s,p,delta,stage)=>{
      calls.push(stage);
      assert.doesNotMatch(s+p,/不参与|绿色标题|docker ps|private.png/);
      if(stage==='plan'){
        const rows=JSON.parse(s);
        assert.equal(rows.length,1);
        assert.match(rows[0].text,/最容易忽略/);
        const key=rows[0].text.match(/\[\[MD_\d+\]\]/)[0];
        const facts=planOf(['作者提醒易漏步骤','选择 3900 端口','保存后运行 '+key+' 查看服务状态']);
        delta(facts);
        return '\x60\x60\x60json\n'+facts+'\n\x60\x60\x60';
      }
      assert.equal(stage,'write');
      assert.doesNotMatch(s+p,/最容易忽略/);
      assert.match(p,/根据提纲成文/);
      const data=JSON.parse(s);
      assert.equal(data.paragraphs[0].source,undefined);
      const key=data.paragraphs[0].facts[2].match(/\[\[MD_\d+\]\]/)[0];
      const result='别漏了这一步。端口选 3900，保存后再运行 '+key+'，就能查看服务状态。';
      delta(result);
      return result;
    }});
  assert.equal(out.full,prefix+'别漏了这一步。端口选 3900，保存后再运行 \x60docker ps\x60，就能查看服务状态。'+suffix);
  assert.equal(out.full,chunks.join(''));
  assert.doesNotMatch(previews.join(''),/facts|paragraphs/);
  assert.deepEqual(calls,['plan','write']);
  assert.deepEqual(events.map(e=>e.stage),['plan','write',undefined]);
  assert.equal(out.outline.planned,1);
  assert.equal(out.focus.retry,false);
  assert.equal(out.focus.calls,0);
});

test('提纲数字错误、步骤或术语遗漏和逐字照抄时，只让对应段直接改写',async()=>{
  const source=['打开软件，先看界面的提示。','这次下载需要8.5GB空间。','保存后重启。','打开 VoiceStudio 看详情。',denseStep];
  const out=await rewriteMarkdown(source.join('\n'),{...outlineOptions,generate:async(s,p,delta,stage)=>{
    if (stage==='plan') return planOf(['启动软件','查看提示'],['占用8.5MB空间'],['保存后退出'],['打开看详情'],[denseStep]);
    assert.equal(stage,'write');
    const data=JSON.parse(s).paragraphs;
    assert.equal(data[0].source,undefined);
    assert.deepEqual(data.slice(1).map(d=>d.source),source.slice(1));
    return ['软件打开后，先看看界面上有什么提示。',...source.slice(1)].join('\n');
  }});
  assert.equal(out.outline.planned,1);
  assert.equal(out.outline.direct,4);
  const rows=out.outline.batches[0].rows;
  assert.match(rows[1].reason,/单位/);
  assert.match(rows[2].reason,/步骤/);
  assert.match(rows[3].reason,/术语/);
  assert.match(rows[4].reason,/照录/);
  assert.deepEqual(out.retained,[]);
});

test('提纲缺行、编号错位或无效 JSON 时整批直改，异常或取消不调用下阶段',async()=>{
  for(const plan of ['not json',planOf(['一段']),planOf(['甲'],['乙']).replace('"id":2','"id":1')]){
    const calls=[];
    const out=await rewriteMarkdown('打开界面。\n保存退出。',{...outlineOptions,generate:async(s,p,d,stage)=>{
      calls.push(stage);
      return stage==='plan'?plan:s;
    }});
    assert.deepEqual(calls,['plan','direct']);
    assert.equal(out.outline.direct,2);
    assert.equal(out.full,'打开界面。\n保存退出。');
  }
  const ctrl=new AbortController();
  let n=0;
  await assert.rejects(()=>rewriteMarkdown(denseStep,{...outlineOptions,signal:ctrl.signal,generate:async()=>{
    n++;
    ctrl.abort();
    return 'ignore';
  }}),{name:'AbortError'});
  assert.equal(n,1);
  await assert.rejects(()=>rewriteMarkdown(denseStep,{...outlineOptions,generate:async()=>{throw new Error('HTTP 429');}}),/429/);
});

test('拆批复用已校验的提纲，生成后依旧校验单位，禁止模型把 JSON 写入正文',async()=>{
  const calls=[];
  const out=await rewriteMarkdown('等待3秒。\n接着查看结果。',{...outlineOptions,
    generate:async(s,p,d,stage)=>{
      calls.push(stage);
      if(stage==='plan') return planOf(['用时3秒'],['查看结果']);
      const rows=JSON.parse(s).paragraphs;
      if(rows.length===2)return '错误段数。';
      return rows[0].facts[0].includes('3秒')?'等待3分钟。':'然后看看结果。';
    }});
  assert.deepEqual(calls,['plan','write','write','write']);
  assert.equal(out.full,'等待3秒。\n然后看看结果。');
  assert.deepEqual(out.retained,[1]);
  assert.equal(out.fallbackDetails[0].candidates[0].text,'等待3分钟。');
  const previews=[];
  await assert.rejects(()=>rewriteMarkdown('看看结果。',{...outlineOptions,preview:p=>previews.push(p),
    generate:async(s,p,d,stage)=>{
      if(stage==='plan')return planOf(['查看结果']);
      d(s);
      return s;
    }}),/返回了提纲/);
  assert.deepEqual(previews,[]);
});

import { batchLimit, isDeepSeek } from '../shared/rewrite.js';

test('批次并发自动识别 DeepSeek，其他模型默认串行，允许手动选 1 到 4 批',()=>{
  for(const name of ['deepseek-v4.1-flash','deepseek-flash','deepseek-v4-pro','DeepSeek/deepseek-v4-flash']){
    assert.ok(isDeepSeek(name));
    assert.equal(batchLimit(name,0),2);
    assert.equal(batchLimit(name,1),1);
  }
  assert.equal(batchLimit('qwen4-35b-a3b',0),1);
  assert.equal(batchLimit('custom',4),4);
  assert.equal(batchLimit('custom',-1),1);
});

test('批次乱序完成时按文章顺序预览、提交并定位回退段，不超过并发数',async()=>{
  const text=Array.from({length:22},(_,i)=>'原始段落'+(i+1)+'，有一行内容。').join('\r\n\r\n');
  let active=0,peak=0,unlock;
  const gate=new Promise(resolve=>{unlock=resolve});
  const ends=[],chunks=[],previews=[],done=[],order=[];
  const out=await rewriteMarkdown(text,{concurrency:2,
    generate:async(s,p,delta,stage,batch)=>{
      active++;peak=Math.max(active,peak);
      assert.equal(stage,'direct');
      const value=s.replaceAll('原始','改写后的').replace('段落11，','段落123，');
      delta(value);
      if(batch===1)await gate;
      if(batch===3)unlock();
      active--;done.push(batch);
      return value;
    },emit:(s,n)=>{chunks.push(s);ends.push(n)},preview:p=>previews.push(p),progress(){},
    observe:(s)=>order.push(s)});
  assert.equal(peak,2);
  assert.deepEqual(done,[2,3,1]);
  assert.equal(previews.length,1);
  assert.doesNotMatch(previews[0].partial,/段落10/);
  assert.equal(chunks.join(''),out.full);
  assert.equal(out.full,text.replaceAll('原始','改写后的').replace('改写后的段落11，','原始段落11，'));
  assert.deepEqual(order,text.split('\r\n\r\n'));
  assert.equal(ends.at(-1),text.length);
  assert.ok(ends.every((end,i)=>!i || end>ends[i-1]));
  assert.deepEqual(out.retained,[11]);
  assert.equal(out.full.slice(...out.unitRanges[10].output),'原始段落11，有一行内容。');
});

test('并行提纲保留真实起始段号，取消时待发布批次不得写出',async()=>{
  const text=Array.from({length:12},(_,i)=>'第'+(i+1)+'段。').join('\n');
  const r=await rewriteMarkdown(text,{...outlineOptions,concurrency:2,generate:async(s,p,d,stage,n)=>{
    if(stage==='plan'){
      if(n===1)await new Promise(r=>setTimeout(r,25));
      return planOf(...JSON.parse(s).map(row=>[row.text]));
    }
    return JSON.parse(s).paragraphs.map(row=>row.facts[0]).join('\n\n');
  }});
  assert.equal(r.full,text);
  assert.deepEqual(r.outline.batches.map(x=>x.start),[1,10]);
  const ctrl=new AbortController();
  await assert.rejects(()=>rewriteMarkdown(text,{concurrency:2,signal:ctrl.signal,progress(){},
    emit(){assert.fail('取消后不允许发布未完成的批次')},
    generate:async(s,p,d,stage,n)=>{
      if(n===1){await new Promise(r=>setTimeout(r,25));ctrl.abort()}
      return s;
    }}),{name:'AbortError'});
});

test('报告指定前言时不再跳过重点处理，无报告时仍保留自然开头',async()=>{
  const text='## 前言\n\n这段前言交代了读者为什么需要这套配置，以及软件安装和实际验证时使用的具体条件。';
  const base={...focused,retryLight:false,generate:async s=>s};
  assert.equal((await rewriteMarkdown(text,base)).focus.total,0);
  const out=await rewriteMarkdown(text,{...base,reportRanges:[{start:0,end:text.length}],generate:async (s,p)=>{
    assert.match(p,/作者要验证什么/);
    return s;
  }});
  assert.equal(out.focus.total,1);
});
