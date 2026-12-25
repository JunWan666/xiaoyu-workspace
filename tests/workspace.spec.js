import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { sampleMarkdown, samplePdf, localMarkdown, exampleMarkdown, legacyRoot } from '../scripts/sample-paths.mjs';

const home = mkdtempSync(join(tmpdir(), 'xiaoyu-workspace-'));
let server, mock, origin, lastCall, lastMessages;
let batchReadGate;
const errors = [];
const reportCalls = [];
const segmentCalls = [];
const segmentPayloads = [];
const selectionCalls=[];
const outlineCalls = [];
const proofCalls=[];
const creationRun={active:0,peak:0,order:[]};
const planSource = '项目配置完成以后，在这里先把改动保存下来，再重新启动服务，之后就可以查看结果了。';
const planResult = '先保存项目配置，再重启服务。等服务起来后，看看结果。';
const checkOriginal = '第一次打开有四步图形引导。先是**系统检查**，内置Python环境、内存、显卡CUDA加速和镜像源`hf-mirror.com`全绿通过直接点继续：';
const checkEdited = '首次打开，会先来到**系统检查**页面，这个页面会进行Python环境、内存、显卡CUDA加速等检测，全绿通过后直接点继续：';
test.use({ channel: process.env.XIAOYU_BROWSER || (process.platform==='win32' ? 'msedge' : undefined) });
test.beforeAll(async () => {
  mock = createServer(async (req, res) => {
    if(req.url==='/slots-test/props')return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({
      total_slots:64,default_generation_settings:{n_ctx:1024},model_path:'internal'
    }));
    if (req.url === '/missing/v1/models') return res.writeHead(404).end();
    if (req.url === '/catalog/models' && req.method === 'GET') {
      const data = ['local/Qwen3','qwen-chat','other-model','qwen-chat'].map(id => ({ id }));
      return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({data}));
    }
    if (req.method === 'GET') return res.writeHead(503).end();
    let payload = '';
    for await (const part of req) payload += part;
    const data = JSON.parse(payload);
    if (req.url === '/catalog/chat/completions') {
      lastCall = data;
      if (!data.stream) {
        const choices = data.model === 'bad-response' ? [] : [{message:{content:'OK'}}];
        return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({choices}));
      }
    }
    if (!data.stream) return res.writeHead(503).end();
    if(data.model==='mock-editor'){
      const input=JSON.parse(data.messages.at(-1).content);
      proofCalls.push(input);
      const {original,text,quote}=input;
      if(quote){
        res.writeHead(200,{'Content-Type':'text/event-stream'});
        res.write('data: '+JSON.stringify({choices:[{delta:{reasoning_content:'核对数字'}}]})+'\n\n');
        if(quote.startsWith('需要停止'))return;
        const suggestion=quote.startsWith('生成异常')?input.originalQuote:'备份只留 7 天，不能上传到云端。';
        const content=JSON.stringify({suggestion});
        return res.end('data: '+JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
      }
      const issue=original?{kind:'语义变化',line:1,quote:'配音',originalQuote:'字幕',reason:'术语含义改变',suggestion:'字幕'}:
        {kind:'错别字',line:1,quote:'校队',reason:'用字有误',suggestion:'校对'};
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      res.write('data: '+JSON.stringify({choices:[{delta:{reasoning_content:'校对中，正在检查范围。'}}]})+'\n\n');
      const waitingForStop=text.startsWith('配音改写第1行');
      if(waitingForStop)await new Promise(resolve=>setTimeout(resolve,500));
      let issues=[issue];
      if(text.startsWith('我门'))issues=[
        {kind:'标点',line:3,quote:'，，',reason:'重复逗号',suggestion:'，'},
        {kind:'错别字',line:1,quote:'我门',reason:'同音误写',suggestion:'我们'},
        {kind:'语法',line:3,quote:'在在',reason:'重复用字',suggestion:'在'},
        {kind:'其他',quote:'不能定位',reason:'不应出现',suggestion:'缺失'},
      ];
      if(original?.startsWith('备份文件'))issues=[
        {kind:'语义变化',quote:text.split('\n')[0],originalQuote:original.split('\n')[0],
          reason:'期限和上传条件都变了',suggestion:original.split('\n')[0]},
        {kind:'术语',quote:'配音',originalQuote:'字幕',reason:'术语含义改变',suggestion:'字幕'},
      ];
      const raw=JSON.stringify({issues});
      for(let i=0;i<raw.length;i+=11){
        res.write('data: '+JSON.stringify({choices:[{delta:{content:raw.slice(i,i+11)}}]})+'\n\n');
        await new Promise(resolve=>setTimeout(resolve,18));
      }
      // 取消用例让渠道保持连接，确保页面在 done 之前就展示可定位的建议。
      if(waitingForStop)return;
      return res.end('data: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
    }
    if (data.model==='demo-deployment') {
      segmentPayloads.push(data);
      segmentCalls.push(data.messages);
      const source=data.messages.at(-1).content;
      const content=source.replace('原来的句子','修改后的句子');
      res.writeHead(200, {'Content-Type':'text/event-stream'});
      return res.end('data: '+JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
    }
    lastMessages = data.messages;
    const system=data.messages.find(message=>message.role==='system')?.content||'';
    const source=data.messages.at(-1)?.content||'';
    if (system.includes('原文中需要编辑的片段')) reportCalls.push(data.messages);
    let text = source.split('\n\n').map(line=>line.replace('原来的句子','修改后的句子')).join('\n\n');
    if(source.startsWith('跨句演示')){
      if(selectionCalls.includes(source))text=source.replace('原来的句子','换一种写法');
      selectionCalls.push(source);
    }
    // 公开示例同时用于逐段修订演示和五档原样回显测试。
    if(data.top_k!=null){
      text=text.replace('我一般先把大家提到的书名记下来','我习惯先把大家提到的书名列出来')
        .replace('下次有人问起某一段话','下回有人问到书里的一段话')
        .replace('在文本编辑器里新建','打开文本编辑器，新建')
        .replace('可以把日期也写进','可以把日期加到');
    }
    if (system.includes('原文中需要编辑的片段')) {
      text = text.replace(checkOriginal,checkEdited).replace('这里有个注意点','有一处需要留意').replace('同一Wi-Fi下手机扫码','应当保持不变');
    }
    if (system.includes('这是补改')) {
      text = source.split('\n\n').map(line => JSON.parse(line).join('')).join('\n\n');
      text = text.replace('打开设置页面，选择输出目录，点击保存，下一次导出时文件就会放在这个目录里。', '在设置页面先选好输出目录，再点保存。下次导出时，到刚才选的目录里就能找到文件了。');
    }
    if (source.includes('测试旧段')) text = source.replace('测试旧段','重新生成的候选');
    if (source.includes('段落复核')) text = text.replaceAll('8G','16G').replaceAll('3秒','5秒');
    if (system.includes('此轮只整理材料')) {
      outlineCalls.push(data.messages);
      const paragraphs=JSON.parse(source).map(({id})=>({id,role:'操作说明',facts:['保存项目配置','重新启动服务','查看结果']}));
      text=JSON.stringify({tone:'面向读者的操作说明',paragraphs});
    } else if (system.includes('本轮根据提纲成文')) {
      outlineCalls.push(data.messages);
      text=planResult;
    }
    if (source.includes('链接异常')) text = text.replace(/\[\[MD_\d+\]\]/g, '');
    res.writeHead(200, {'Content-Type': 'text/event-stream'});
    const send = choice => res.write('data: ' + JSON.stringify({ choices: [choice] }) + '\n\n');
    if(batchReadGate&&source.startsWith('批量查看第二篇')){
      send({delta:{content:text.slice(0,5)}});
      await batchReadGate.promise;
      text=text.slice(5);
    }
    if(source.startsWith('实时速度验证')){
      for(let i=0;i<4;i++){
        const content=text.slice(i*4,i===3?undefined:i*4+4);
        res.write('data: '+JSON.stringify({choices:[{delta:{content}}],timings:{predicted_n:5*(i+1)}})+'\n\n');
        await new Promise(resolve=>setTimeout(resolve,300));
      }
      send({finish_reason:'stop'});
      res.write('data: '+JSON.stringify({choices:[],usage:{completion_tokens:20}})+'\n\n');
      return res.end('data: [DONE]\n\n');
    }
    if(source.startsWith('创作并发验证')){
      creationRun.peak=Math.max(creationRun.peak,++creationRun.active);
      creationRun.order.push(source);
      send({delta:{content:text.slice(0,6)}});
      await new Promise(resolve=>setTimeout(resolve,120));
      creationRun.active--;
      text=text.slice(6);
    }
    if(!source.includes('\n') && (source.startsWith('第2段原来的句子，请核对内容再保存。') || source.startsWith('单段流式验证') || source.startsWith('单段数值验证'))){
      const prefix=source.startsWith('第2段')?'第2段已重新写好':'本段正在逐字生成';
      send({delta:{content:prefix}});
      await new Promise(resolve=>setTimeout(resolve,850));
      if(res.destroyed)return;
      text=source.startsWith('单段数值验证')?'，显存变成16G。':'，请核对内容再保存。';
    }
    if (source.includes('验证分配顺序')) await new Promise(resolve=>setTimeout(resolve,180));
    if (source.includes('长文跟随测试')) {
      send({delta:{reasoning_content:'仅用于验证不落盘的模拟字段'}});
      if (system.includes('这是补改')) {
        await new Promise(resolve=>setTimeout(resolve,950));
      }
      send({delta:{content:text}});
      await new Promise(resolve=>setTimeout(resolve,250));
      send({finish_reason:'stop'});
      res.write('data: '+JSON.stringify({choices:[],usage:{completion_tokens:320,completion_tokens_details:{reasoning_tokens:20}}})+'\n\n');
      return res.end('data: [DONE]\n\n');
    }
    if (source.startsWith('逐字测试')) {
      send({delta:{content:'逐字测试，新的内容。'}});
      await new Promise(resolve => setTimeout(resolve, 1500));
      text = '后面的段落保持原样。';
    }
    if(source.includes('第一段需要继续改写')){
      send({delta:{content:text.slice(0,4)}});
      await new Promise(resolve=>setTimeout(resolve,1100));
      if(res.destroyed)return;
      text=text.slice(4);
    }
    for (const c of text) send({delta:{ content:c }});
    if (text.includes('等待取消')) return;
    send({finish_reason: text.includes('输出截断') ? 'length' : 'stop'});
    res.end('data: [DONE]\n\n');
  });
  mock.listen(0,'127.0.0.1');
  await once(mock, 'listening');
  const baseUrl = 'http://127.0.0.1:' + mock.address().port;
  writeFileSync(join(home,'config.json'),JSON.stringify({ channels:[{ name:'测试渠道', model:'mock-segmented-alias',purpose:'rewrite',maxConcurrency:4, baseUrl, id:'local', isDefault:true }] }));
  server = spawn(process.execPath, ['server/index.js'], { windowsHide:true, env:{...process.env, XIAOYU_HOME:home, XIAOYU_API_KEY:'', XIAOYU_LAN_CODE:'', XIAOYU_TRUST_LAN:'', XIAOYU_SETUP_CODE:'', XIAOYU_PUBLIC_URL:'', PORT:process.env.XIAOYU_TEST_PORT||'0', HOST:'127.0.0.1'} });
  server.stderr.on('data', d => console.error(String(d)));
  const [line] = await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('测试服务启动失败，请先释放 5678。')})]);
  origin = String(line).trim().split(' ').at(-1).replace('localhost','127.0.0.1');
});
test.afterAll(async () => {
  if (server && server.exitCode == null) { server.kill(); await once(server, 'exit'); }
  mock?.closeAllConnections();
  mock?.close();
  rmSync(home,{recursive:true,force:true});
});
test.beforeEach(async ({page},info) => {
  // 保留通用五档模式原有回归场景，逐段改写和校对流程走真实默认设置。
  if(!/逐段模式切换|示例教程|通用渠道校对|多机改写|全篇和本段流式|设置分类|文章创作默认顺序|跨句选区/.test(info.title))await page.addInitScript(()=>{
    const key='xiaoyu:workspace:1';
    if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({segmentEnabled:false}));
  });
  errors.length = 0;
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(origin);
  await expect(page.getByRole('button',{name:'自动识别'})).toBeEnabled();
});
test.afterEach(()=>expect(errors).toEqual([]));

async function checkSecretToggle(page,label){
  const field=page.getByLabel(label,{exact:true});
  const name=label==='API Key'?' API Key':label;
  const show=page.getByRole('button',{name:'显示'+name,exact:true});
  const hide=page.getByRole('button',{name:'隐藏'+name,exact:true});
  const value=await field.inputValue();
  await expect(field).toHaveAttribute('type','password');
  await expect(show).toHaveAttribute('type','button');
  await expect(show).toHaveAttribute('aria-controls',await field.getAttribute('id'));
  expect(await field.evaluate(el=>parseFloat(getComputedStyle(el).paddingRight))).toBeGreaterThanOrEqual(40);
  await show.click();
  await expect(field).toHaveAttribute('type','text');
  await expect(field).toHaveValue(value);
  await expect(page.locator('.secret-input input[type=text]')).toHaveCount(1);
  await hide.click();
  await expect(field).toHaveAttribute('type','password');
  await expect(field).toHaveValue(value);
}
test('教程导入、流式还原 Markdown、持久化、分支版本和移动端', async ({page}, testInfo) => {
  const click = name => page.getByRole('button',{name,exact:true}).click({timeout:3500});
  const left = page.getByRole('textbox',{name:'原文'});
  const right = page.getByRole('textbox',{name:'改写结果'});
  const screenshot = async name => page.screenshot({path:testInfo.outputPath(name+'.png'), fullPage:true});
  await page.setViewportSize({width:1366,height:800});
  await screenshot('desktop');
  const article = '# 智能家居搭建指南\n\n原来的句子，介绍安装步骤。\n\n## 安装服务\n\n![面板](./images/a(1).png)\n\n```sh\ndocker compose up -d\n```\n\n打开 [服务地址](https://example.org/) 查看 `status`，确认服务已经启动并能正常连接。';
  await page.locator('input[type=file]').setInputFiles({name:'安装教程.md',mimeType:'text/markdown',buffer:Buffer.from(article)});
  await expect(left).toHaveValue(article);
  await expect(page.getByRole('region',{name:'修订内容'})).toHaveText(article);
  await expect(page.getByRole('button',{name:'Markdown 教程'})).toHaveAttribute('aria-pressed','true');
  await left.press('Control+Enter');
  await expect(page.locator('.revisions ins')).toContainText('修改后');
  await expect(page.locator('.revisions del')).toContainText('原来');
  await click('净稿');
  await expect(right).toHaveValue(article.replace('原来的句子','修改后的句子'));
  await click('扫描报告');
  await expect(page.getByText('技术教程 · 保真编辑')).toBeVisible();
  await page.getByText('查看实际发送的提示词').click();
  await expect(page.locator('dialog pre')).toContainText('安装服务');
  await expect(page.locator('dialog pre')).not.toContainText('人物关系');
  await click('关闭');
  await click('对比');
  await expect(page.getByText('删除 1 段 · 新增 1 段 · 相同 5 段')).toBeVisible();
  await click('关闭');
  await click('录入分数');
  await page.getByRole('spinbutton',{name:/单独的 AIGC 分数/}).fill('0.425');
  await click('保存分数');
  await expect(page.getByRole('button',{name:'0.425'})).toBeVisible();
  await page.reload();
  await click('净稿');
  await expect(right).toHaveValue(article.replace('原来的句子','修改后的句子'));
  await click('风格扫描');
  await page.getByRole('button',{name:/第 1 段/}).click();
  await expect(left).toBeFocused();
  await page.setViewportSize({width:390,height:844});
  await screenshot('mobile');
  for(const width of [320,390,768,970,1280]) {
    await page.setViewportSize({width,height:800});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await screenshot('results');
  await expect(page.getByRole('button',{name:/仅改选区/})).toBeVisible();
  await click('取消选区');
  await expect(left).toBeFocused();
  await expect.poll(()=>left.evaluate(el=>el.selectionEnd-el.selectionStart)).toBe(0);
  await expect(left).toHaveValue(article);
  const rewrite=page.locator('.source button.run');
  await expect(rewrite).toContainText('重新改写');
  await rewrite.click();
  await expect(page.getByText('V3',{exact:true})).toBeVisible();
  await click('对比');
  await expect(page.getByLabel('对比起点').locator('option:checked')).toContainText('V1');
  await click('关闭');
  await click('用作原文');
  await expect(left).toHaveValue(article.replace('原来的句子','修改后的句子'));
  await click('新建文档');
  await click('文档历史');
  await page.getByRole('button',{name:/安装教程/}).click();
  await page.getByRole('button',{name:'打开版本'}).first().click();
  await expect(left).toHaveValue(article);
});
test('普通段落、停止和截断不保存、不覆盖同时录入的分数',async ({page, request})=>{
  const left=page.getByRole('textbox',{name:'原文'});
  await page.getByRole('button',{name:'普通文章'}).click();
  await left.fill('等待取消，原来的句子。');
  await page.getByRole('button',{name:/开始改写/}).click();
  await expect(page.locator('.revisions ins')).toContainText('修改后');
  const docs = await (await request.get(origin+'/api/docs')).json();
  const address = origin+'/api/docs/'+docs.find(d=>d.title.startsWith('等待取消')).id;
  const first = (await (await request.get(address)).json()).versions[0];
  await request.post(address+'/versions/'+first.id+'/score',{data:{aigc:0.35}});
  await page.getByRole('button',{name:'停止生成'}).click();
  await expect(page.getByRole('alert')).toContainText('已停止');
  await expect(page.getByRole('button',{name:'用作原文'})).toBeDisabled();
  await left.fill('输出截断。');
  await left.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('长度上限');
  const current = await (await request.get(address)).json();
  expect(current.versions).toHaveLength(2);
  expect(current.versions[0].score.aigc).toBe(0.35);
  await page.getByRole('button',{name:'渠道管理'}).click();
  await page.getByRole('button',{name:'测试连接'}).click();
  await expect(page.getByText('连接失败 503')).toBeVisible();
});
test('修订跟随返回内容，未处理的原文不会被标为删除', async ({page}, testInfo) => {
  const left = page.getByRole('textbox',{name:'原文'});
  const sentence = '逐字测试，旧的内容。后面的段落保持原样。';
  await left.fill(sentence);
  await left.press('Control+Enter');
  const region = page.getByRole('region',{name:'修订内容'});
  await expect(region.locator('ins')).toHaveText('新');
  await expect(region.locator('del')).toHaveText('旧');
  await expect(region.locator('del')).toHaveCSS('text-decoration-line','line-through');
  await expect(region.locator('.unprocessed')).toHaveText('后面的段落保持原样。');
  await expect(region.locator('.sweep')).toBeVisible();
  await page.screenshot({path:testInfo.outputPath('revising.png')});
  await expect(page.getByText('已保存',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'净稿'}).click();
  await expect(page.getByRole('textbox',{name:'改写结果'})).toHaveValue(sentence.replace('旧','新'));
});
test('链接丢失只保留对应段原文，后续章节照常改写', async ({page})=>{
  const original = '# 教程\n\n链接异常，这段需要保留网址 [官网](https://example.org/)。\n\n![图](screen.png)\n\n## 总结\n\n原来的句子。';
  await page.getByRole('textbox',{name:'原文'}).fill(original);
  await page.getByRole('button',{name:/开始改写/}).click();
  await expect(page.getByText(/已保留 1 段原文，查看原因/)).toBeVisible();
  await expect(page.getByText(/第 1 段.*链接异常.*格式或引用发生变化/)).toBeVisible();
  await page.getByRole('button',{name:'净稿'}).click();
  await expect(page.getByRole('textbox',{name:'改写结果'})).toHaveValue(original.replace('原来的句子','修改后的句子'));
});
test('网页占比和单独分数分开记录，比较源版本，刷新后仍可查看', async ({page}) => {
  const click = name => page.getByRole('button',{name,exact:true}).click({timeout:4000});
  const shares = async (a,b,c) => {
    for (const [i,n] of [a,b,c].entries()) await page.locator('dialog .shares input').nth(i).fill(String(n));
  };
  await page.getByRole('textbox',{name:'原文'}).fill('原来的句子。这句保留。');
  await click('保存到历史');
  await click('录入原文分数');
  await shares(50.19,42.22,7.59);
  await click('保存分数');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button',{name:/开始改写/}).click();
  await click('录入分数');
  await shares(40.88,51.69,9);
  await expect(page.getByRole('button',{name:'保存分数'})).toBeDisabled();
  await shares(40.88,51.69,7.43);
  await expect(page.getByText('-9.31 个百分点')).toBeVisible();
  await expect(page.getByText('+9.47 个百分点')).toBeVisible();
  await click('保存分数');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await click('人工 40.88%');
  await expect(page.locator('.shares input').first()).toHaveValue('40.88');
  await expect(page.getByRole('spinbutton',{name:/单独的 AIGC 分数/})).toHaveValue('');
});

test('小说自动匹配仓库 01，版本保存系统提示词和自定义要求', async ({page}) => {
  const click = name => page.getByRole('button',{name,exact:true}).click({timeout:4000});
  const left = page.getByRole('textbox',{name:'原文'});
  await left.fill('“原来的句子一直在这里。”小李指了指这一行。');
  await click('改写设置');
  await expect(page.getByLabel('提示词模板').locator('option:checked')).toContainText('仓库 01');
  await click('取消');
  await page.getByLabel('附加要求',{exact:true}).fill('请保持小李的人名');
  await left.press('Control+Enter');
  await click('扫描报告');
  await page.getByText('查看实际发送的提示词').click();
  await expect(page.locator('dialog pre')).toContainText('请保持小李的人名');
  await expect(page.locator('dialog pre')).not.toContainText('在这里粘贴');
  await expect(page.getByText('成稿核对')).toBeVisible();
  await click('关闭');
  await page.reload();
  await click('扫描报告');
  await expect(page.getByText('整篇处理',{exact:false})).toBeVisible();
});
test('新增渠道可搜索、刷新并实测指定模型，空参数不进入测试或改写请求', async ({page, request}, testInfo) => {
  const click = name => page.getByRole('button',{name,exact:true}).click({timeout:3600});
  const before = await (await request.get(origin + '/api/channels')).json();
  const endpoint = 'http://127.0.0.1:' + mock.address().port + '/catalog';
  await click('渠道管理');
  await page.getByRole('button',{name:/^通用渠道/}).click();
  await click('新增渠道');
  const view = page.getByRole('main');
  const model = view.getByRole('combobox',{name:'模型名称'});
  await view.getByLabel('接口地址').fill(endpoint);
  await expect(view.getByLabel('温度')).not.toBeVisible();
  await click('获取模型');
  await expect(view.getByRole('listbox').getByRole('option')).toHaveCount(3);
  await model.fill('QWen');
  await expect(view.getByRole('listbox').getByRole('option')).toHaveCount(2);
  await page.screenshot({path:testInfo.outputPath('model-search.png')});
  await model.press('ArrowDown');
  await model.press('Enter');
  await expect(model).toHaveValue('qwen-chat');
  await click('测试模型');
  await expect(view.getByText(/模型响应正常/)).toBeVisible();
  expect(lastCall.model).toBe('qwen-chat');
  expect(lastCall).not.toHaveProperty('temperature');
  expect(lastCall).not.toHaveProperty('max_tokens');
  expect(await (await request.get(origin + '/api/channels')).json()).toEqual(before);
  await click('刷新列表');
  await view.getByRole('option',{name:'local/Qwen3'}).click();
  await expect(view.getByText(/模型响应正常/)).toHaveCount(0);
  await expect(model).toHaveValue('local/Qwen3');
  await model.fill('bad-response');
  await model.press('Escape');
  await click('测试模型');
  await expect(view.getByText(/有效的对话响应/)).toBeVisible();
  await model.fill('manually-added');
  await model.press('Escape');
  await view.getByLabel('渠道名称').fill('联想测试');
  await click('保存渠道');
  await expect(view.getByText('联想测试',{exact:true})).toBeVisible();
  const saved = (await (await request.get(origin+'/api/channels')).json()).find(c=>c.name==='联想测试');
  expect(saved).not.toHaveProperty('temperature');
  expect(saved).not.toHaveProperty('maxTokens');
  const row = view.locator('article').filter({hasText:'联想测试'});
  await row.getByRole('button',{name:'编辑'}).click();
  await view.locator('summary').click();
  await view.getByLabel('温度').fill('0');
  await view.getByLabel('最大输出长度').fill('32');
  await click('测试模型');
  await expect(view.getByText(/模型响应正常/)).toBeVisible();
  expect(lastCall.temperature).toBe(0);
  expect(lastCall.max_tokens).toBe(32);
  await click('保存渠道');
  await row.getByRole('button',{name:'编辑'}).click();
  await expect(view.getByLabel('温度')).toHaveValue('0');
  await view.getByLabel('温度').fill('');
  await view.getByLabel('最大输出长度').fill('');
  await click('保存渠道');
  await expect(row).toBeVisible();
  await click('返回创作');
  await expect(page.getByLabel('改写模型')).toHaveCount(0);
  const chat=await request.post(origin+'/v1/chat/completions',{data:{model:saved.model,messages:[{role:'user',content:'这是原来的句子。'}]}});
  expect(chat.ok()).toBeTruthy();
  expect(lastCall.model).toBe('manually-added');
  const text = page.getByRole('textbox',{name:'原文'});
  await text.fill('这是原来的句子。');
  await text.press('Control+Enter');
  await expect(page.getByText('已保存',{exact:true})).toBeVisible();
  expect(lastCall.stream).toBe(true);
  expect(lastCall.model).toBe('manually-added');
  expect(lastMessages.at(-1).content).toBe('这是原来的句子。');
  expect(lastCall).not.toHaveProperty('temperature');
  expect(lastCall).not.toHaveProperty('max_tokens');
  await click('扫描报告');
  await expect(page.getByRole('dialog').getByText(/温度 服务默认.*输出上限 服务默认/)).toBeVisible();
  await request.delete(origin + '/api/channels/' + saved.id);
});

test('模型列表获取失败仍支持手填，地址变动会清掉旧的建议', async ({page}) => {
  await page.setViewportSize({width:360,height:760});
  const view = page.getByRole('main');
  await page.getByRole('button',{name:'渠道管理'}).click();
  await page.getByRole('button',{name:'新增渠道'}).click();
  const endpoint = 'http://127.0.0.1:' + mock.address().port;
  await view.getByLabel('接口地址').fill(endpoint + '/catalog');
  await view.getByRole('button',{name:'获取模型'}).click();
  await expect(view.getByRole('listbox').getByRole('option')).toHaveCount(3);
  await view.getByLabel('接口地址').fill(endpoint);
  await view.getByRole('button',{name:'获取模型'}).click();
  await expect(view.getByRole('alert')).toContainText('也可以手动输入');
  await view.getByRole('combobox',{name:'模型名称'}).fill('offline');
  await expect(view.getByRole('listbox')).toHaveCount(0);
  await expect(view.getByRole('button',{name:'测试模型'})).toBeEnabled();
  expect(await view.evaluate(el=>el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
});
test('选区改写只修改选中句子，整篇净稿与源版本可对照', async ({page})=>{
  const text = '# 教程\n\n原来的句子。原来的句子。\n\n![图](sample.png)\n\n原来的句子。';
  const left=page.getByRole('textbox',{name:'原文'});
  await left.fill(text);
  await left.evaluate(el=>{
    const start=el.value.indexOf('原来的句子');
    el.setSelectionRange(start,start+'原来的句子。'.length);
    el.dispatchEvent(new Event('select'));
  });
  await page.getByRole('button',{name:/仅改选区/}).click();
  await expect(page.getByText('已保存',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'净稿',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'改写结果'})).toHaveValue(text.replace('原来的句子','修改后的句子'));
  await expect(left).toHaveValue(text);
  await page.getByRole('button',{name:'扫描报告',exact:true}).click();
  await expect(page.getByText(/仅改选区 · 其余文字已逐字核对/)).toBeVisible();
});

test('区分上游未提供模型列表和工作台缺少渠道接口', async ({page})=>{
  await page.getByRole('button',{name:'渠道管理'}).click();
  await page.getByRole('button',{name:'新增渠道'}).click();
  const view=page.getByRole('main');
  await view.getByLabel('接口地址').fill('http://127.0.0.1:' + mock.address().port + '/missing/v1');
  await view.getByRole('button',{name:'获取模型'}).click();
  await expect(view.getByRole('alert')).toContainText('模型服务的 /models 返回 404');
  await page.route('**/api/channels/models',route=>route.fulfill({status:404,json:{error:'接口不存在'}}));
  await view.getByRole('button',{name:'获取模型'}).click();
  await expect(view.getByRole('alert')).toContainText('工作台没有找到本地渠道接口');
});
test('力度滑块、设置持久化、排版和版本报告一致',async({page},testInfo)=>{
  const click = name => page.getByRole('button',{name,exact:true}).click({timeout:4500});
  const slider = page.getByRole('slider',{name:'改写程度'});
  await expect(slider).toHaveValue('3');
  await expect(page.getByLabel('提示词模板')).toHaveCount(0);
  await slider.press('End');
  await expect(slider).toHaveAttribute('aria-valuetext','极致');
  const left=page.getByRole('textbox',{name:'原文'});
  await left.fill('还有同名开源 CodeBuddy 编码，使用 VS Code 编辑。');
  await left.press('Control+Enter');
  await click('净稿');
  await expect(page.getByRole('textbox',{name:'改写结果'})).toHaveValue('还有同名开源CodeBuddy编码，使用VS Code编辑。');
  await click('扫描报告');
  await expect(page.getByText('改写程度 极致 · 中英文紧排')).toBeVisible();
  await expect(page.locator('dialog .level-report')).toContainText('整段重述');
  await expect(page.locator('dialog .level-report')).toContainText('正文改动 0%');
  await expect(page.locator('dialog .level-report')).toContainText('按需改动');
  await expect(page.locator('dialog .comparison strong')).toHaveCount(2);
  await page.getByText('查看实际发送的提示词').click();
  await expect(page.locator('dialog pre')).toContainText('本次改写程度为极致');
  await click('关闭');
  await click('设置');
  await click('改写与报告');
  await page.getByLabel('去掉汉字和英文之间的空格').uncheck();
  await page.getByLabel('绿色占比估算').selectOption('original');
  await click('返回创作');
  await slider.press('Home');
  await page.reload();
  await expect(slider).toHaveValue('1');
  await click('设置');
  await click('改写与报告');
  await expect(page.getByLabel('绿色占比估算')).toHaveValue('original');
  await expect(page.getByLabel('去掉汉字和英文之间的空格')).not.toBeChecked();
  await click('返回创作');
  await click('改写设置');
  await page.getByRole('tab',{name:'改写参数'}).click();
  await expect(page.getByLabel('提示词模板')).toHaveCount(0);
  await page.getByText('查看五档区别').click();
  await expect(page.locator('.ladder')).toHaveCount(5);
  await click('小说');
  await expect(page.getByLabel('提示词模板')).toBeDisabled();
  await click('自动识别');
  await click('取消');
  await left.press('Control+Enter');
  await expect(page.getByText('V3',{exact:true})).toBeVisible();
  await click('净稿');
  await expect(page.getByRole('textbox',{name:'改写结果'})).toHaveValue('还有同名开源 CodeBuddy 编码，使用 VS Code 编辑。');
  for(const width of [1920,1366,980,768,390,320]) {
    await page.setViewportSize({width,height:820});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if ([1920,1366,390].includes(width)) await page.screenshot({path:testInfo.outputPath('toolbar-'+width+'.png'),clip:{x:0,y:0,width,height:width===390?310:192}});
  }
});

test('示例教程展示强度说明和修订，改写后保留提纲、代码和链接',async({page},testInfo)=>{
  const source=readFileSync(exampleMarkdown,'utf8').replace(/\r\n?/g,'\n');
  await page.setViewportSize({width:1520,height:910});
  await page.locator('input[type=file]').setInputFiles(exampleMarkdown);
  const summary=page.getByRole('button',{name:'改写强度说明'});
  const slider=page.getByRole('slider',{name:'改写强度'});
  await slider.press('Home');
  await expect(summary).toContainText('1 档 · 微调');
  await summary.click();
  await expect(page.locator('#strength-help')).toContainText('尽量沿用原句');
  await page.getByRole('button',{name:'5 档 标准'}).click();
  await expect(summary).toContainText('5 档 · 标准');
  await expect(page.locator('#strength-help')).toBeHidden();
  const left=page.getByRole('textbox',{name:'原文',exact:true});
  await left.press('Control+Enter');
  await expect(page.getByText('已保存',{exact:true})).toBeVisible();
  const revision=page.getByRole('region',{name:'修订内容'});
  await expect(revision.locator('ins').first()).toBeVisible();
  await page.getByRole('slider',{name:'原文缩略图'}).press('Home');
  await expect.poll(()=>revision.evaluate(el=>el.scrollTop)).toBe(0);
  await page.screenshot({path:testInfo.outputPath('workspace.png')});
  await page.getByRole('button',{name:'净稿',exact:true}).click();
  const result=await page.getByRole('textbox',{name:'改写结果'}).inputValue();
  expect(result).toContain('我习惯先把');
  const structure=text=>text.match(/^#.+$|\x60[^\x60]+\x60|\[.+?\]\(.+?\)/gm);
  expect(structure(result)).toEqual(structure(source));
});

// 使用测试渠道回显正文，在临时工作区核对完整成稿。
test('本地长教程按原格式导入、分批处理、落盘并显示实际请求', async ({page, request}) => {
  const file = process.env.XIAOYU_TUTORIAL_SAMPLE || sampleMarkdown;
  const source = readFileSync(file,'utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
  const left = page.getByRole('textbox',{name:'原文'});
  await page.locator('input[type=file]').setInputFiles(file);
  await expect(left).toHaveValue(source);
  await expect(page.getByRole('button',{name:'Markdown 教程'})).toHaveAttribute('aria-pressed','true');
  await page.getByRole('slider',{name:'改写程度'}).press('ArrowRight');
  await page.getByRole('button',{name:'设置',exact:true}).click();
  await page.getByRole('button',{name:'改写与报告',exact:true}).click();
  await page.getByLabel('去掉汉字和英文之间的空格').uncheck();
  await page.getByRole('button',{name:'返回创作'}).click();
  await left.press('Control+Enter');
  await page.getByRole('button',{name:'净稿',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'改写结果'})).toHaveValue(source,{timeout:12000});
  await expect(page.getByText('已保存',{exact:true})).toBeVisible();
  const id=await page.evaluate(()=>JSON.parse(localStorage.getItem('xiaoyu:workspace:1')).id);
  const doc=await (await request.get(origin+'/api/docs/'+id)).json();
  const {humanize, text} = doc.versions.at(-1);
  expect(text.replace(/\r\n/g,'\n')).toEqual(source);
  expect(humanize.retained).toEqual([]);
  expect(humanize.template.id).toBe('tutorial');
  expect(humanize.intensity).toBe(4);
  expect(humanize.prompt.instructions.length).toBeGreaterThan(1);
  expect(humanize.prompt.instructions.join('\n')).toContain('只读上下文');
  await page.getByRole('button',{name:'扫描报告',exact:true}).click();
  await page.getByText('查看实际发送的提示词').click();
  await expect(page.locator('dialog pre')).toContainText(humanize.prompt.system);
  console.log('长教程实测',source.length,'字符',humanize.editReview.units,'段',humanize.prompt.instructions.length,'批');
});

test('极致教程补改只覆盖指定段，列出未改段、跳转定位且可关闭补改',async({page})=>{
  const step='打开设置页面，选择输出目录，点击保存，下一次导出时文件就会放在这个目录里。';
  const next='打开下载页面，选择本地文件，点击上传，然后在列表里查看进度和最后的处理结果。';
  const source=['## 保存文件','',step,'','![位置](demo.png)','',next].join('\n');
  const left=page.getByRole('textbox',{name:'原文'});
  const right=page.getByRole('textbox',{name:'改写结果'});
  const click = name => page.getByRole('button',{name,exact:true}).click({timeout:4500});
  await page.locator('input[type=file]').setInputFiles({name:'下载说明.md',mimeType:'text/markdown',buffer:Buffer.from(source)});
  await page.getByRole('slider',{name:'改写程度'}).press('End');
  await left.press('Control+Enter');
  await expect(page.locator('.edit-notice')).toContainText('2 个重点段中 1 段仍接近原文');
  await click('查看改动');
  await expect(page.locator('dialog .level-report')).toContainText('补改 2 段，采用 1 段');
  await page.getByText('查看实际发送的提示词').click();
  await page.getByLabel('选择请求').selectOption('1');
  await expect(page.locator('dialog pre')).toContainText('这是补改');
  await page.locator('.level-report summary').click();
  await expect(page.locator('.level-report button')).toContainText('按序保留 100%');
  await page.locator('.level-report button').click();
  await expect(right).toHaveValue(source.replace(step,'在设置页面先选好输出目录，再点保存。下次导出时，到刚才选的目录里就能找到文件了。'));
  expect(await right.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd))).toBe(next);
  await click('改写设置');
  await page.getByRole('tab',{name:'改写参数'}).click();
  await page.getByLabel('极致档自动补改').uncheck();
  await click('保存设置');
  await page.reload();
  await click('改写设置');
  await page.getByRole('tab',{name:'改写参数'}).click();
  await expect(page.getByLabel('极致档自动补改')).not.toBeChecked();
  await click('取消');
  await left.press('Control+Enter');
  await expect(page.locator('.edit-notice')).toContainText('2 个重点段中 2 段仍接近原文');
  await click('查看改动');
  await expect(page.locator('dialog')).toContainText('共 1 次请求');
});

test('Bili2Text 原文和同名 PDF 能一起导入，重载后片段仍完整覆盖原文',async({page})=>{
  test.skip(!existsSync(localMarkdown)||!existsSync(samplePdf),'仅在本地提供 Bili2Text 原稿和同名 PDF 时执行');
  const source=readFileSync(sampleMarkdown,'utf8').replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  const left=page.getByRole('textbox',{name:'原文'});
  const picker=page.locator('input[type=file]');
  await picker.setInputFiles(sampleMarkdown);
  await expect(left).toHaveValue(source);
  await picker.setInputFiles(samplePdf);
  const report=page.locator('.report-bar');
  await expect(report).toContainText('10 个片段');
  await expect(report).toContainText('8.95%');
  await expect(report).toContainText('64.14%');
  await expect(report).toContainText('26.91%');
  await page.reload();
  await expect(page.getByLabel('仅改黄红')).toBeChecked();
  const map=page.getByRole('slider',{name:'原文缩略图'});
  const right=page.getByRole('region',{name:'修订内容'});
  const last=String(source.split('\n').length);
  const sourceLines=page.locator('.source .line-numbers span');
  const resultLines=page.locator('.target .line-numbers span');
  await expect(map).toBeVisible();
  await expect(left).toHaveValue(source);
  await expect(left).toHaveCSS('background-attachment','local');
  await expect(left).toHaveCSS('background-image',/url\(/);
  await expect(sourceLines.first()).toHaveText('1');
  await expect(resultLines.first()).toHaveText('1');
  await map.press('End');
  await expect(sourceLines.last()).toHaveText(last);
  await expect(resultLines.last()).toHaveText(last);
  await expect(map).toHaveAttribute('aria-valuenow','100');
  const rect=await map.boundingBox();
  await page.mouse.click(rect.x+rect.width/2,rect.y+rect.height*.4);
  await expect.poll(()=>left.evaluate(e=>e.scrollTop/e.scrollHeight)).toBeGreaterThan(.28);
  await expect.poll(()=>left.evaluate(e=>e.scrollTop/e.scrollHeight)).toBeLessThan(.45);
  const slider=await map.locator('.viewport').boundingBox();
  await page.mouse.move(slider.x+slider.width/2,slider.y+slider.height/2);
  await page.mouse.down();
  await page.mouse.move(rect.x+rect.width/2,rect.y-5,{steps:5});
  await page.mouse.up();
  await expect.poll(()=>left.evaluate(e=>e.scrollTop)).toBeLessThan(2);
  await expect.poll(()=>right.evaluate(e=>e.scrollTop)).toBeLessThan(2);
  const openSettings=page.getByRole('button',{name:'设置',exact:true});
  await openSettings.click();
  await page.getByRole('switch',{name:/原文缩略图/}).uncheck();
  await page.getByRole('switch',{name:'显示行号'}).uncheck();
  await page.getByRole('button',{name:'返回创作'}).click();
  await expect(map).toHaveCount(0);
  await expect(left).toHaveCSS('background-image',/url\(/);
  await expect(sourceLines).toHaveCount(0);
  await expect(resultLines).toHaveCount(0);
  await expect(left).toHaveValue(source);
  await page.getByRole('button',{name:'移除报告'}).click();
  await expect(report).toHaveCount(0);
  await expect(left).toHaveCSS('background-image','none');
  await expect(left).toHaveValue(source);
});

test('可选检测报告 PDF 逐段匹配、着色定位、按报告改写和恢复普通模式',async({page,request},testInfo)=>{
  const file=join(legacyRoot,'参考文章','新对比','AI生成原文.md');
  const pdf=file.replace(/\.md$/i,'.pdf');
  const manual=file.replace(/AI生成原文\.md$/,'基于AI生成原文修改版本.md');
  const other=manual.replace(/\.md$/,'.pdf');
  test.skip(![file,pdf,manual,other].every(f=>existsSync(f)), '未包含本地 PDF 测试样例');
  const source=readFileSync(file,'utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
  const pick=async f=>page.locator('input[type=file]').setInputFiles(f);
  const btn=name=>page.getByRole('button',{name,exact:true});
  const left=page.getByRole('textbox',{name:'原文'});
  const report=page.locator('.report-bar');
  const external=[];
  page.on('request',req=>{
    if(/^https?:/.test(req.url())&&!req.url().startsWith(origin+'/')) external.push(req.url().split('?')[0]);
  });
  await pick(file);
  await expect(left).toHaveValue(source);
  await pick(other);
  await expect(page.locator('.toast')).toContainText('与当前原文不一致');
  await expect(report).toHaveCount(0);
  await expect(left).toHaveValue(source);
  const picker=page.waitForEvent('filechooser');
  await btn('PDF 报告').click();
  await (await picker).setFiles(pdf);
  await expect(report).toContainText('46.09%');
  await expect(report).toContainText('41.95%');
  await expect(report).toContainText('11.96%');
  await btn('6 个片段').click();
  await expect(report.locator('.fragments button.human')).toHaveCount(2);
  await expect(report.locator('.fragments button.suspect')).toHaveCount(3);
  await expect(report.locator('.fragments button.ai')).toHaveCount(1);
  await expect(left).toHaveCSS('background-image',/url\(/);
  await page.reload();
  await expect(page.getByLabel('仅改黄红')).toBeChecked();
  await btn('6 个片段').click();
  await page.getByRole('button',{name:/0\.9976/}).click();
  await expect.poll(()=>left.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  await expect.poll(()=>page.locator('.minimap').evaluate(el=>Number(el.getAttribute('aria-valuenow')))).toBeGreaterThan(0);
  await page.screenshot({path:testInfo.outputPath('pdf-report.png')});
  for (const width of [1440,980,390,320]) {
    await page.setViewportSize({width,height:810});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if(width===390) await page.screenshot({path:testInfo.outputPath('pdf-mobile.png'),fullPage:true});
  }
  await page.setViewportSize({width:1440,height:850});
  await left.fill(source+'改动');
  await expect(report).toHaveCount(0);
  await expect(page.getByText(/旧报告已停用/)).toBeVisible();
  await left.fill(source);
  await expect(report).toBeVisible();
  await left.press('Control+Enter');
  await expect(btn('用作原文')).toBeEnabled({timeout:10000});
  await btn('净稿').click();
  await expect(page.getByRole('textbox',{name:'改写结果'})).toHaveValue(source.replace('这里有个注意点','有一处需要留意').replace(checkOriginal,checkEdited));
  await btn('扫描报告').click();
  await expect(page.locator('dialog .level-report')).toContainText('第 14 段未逐项写出「hf-mirror.com」「四步图形引导」');
  await btn('关闭').click();
  const sent=reportCalls.flatMap(ms=>ms[1].content.split('\n\n'));
  expect(sent).toHaveLength(19);
  expect(JSON.stringify(reportCalls)).not.toMatch(/前阵子做视频|同一Wi-Fi下手机扫码|听一下克隆后的效果|images2\.cpolar\.com|ai_gen_txt/);
  const doc=await (await request.get(origin+'/api/docs/'+await page.evaluate(()=>JSON.parse(localStorage.getItem('xiaoyu:workspace:1')).id))).json();
  const [v1,v2]=doc.versions;
  expect(v1.report.segments.map(s=>s.end)).toEqual([2191,2517,2780,3599,4236,5325]);
  expect(v2.report).toBeUndefined();
  expect(v2.humanize.reportScope.ranges).toEqual([{start:2191,end:2517},{start:2780,end:5325}]);
  const bad=await request.post(origin+'/api/docs/'+doc.id+'/humanize',{data:{versionId:v1.id,reportId:'old'}});
  expect(bad.status()).toBe(409);
  await btn('移除报告').click();
  await expect(report).toHaveCount(0);
  await expect(page.getByRole('button',{name:/重新改写/})).toBeEnabled();
  await pick(manual);
  await expect(left).toHaveValue(readFileSync(manual,'utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n'));
  await pick(other);
  await expect(report).toContainText('100.00%');
  await expect(btn('无需改写')).toBeDisabled();
  await page.getByLabel('仅改黄红').uncheck();
  await expect(page.getByRole('button',{name:/开始改写/})).toBeEnabled();
  expect(external).toEqual([]);
});

test('已保存的 CRLF 原文按报告和选区取交集，报告不能跨版本使用',async ({request})=>{
  const src='开头绿色。\r\n原来的句子，要改动的部分。\r\n尾段绿色。';
  const lf=src.replace(/\r\n/g,'\n');
  const d=await (await request.post(origin+'/api/docs',{data:{text:src,title:'换行符测试'}})).json();
  const versionId=d.versions[0].id;
  const docUrl=origin+'/api/docs/'+d.id;
  const bounds=[0,lf.indexOf('原来'),lf.indexOf('尾段'),lf.length];
  const segments=bounds.slice(1).map((end,i)=>{
    const start=bounds[i],chars=end-start;
    return {start,end,chars,percent:+(100*chars/lf.length).toFixed(2),score:i === 1 ? 0.6 : 0.2};
  });
  const reportUrl=docUrl+'/versions/'+versionId+'/report';
  const {report}=await (await request.put(reportUrl,{data:{segments}})).json();
  const data={versionId,reportId:report.id,genre:'article',channelId:'local',segmented:false};
  const green=await request.post(docUrl+'/humanize',{data:{...data,selection:{start:0,end:bounds[1]}}});
  expect(green.status()).toBe(400);
  const run=await request.post(docUrl+'/humanize',{data:{...data,selection:{start:0,end:lf.indexOf('，')}}});
  expect(await run.text()).toContain('event: done');
  const edited=(await (await request.get(docUrl)).json()).versions.at(-1);
  expect(edited.text).toBe(src.replace('原来的句子','修改后的句子'));
  expect(reportCalls.at(-1)[1].content).toBe('原来的句子');
  const stale=await request.post(docUrl+'/humanize',{data:{...data,versionId:edited.id}});
  expect(stale.status()).toBe(409);
});

test('待处理段落能定位、对照、采用、手动修订和确认原文，已测版本与分数不变',async({page,request},testInfo)=>{
  const click=name=>page.getByRole('button',{name,exact:true}).click({timeout:4000});
  const left=page.getByRole('textbox',{name:'原文'});
  const right=page.getByRole('textbox',{name:'改写结果'});
  const line='段落复核，用8G显存的显卡合成音频，3秒左右就能生成。';
  const original=['## 段落复核',line,'![红色](demo.png)','原来的句子。',line,line].join('\n\n');
  await click('Markdown 教程');
  await left.fill(original);
  await left.press('Control+Enter');
  const issues=page.locator('.pending-issues');
  await issues.locator('summary').click();
  await expect(issues.locator('.issue')).toHaveCount(3);
  await click('定位第 3 段');
  const selected=()=>right.evaluate(el=>[el.selectionStart,el.value.slice(el.selectionStart,el.selectionEnd)]);
  expect(await selected()).toEqual([original.replace('原来的句子','修改后的句子').indexOf(line,30),line]);
  const id=await page.evaluate(()=>JSON.parse(localStorage.getItem('xiaoyu:workspace:1')).id);
  const address=origin+'/api/docs/'+id;
  const read=async()=> (await request.get(address)).json();
  const v2=(await read()).versions[1];
  await request.post(address+'/versions/'+v2.id+'/score',{data:{shares:{human:50.1,suspect:49.9,ai:0}}});
  await click('处理第 1 段');
  await expect(page.locator('dialog .candidate')).toContainText('16G');
  await expect(page.locator('dialog .difference ins').first()).toBeVisible();
  await expect(page.locator('dialog .difference del').first()).toBeVisible();
  await page.screenshot({path:testInfo.outputPath('review.png')});
  await click('采用改写');
  await expect(issues.locator('.issue')).toHaveCount(2);
  const after=original.replace('原来的句子','修改后的句子').replace('8G','16G').replace('3秒','5秒');
  await expect(right).toHaveValue(after);
  const doc=await read();
  expect(doc.versions).toHaveLength(3);
  expect(doc.versions[1].score.shares.human).toBe(50.1);
  expect(doc.versions[1].text).toBe(v2.text);
  expect(doc.versions[2].parentId).toBe(doc.versions[0].id);
  expect(doc.versions[2].score).toBeNull();
  await click('处理第 3 段');
  await click('手动修改');
  const manual='段落复核，手动改回8G和3秒，保留准确的测试条件。';
  await page.getByRole('textbox',{name:'手动修改段落'}).fill(manual);
  await click('保存修改');
  await expect(issues.locator('.issue')).toHaveCount(1);
  await expect(right).toHaveValue(after.replace(line,manual));
  await click('定位第 4 段');
  expect(await selected()).toEqual([after.replace(line,manual).lastIndexOf(line),line]);
  await click('处理第 4 段');
  await click('保留原文');
  await expect(issues).toHaveCount(0);
  await page.reload();
  await click('净稿');
  await expect(right).toHaveValue(after.replace(line,manual));
  await expect(issues).toHaveCount(0);
  await click('扫描报告');
  await expect(page.locator('dialog .level-report')).toContainText('已处理 3 条段落提示');
  await click('关闭');
  const final=await read();
  expect(final.versions).toHaveLength(4);
  expect(final.versions.at(-1).humanize.retained).toEqual([]);
  expect(final.versions.at(-1).humanize.decisions.map(d=>d.action)).toEqual(['accept','edit','keep']);
});

test('历史待处理版本直接重写当前段，保留原版本及检测记录',async({page,request},testInfo)=>{
  const original='## 旧版记录\n\n绿色内容不要带出。\n\n测试旧段，显存8G，3秒合成。';
  const doc=await (await request.post(origin+'/api/docs',{data:{title:'旧版',text:original}})).json();
  const source=doc.versions[0];
  const excerpt=original.slice(original.indexOf('测试旧段'));
  const historic={...source,id:'hist0001',parentId:source.id,label:'v2',score:{shares:{human:50.1,ai:0,suspect:49.9}},
    humanize:{intensity:5,genre:'tutorial',mode:'markdown',mdMode:'keep',template:{id:'tutorial'},
      retained:[1],fallbackDetails:[{paragraph:1,reason:'技术数值或单位发生变化',excerpt}],
      reportScope:{ranges:[{start:original.indexOf('测试旧段'),end:original.length}]}}};
  doc.versions.push(historic);
  writeFileSync(join(home,'data','docs',doc.id+'.json'),JSON.stringify(doc));
  const click=name=>page.getByRole('button',{name,exact:true}).click({timeout:4000});
  await click('文档历史');
  await page.getByRole('button',{name:/旧版.*2 个版本/}).first().click({timeout:3500});
  await page.getByRole('button',{name:'打开版本'}).first().click();
  await expect(page.locator('.pending-issues summary')).toBeVisible();
  await click('处理第 1 段');
  await expect(page.locator('dialog')).toContainText('旧版本没有保存');
  await page.setViewportSize({width:390,height:790});
  await page.screenshot({path:testInfo.outputPath('historical.png')});
  await click('重写本段');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('V3',{exact:true})).toBeVisible();
  const after=await (await request.get(origin+'/api/docs/'+doc.id)).json();
  expect(after.versions).toHaveLength(3);
  expect(after.versions[1].text).toBe(original);
  expect(after.versions[1].score).toEqual(historic.score);
  expect(lastMessages.at(-1).content).toBe(excerpt);
  await expect(page.getByRole('textbox',{name:'改写结果'})).toHaveValue(original.replace('测试旧段','重新生成的候选'));
  await expect(page.locator('.pending-issues')).toHaveCount(0);
});

test('设置中开启提纲重写，生成只收事实，扫描报告记录阶段且旧模式仍可用',async({page,request},testInfo)=>{
  const left=page.getByRole('textbox',{name:'原文'});
  const click=name=>page.getByRole('button',{name,exact:true}).click({timeout:4000});
  const option=page.getByLabel('先提炼事实再改写');
  const source=['# 项目教程','',planSource,'','![截图](private.png)','','\x60\x60\x60sh','private code','\x60\x60\x60'].join('\n');
  await click('Markdown 教程');
  await left.fill(source);
  await click('改写设置');
  await page.getByRole('tab',{name:'改写参数'}).click();
  await expect(option).not.toBeChecked();
  await expect(option).toBeDisabled();
  await click('取消');
  await page.getByRole('slider',{name:'改写程度'}).press('End');
  await click('改写设置');
  await page.getByRole('tab',{name:'改写参数'}).click();
  await option.check();
  await expect(page.getByLabel('极致档自动补改')).toHaveCount(0);
  await page.screenshot({path:testInfo.outputPath('outline-settings.png')});
  await click('保存设置');
  await page.reload();
  await expect(page.getByText(/每批增加一次模型请求/)).toBeVisible();
  const prior=outlineCalls.length;
  await left.press('Control+Enter');
  await expect(page.getByText('V2',{exact:true})).toBeVisible();
  await click('净稿');
  await expect(page.getByRole('textbox',{name:'改写结果'})).toHaveValue(source.replace(planSource,planResult));
  const calls=outlineCalls.slice(prior);
  expect(calls).toHaveLength(2);
  expect(calls[0][1].content).toContain(planSource);
  expect(calls[1][1].content).not.toContain(planSource);
  expect(calls[1][1].content).toContain('保存项目配置');
  expect(JSON.stringify(calls)).not.toMatch(/private code|private.png/);
  const id=await page.evaluate(()=>JSON.parse(localStorage.getItem('xiaoyu:workspace:1')).id);
  const d=await (await request.get(origin+'/api/docs/'+id)).json();
  const h=d.versions.at(-1).humanize;
  expect(h.prompt.stages).toEqual(['plan','write']);
  expect(h.focus.calls).toBe(0);
  expect(h.outline.planned).toBe(1);
  await click('扫描报告');
  const dialog=page.locator('dialog');
  await dialog.locator('.outline-log summary').click();
  await expect(dialog.locator('.outline-log')).toContainText('保存项目配置');
  await page.getByText('查看实际发送的提示词').click();
  await expect(dialog.locator('pre')).toHaveText(calls[0][0].content);
  await page.getByLabel('选择请求').selectOption('1');
  await expect(dialog.locator('pre')).toHaveText(calls[1][0].content);
  await page.screenshot({path:testInfo.outputPath('outline-log.png')});
  await click('关闭');
  await click('改写设置');
  await page.getByRole('tab',{name:'改写参数'}).click();
  await option.uncheck();
  await expect(page.getByLabel('极致档自动补改')).toBeChecked();
  await click('保存设置');
  await page.getByRole('slider',{name:'改写程度'}).press('Home');
  await left.press('Control+Enter');
  await expect(page.getByText('V3',{exact:true})).toBeVisible();
  expect(outlineCalls.length).toBe(prior+2);
});

test('普通文章支持提纲重写，选区之外仍逐字保留',async({page})=>{
  const click=name=>page.getByRole('button',{name,exact:true}).click({timeout:4500});
  const left=page.getByRole('textbox',{name:'原文'});
  const prefix='前面这一句留着。',suffix='结尾也保留。';
  await click('普通文章');
  await left.fill(prefix+planSource+suffix);
  await page.getByRole('slider',{name:'改写程度'}).press('ArrowRight');
  await click('改写设置');
  await page.getByRole('tab',{name:'改写参数'}).click();
  await page.getByLabel('先提炼事实再改写').check();
  await click('保存设置');
  const prior=outlineCalls.length;
  await left.evaluate((el,[i,j])=>{el.focus();el.setSelectionRange(i,j);},[prefix.length,prefix.length+planSource.length]);
  await left.press('Control+Enter');
  await expect(page.getByText('V2',{exact:true})).toBeVisible();
  await click('净稿');
  await expect(page.getByRole('textbox',{name:'改写结果'})).toHaveValue(prefix+planResult+suffix);
  expect(outlineCalls.length).toBe(prior+2);
  expect(JSON.stringify(outlineCalls.slice(prior))).not.toMatch(/前面这一句留着|结尾也保留/);
});

test('补改等待时修订光标和净稿不回到起点，保存分批耗时，支持 DeepSeek 关闭思考',async({page,request},testInfo)=>{
  const click=name=>page.getByRole('button',{name,exact:true}).click({timeout:4000});
  const baseUrl='http://127.0.0.1:'+mock.address().port+'/catalog';
  await request.put(origin+'/api/channels/local',{data:{enabled:false}});
  const channel=await request.post(origin+'/api/channels',{data:{name:'并发测试',baseUrl,model:'deepseek-v4.1-flash',purpose:'rewrite',maxConcurrency:2,isDefault:true}});
  expect(channel.ok()).toBeTruthy();
  const added=(await (await request.get(origin+'/api/channels')).json()).find(x=>x.name==='并发测试');
  await page.reload();
  await expect(page.getByLabel('改写模型')).toHaveCount(0);
  await click('Markdown 教程');
  await page.getByRole('slider',{name:'改写程度'}).press('End');
  await click('改写设置');
  await page.getByRole('tab',{name:'改写参数'}).click();
  await expect(page.getByLabel('批次并发数').locator('option:checked')).toContainText('2 批');
  await page.getByLabel('请求关闭 DeepSeek 思考模式').check();
  await click('保存设置');
  const left=page.getByRole('textbox',{name:'原文'});
  const text=Array.from({length:22},(_,i)=>'长文跟随测试第'+(i+1)+'段，先打开软件设置，选择对应的项目目录，点击保存，再重新启动服务，最后回到首页查看服务状态。').join('\n\n');
  await left.fill(text);
  await left.press('Control+Enter');
  const region=page.getByRole('region',{name:'修订内容'});
  await expect(page.locator('.processing')).toContainText(/第 1\/3 批.*补改/);
  await expect.poll(()=>region.evaluate(el=>el.scrollTop),{timeout:800}).toBeGreaterThan(100);
  await page.waitForTimeout(140);
  expect(await region.evaluate(el=>el.scrollTop)).toBeGreaterThan(100);
  await click('净稿');
  const right=page.getByRole('textbox',{name:'改写结果'});
  await expect(right).toHaveValue(/长文跟随测试第9段/);
  await expect(page.locator('.processing')).toContainText(/第 3\/3 批.*补改/);
  await expect(right).toHaveValue(text);
  expect(await right.evaluate(el=>el.scrollTop)).toBeGreaterThan(100);
  await expect(page.getByText('已保存',{exact:true})).toBeVisible();
  expect(await right.evaluate(el=>el.scrollTop)).toBeGreaterThan(100);
  expect(lastCall.thinking).toEqual({type:'disabled'});
  await click('扫描报告');
  const timing=page.locator('dialog .timing');
  await timing.locator('summary').click();
  await expect(timing).toContainText('6 次请求');
  await expect(timing).toContainText('最多 2 批并行');
  await expect(timing).toContainText('320 token');
  await expect(timing).toContainText('有思考输出');
  await page.screenshot({path:testInfo.outputPath('timing.png')});
  const id=await page.evaluate(()=>JSON.parse(localStorage.getItem('xiaoyu:workspace:1')).id);
  const doc=await (await request.get(origin+'/api/docs/'+id)).json();
  const h=doc.versions.at(-1).humanize;
  expect(h.timing.requests[1].startMs).toBeLessThan(h.timing.requests[0].elapsedMs);
  expect(h.timing.requests.every(r=>r.elapsedMs>=r.firstTextMs && r.firstTextMs>=0)).toBeTruthy();
  expect(JSON.stringify(doc)).not.toContain('仅用于验证不落盘的模拟字段');
  await request.delete(origin+'/api/channels/'+added.id);
  await request.put(origin+'/api/channels/local',{data:{enabled:true}});
});

test('打印时重排表格和引用空行的报告可定位到对应正文，保持 Markdown 完整',async({page,request})=>{
  const dir=join(legacyRoot,'测试111');
  const md=join(dir,'8g改写后01-保真重组试稿.md'),pdf=join(dir,'111.pdf');
  test.skip(!existsSync(md)||!existsSync(pdf),'未包含本地打印报告和试稿');
  const input=page.locator('input[type=file]');
  await input.setInputFiles(md);
  const text=readFileSync(md,'utf8').replace(/\r\n/g,'\n');
  const left=page.getByRole('textbox',{name:'原文'});
  await expect(left).toHaveValue(text);
  await input.setInputFiles(pdf);
  const panel=page.locator('.report-bar');
  await expect(panel).toContainText('65.21%');
  await expect(panel).toContainText('33.15%');
  await expect(panel).toContainText('1.64%');
  await panel.locator('summary, .expand').first().click();
  await expect(panel.locator('.fragments button.human')).toHaveCount(6);
  await expect(panel.locator('.fragments button.ai')).toHaveCount(1);
  await expect(left).toHaveCSS('background-image',/url\(/);
  await panel.getByRole('button',{name:/0\.9922/}).click();
  await expect.poll(()=>left.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  const id=await page.evaluate(()=>JSON.parse(localStorage.getItem('xiaoyu:workspace:1')).id);
  const d=await (await request.get(origin+'/api/docs/'+id)).json();
  expect(d.versions[0].text).toBe(text);
  const segments=d.versions[0].report.segments;
  expect(segments).toHaveLength(14);
  const extract=s=>text.slice(s.start,s.end);
  expect(extract(segments.find(s=>s.score>=.99))).toContain('3.2 核心改动说明');
  expect(extract(segments.filter(s=>s.score<.5).at(-1))).toContain('这版已经够我用了');
  await page.reload();
  await expect(panel).toContainText('65.21%');
});

test('报告对比按各版 PDF 定位，换错文件清空旧统计，局部比较不改工作台和历史',async({page,request},testInfo)=>{
  const dir=join(legacyRoot,'测试111');
  const md1=join(dir,'8g-第二轮-仅调整111报告黄红段.md');
  const md2=join(dir,'8g-第三轮-仅调整222报告疑似段.md');
  const pdf1=join(dir,'222.pdf'),pdf2=join(dir,'333.pdf');
  test.skip(![md1,md2,pdf1,pdf2].every(f=>existsSync(f)),'未包含两轮原文及对应报告');
  const docs=async()=> (await request.get(origin+'/api/docs')).json();
  const initial=await docs();
  const writes=[];
  page.on('request',r=>{ if(r.method()!=='GET') writes.push(r.method()); });
  const draft=page.getByRole('textbox',{name:'原文'});
  await draft.fill('暂时还没保存的原稿');
  await page.getByRole('button',{name:'报告对比'}).click();
  const view=page.getByRole('main',{name:'报告对比'});
  await expect(view.getByLabel('基准稿版本')).toHaveValue('draft');
  await view.getByLabel('基准稿文件').setInputFiles([md1,pdf1]);
  const other=view.getByLabel('对照稿文件');
  await other.setInputFiles(md2);
  await other.setInputFiles(pdf2);
  for(const s of ['77.21%','75.75%','-1.46','绿转黄红 1031 字符','绿色片段保留 7 / 7 个'])
    await expect(view).toContainText(s);
  await view.locator('summary').first().click();
  await expect(view).toContainText('片段 2 → 3 · 394 字符');
  await view.locator('summary').last().click();
  await expect(view).toContainText('第 130 行');
  for(const width of [1366,390,320]) {
    await page.setViewportSize({width,height:860});
    expect(await view.locator('.page-body').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await page.locator('.nav').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    if (width!==320) await page.screenshot({path:testInfo.outputPath('comparison-'+width+'.png')});
  }
  await other.setInputFiles(pdf1);
  await expect(view.getByRole('alert')).toContainText('不一致');
  await expect(view).not.toContainText('-1.46');
  await page.keyboard.press('Escape');
  await expect(draft).toHaveValue('暂时还没保存的原稿');
  expect(await docs()).toEqual(initial);
  expect(writes).toEqual([]);
});

test('当前文档已存的报告可以直接选用，大幅调整的文章不硬配片段',async({page})=>{
  const dir=join(legacyRoot,'参考文章','新对比');
  const files=['AI生成原文','基于AI生成原文修改版本'].map(name=>['.md','.pdf'].map(ext=>join(dir,name+ext)));
  test.skip(!files.flat().every(f=>existsSync(f)),'未包含本地对照样本');
  const input=page.locator('input[type=file]');
  await input.setInputFiles(files[0][0]);
  await input.setInputFiles(files[0][1]);
  await expect(page.locator('.report-bar')).toContainText('46.09%');
  await page.getByRole('button',{name:'报告对比'}).click();
  const view=page.getByRole('main',{name:'报告对比'});
  await expect(view).toContainText('已存报告');
  await view.getByLabel('对照稿文件').setInputFiles(files[1]);
  await expect(view).toContainText('+53.91');
  await expect(view).toContainText('未找到能唯一匹配的完整片段');
  await view.getByLabel('对照稿版本').selectOption({index:1});
  await expect(view).toContainText('两稿人工占比相同');
  await expect(view).toContainText('6 / 6 个片段');
});

test('逐段模式切换十档，按段发送、保留原通用设置',async({page,request},testInfo)=>{
  const baseUrl='http://127.0.0.1:'+mock.address().port+'/catalog';
  const ch=await (await request.post(origin+'/api/channels',{data:{name:'离线测试',model:'demo-deployment',baseUrl,purpose:'rewrite',maxConcurrency:4,isDefault:true}})).json();
  try {
    await page.reload();
    await expect(page).toHaveTitle('小鱼写作台');
    await expect(page.getByText('小鱼写作台',{exact:true})).toBeVisible();
    const model=page.getByLabel('改写模型',{exact:true});
    await expect(model).toHaveCount(0);
    await expect(page.locator('.choice')).toContainText('2 台');
    const slider=page.getByRole('slider',{name:'改写强度'});
    await expect(slider).toHaveValue('5');
    await expect(slider).toHaveAttribute('max','10');
    const click=name=>page.getByRole('button',{name,exact:true}).click({timeout:4000});
    const summary=page.getByRole('button',{name:'改写强度说明'});
    await expect(summary).toContainText('改写强度');
    await expect(summary).toContainText('5 档 · 标准');
    await summary.click();
    await expect(page.locator('#strength-help')).toContainText('向右调');
    await page.keyboard.press('Escape');
    await expect(page.locator('#strength-help')).toBeHidden();
    await click('9 档 重述');
    await expect(summary).toContainText('9 档 · 重述');
    await summary.click();
    await expect(page.locator('#strength-help')).toContainText('可能再试一次');
    await slider.press('End');
    await expect(summary).toContainText('10 档 · 极致');
    await expect(page.locator('#strength-help')).toBeHidden();
    await slider.press('ArrowLeft');
    await click('改写设置');
    await page.getByRole('tab',{name:'改写参数'}).click();
    const promptSwitch=page.getByRole('switch',{name:'附加改写提示'});
    const fallbackSwitch=page.getByRole('switch',{name:'按幅度保留原文'});
    await expect(promptSwitch).toHaveAttribute('aria-checked','true');
    await expect(fallbackSwitch).toHaveAttribute('aria-checked','false');
    await promptSwitch.click();
    await expect(promptSwitch).toHaveAttribute('aria-checked','false');
    await expect(page.locator('.explain')).toContainText('首轮只发送片段正文');
    await promptSwitch.click();
    await fallbackSwitch.click();
    await expect(fallbackSwitch).toHaveAttribute('aria-checked','true');
    await expect(page.locator('.explain')).toContainText('开启后超过 65% 的改写会保留原文');
    await fallbackSwitch.click();
    await page.screenshot({path:testInfo.outputPath('xiaoyu-segmented-switches.png')});
    await page.getByRole('switch',{name:'逐段模式'}).click();
    await click('保存设置');
    await expect(page.getByRole('slider',{name:'改写程度'})).toHaveAttribute('max','5');
    await expect(summary).toContainText('3 档 · 标准');
    await click('改写设置');
    await page.getByRole('tab',{name:'改写参数'}).click();
    await page.getByRole('switch',{name:'逐段模式'}).click();
    await click('保存设置');
    await expect(slider).toHaveValue('9');
    await click('5 档 标准');
    const source='# 测试\n\n这是原来的句子，保留其他文字用于演示。\n\n![图](private.jpg)\n\n第二段需要原样保留端口 8080 以及链接[说明](private.md)。';
    const left=page.getByRole('textbox',{name:'原文'});
    await left.fill(source);
    await left.press('Control+Enter');
    await expect(page.getByRole('button',{name:'复制改写结果'})).toBeEnabled();
    expect(segmentCalls).toHaveLength(2);
    expect(segmentCalls.every(m=>m.length===2 && m[0].role==='system'
      && m[0].content==='将下面的文本改写成意思相同但表达不同的版本，看起来像人类写的而不是AI生成的。'
      && m[1].role==='user')).toBeTruthy();
    expect(segmentPayloads.slice(-2).every(r=>r.temperature===.75&&r.top_p===.95&&r.top_k===40
      &&r.min_p===.1&&r.typical_p===.85&&r.repeat_penalty===1.1&&r.repeat_last_n===128
      &&r.presence_penalty===.15&&r.frequency_penalty===.15&&r.max_tokens===350)).toBeTruthy();
    expect(JSON.stringify(segmentCalls)).not.toContain('private');
    await click('净稿');
    await expect(page.getByRole('textbox',{name:'改写结果'})).toHaveValue(source.replace('原来的句子','修改后的句子'));
    for(const width of [1920,1440,1366,1331,1280,1024,768,601,390,320]){
      await page.setViewportSize({width,height:820});
      expect(await page.locator('.controls').evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
      expect(await page.locator('.intensity').evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
      await expect(summary).toBeVisible();
      await expect(page.locator('.intensity .tick')).toHaveCount(10);
      if(width===390||width===1331)await page.screenshot({path:testInfo.outputPath('strength-'+width+'.png')});
      const heading=page.locator('.target .pane-heading');
      expect(await heading.evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
      expect(await heading.locator('h1').evaluate(e=>e.clientHeight/parseFloat(getComputedStyle(e).lineHeight))).toBeLessThan(1.1);
      await expect(heading.getByRole('button',{name:'自动跟随'})).toBeVisible();
      await expect(page.getByRole('button',{name:'复制改写结果'})).toBeVisible();
      if(width===1366) await page.screenshot({path:testInfo.outputPath('segmented.png')});
    }
    await click('扫描报告');
    await expect(page.getByRole('dialog')).toContainText('改写强度 5 / 10');
    await page.keyboard.press('Escape');
    await expect(model).toHaveCount(0);
  } finally { await request.delete(origin+'/api/channels/'+ch.id); }
});

test('通用渠道校对独立选择、原文对照、定位与采纳，创作稿不变',async({page,request})=>{
  const c=await (await request.post(origin+'/api/channels',{data:{name:'文字助手',model:'mock-editor',purpose:'general',
    baseUrl:'http://127.0.0.1:'+mock.address().port+'/catalog',maxConcurrency:1}})).json();
  try{
    await page.reload();
    const button=name=>page.getByRole('button',{name,exact:true});
    await expect(button('模型库')).toHaveCount(0);
    const models=await (await request.get(origin+'/v1/models')).json();
    expect(models.data.map(m=>m.id)).toContain('mock-editor');
    await expect(page.getByLabel('改写模型')).toHaveCount(0);
    const original='这段字幕需要校队。';
    await page.getByRole('textbox',{name:'原文'}).fill(original);
    await button('文章校对').click();
    const draft=page.getByRole('textbox',{name:'待校对稿',exact:true});
    await expect(draft).toHaveValue(original);
    await button('开始校对').click();
    await button('第 1 行').click();
    await expect(draft).toBeFocused();
    await button('采用建议').click();
    await expect(draft).toHaveValue('这段字幕需要校对。');
    await button('原文对照').click();
    await page.getByLabel('校对原文').fill(original);
    await draft.fill('这段配音需要校对。');
    await button('开始校对').click();
    await expect(page.getByText('术语含义改变')).toBeVisible();
    await button('查看原文').click();
    await expect(page.getByLabel('校对原文')).toBeFocused();
    await button('采用建议').click();
    await expect(draft).toHaveValue('这段字幕需要校对。');
    await button('返回创作').click();
    await expect(page.getByRole('textbox',{name:'原文'})).toHaveValue(original);
    await button('渠道管理').click();
    await page.getByRole('button',{name:/^通用渠道/}).click();
    await expect(page.getByText('文字助手',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:/^改写渠道/}).click();
    await expect(page.getByText('文字助手',{exact:true})).toHaveCount(0);
    expect((await request.post(origin+'/api/v1/rewrite',{data:{model:c.model,text:original}})).status()).toBe(404);
    expect((await request.post(origin+'/api/proofread',{data:{channelId:'local',text:original}})).status()).toBe(400);
  } finally {await request.delete(origin+'/api/channels/'+c.id);}
});

test('批量改写同时保留 Markdown 和 HTML 结构，导出 ZIP，保护当前草稿',async({page},testInfo)=>{
  const left=page.getByRole('textbox',{name:'原文'});
  await left.fill('我正在写的文章。');
  await page.getByRole('button',{name:'批量改写'}).click();
  const view=page.getByRole('main',{name:'批量改写'});
  const sources=['# 标题\n\n原来的句子，今天修改。\n\n![图](private.png)','<p title="原来的句子">原来的句子，今天修改。</p><code>原来的句子</code>'];
  await view.getByLabel('批量选择文件').setInputFiles(sources.map((s,i)=>({name:i?'网页.html':'教程.md',mimeType:'text/plain',buffer:Buffer.from(s)})));
  await view.getByRole('button',{name:/开始批量/}).click();
  await expect(view).toContainText('已完成 2 / 2');
  await page.screenshot({path:testInfo.outputPath('batch.png')});
  const downloading=page.waitForEvent('download');
  await view.getByRole('button',{name:'下载 ZIP'}).click();
  const {unzipSync,strFromU8}=await import('fflate');
  const files=unzipSync(readFileSync(await (await downloading).path()));
  expect(strFromU8(files['01-教程-改写.md'])).toBe(sources[0].replace('原来的句子','修改后的句子'));
  expect(strFromU8(files['02-网页-改写.html'])).toBe(sources[1].replace('>原来的句子，','>修改后的句子，'));
  await page.keyboard.press('Escape');
  await expect(left).toHaveValue('我正在写的文章。');
});

test('长文两栏跟随同一位置，手动回看、恢复跟随、切换视图与停止互不干扰',async({page},info)=>{
  await page.setViewportSize({width:1440,height:780});
  const click=name=>page.getByRole('button',{name,exact:true}).click({timeout:3500});
  const left=page.getByRole('textbox',{name:'原文'});
  const panel=page.locator('.revisions');
  const top=el=>el.evaluate(t=>Math.round(t.scrollTop));
  const lines=Array.from({length:54},(_,i)=>'长文跟随测试第'+(i+1)+'段，先打开软件设置，选择对应的项目目录，点击保存，再重新启动服务，最后回到首页查看服务状态。');
  const source=lines.join('\n\n');
  await click('Markdown 教程');
  await left.fill(source);
  await page.getByRole('slider',{name:'改写程度'}).press('End');
  await left.press('Control+Enter');
  await expect.poll(()=>top(left),{timeout:3000}).toBeGreaterThan(100);
  await expect.poll(()=>top(panel)).toBeGreaterThan(100);
  await page.screenshot({path:info.outputPath('double-follow.png')});
  await left.evaluate(el=>{el.dispatchEvent(new WheelEvent('wheel',{deltaY:-80}));el.scrollTop=7;});
  await expect(page.getByRole('button',{name:'跟随改写'})).toBeVisible();
  await expect.poll(()=>top(panel)).toBeLessThan(50);
  const paused=await top(panel);
  await expect(page.locator('.processing')).toContainText(/第 2\/6 批/);
  expect(await top(left)).toBe(7);
  expect(await top(panel)).toBe(paused);
  await click('跟随改写');
  await expect.poll(()=>top(left)).toBeGreaterThan(150);
  await click('净稿');
  const clean=page.getByRole('textbox',{name:'改写结果'});
  await expect.poll(()=>top(clean)).toBeGreaterThan(50);
  await click('修订');
  await expect.poll(()=>top(panel)).toBeGreaterThan(150);
  await click('停止生成');
  await expect(page.getByRole('alert')).toContainText('已停止');
  await expect(left).toHaveValue(source);
});

test('下拉模式、保护规则和正常段落编辑还原都能作用到实际改写',async({page,request})=>{
  const click=name=>page.getByRole('button',{name,exact:true}).click({timeout:4000});
  const left=page.getByRole('textbox',{name:'原文'});
  const right=page.getByRole('textbox',{name:'改写结果'});
  const text='## 标题\n\n第一段原来的句子，后面还有一些内容需要按原样保留。\n\n- 原来的句子，这行是列表项。\n\n第三段原来的句子，需要保持自己的位置。';
  await left.fill(text);
  await click('Markdown 教程');
  await page.locator('.run-options summary').click();
  await click('Markdown 教程设置…');
  const d=page.getByRole('dialog');
  await expect(d.getByRole('tab',{name:'格式保护'})).toHaveAttribute('aria-selected','true');
  await d.getByRole('checkbox',{name:'列表',exact:true}).check();
  await click('保存设置');
  await page.locator('button.run').click();
  await expect(page.getByText('V2',{exact:true})).toBeVisible();
  await click('净稿');
  const after=text.replace('第一段原来的句子','第一段修改后的句子').replace('第三段原来的句子','第三段修改后的句子');
  await expect(right).toHaveValue(after);
  const pick=async(pos,end=pos+2)=>right.evaluate((el,[a,b])=>{el.focus();el.setSelectionRange(a,b);el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));},[pos,end]);
  const bar=page.locator('.paragraph-tools');
  await expect(bar).toHaveCount(0);
  await pick(after.indexOf('标题'));
  await expect(bar).toHaveCount(0);
  await pick(after.indexOf('第一段'),after.indexOf('第三段')+2);
  await expect(bar).toHaveCount(0);
  await pick(after.indexOf('第三段'));
  await expect(bar).toHaveAttribute('aria-label','第 2 段操作');
  await page.keyboard.press('Escape');
  await expect(bar).toHaveCount(0);
  await pick(after.indexOf('第一段')+2);
  await click('还原原文');
  await expect(page.getByText('V3',{exact:true})).toBeVisible();
  const restored=after.replace('第一段修改后的句子','第一段原来的句子');
  await expect(right).toHaveValue(restored);
  await pick(restored.indexOf('第三段')+2);
  await click('编辑本段');
  await expect(d.getByLabel('手动修改段落')).toHaveValue('第三段修改后的句子，需要保持自己的位置。');
  await d.getByLabel('手动修改段落').fill('这是第三段的手工调整。');
  await click('保存修改');
  await expect(right).toHaveValue(restored.slice(0,restored.indexOf('第三段'))+'这是第三段的手工调整。');
  const id=await page.evaluate(()=>JSON.parse(localStorage.getItem('xiaoyu:workspace:1')).id);
  const versions=(await (await request.get(origin+'/api/docs/'+id)).json()).versions;
  expect(versions.map(v=>v.text).slice(0,3)).toEqual([text,after,restored]);
  expect(versions.at(-1).humanize.format).toBe('markdown');
  await click('清空结果');
  await expect(left).toHaveValue(text);
  await expect(page.getByRole('button',{name:'复制改写结果'})).toBeDisabled();
});

test('DOCX 批量回填正文，标题、表格、图片和样式保持原样',async({page})=>{
  const {zipSync,strToU8,unzipSync,strFromU8}=await import('fflate');
  const xml='<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>原来的句子</w:t></w:r></w:p><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>这里是原来的</w:t></w:r><w:r><w:t>句子，需要换种说法。</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>原来的句子</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>';
  const bytes=zipSync({'word/document.xml':strToU8(xml),'word/media/image.png':new Uint8Array([0,255,0])});
  await page.getByRole('button',{name:'批量改写'}).click();
  const view=page.getByRole('main',{name:'批量改写'});
  await view.getByLabel('批量选择文件').setInputFiles({name:'示例.docx',mimeType:'application/octet-stream',buffer:Buffer.from(bytes)});
  await view.getByRole('button',{name:/开始批量/}).click();
  await expect(view).toContainText('已回填 1 段');
  const download=page.waitForEvent('download');
  await view.getByRole('button',{name:'下载 ZIP'}).click();
  const files=unzipSync(readFileSync(await (await download).path()));
  const doc=unzipSync(files['01-示例-改写.docx']);
  const result=strFromU8(doc['word/document.xml']);
  expect(result.replace(/<[^>]+>/g,'')).toBe('原来的句子这里是修改后的句子，需要换种说法。原来的句子');
  expect(result).toContain('<w:b');
  expect([...doc['word/media/image.png']]).toEqual([0,255,0]);
});

test('桌面规则抽屉确认、取消、刷新和 HTML 保护互不覆盖',async({page},info)=>{
  const button=name=>page.getByRole('button',{name,exact:true});
  await page.setViewportSize({width:1550,height:840});
  await button('收起菜单').click();
  await expect(button('展开菜单')).toBeVisible();
  await button('展开菜单').click();
  const settings=button('改写设置');
  await button('Markdown 教程').click();
  const d=page.getByRole('dialog',{name:'改写设置'});
  const openRules=async()=>{
    await settings.click();
    await d.getByRole('tab',{name:'格式保护'}).click();
  };
  await openRules();
  await expect(d.locator('h2')).toHaveText('Markdown 教程设置');
  const checks=d.locator('[data-option]');
  await expect(checks).toHaveCount(19);
  await expect(d.locator('[data-option]:checked')).toHaveCount(17);
  await d.getByLabel('H2',{exact:true}).uncheck();
  await d.getByLabel('列表',{exact:true}).check();
  await button('保存设置').click();
  await page.reload();
  await openRules();
  await expect(d.getByLabel('H2',{exact:true})).not.toBeChecked();
  await expect(d.getByLabel('列表',{exact:true})).toBeChecked();
  await button('取消').click();
  await page.locator('.run-options summary').click();
  await button('HTML改写').click();
  await openRules();
  await expect(d.locator('h2')).toHaveText('HTML 文档设置');
  await expect(checks).toHaveCount(10);
  await expect(d.locator('[data-option]:checked')).toHaveCount(9);
  await d.getByLabel('标题',{exact:true}).check();
  await button('保存设置').click();
  await openRules();
  await button('恢复预设').click();
  await expect(d.getByLabel('标题',{exact:true})).not.toBeChecked();
  await button('保存设置').click();
  await button('Markdown 教程').click();
  await openRules();
  await expect(checks).toHaveCount(19);
  await expect(d.getByLabel('H2',{exact:true})).not.toBeChecked();
  await button('恢复预设').click();
  await expect(d.getByLabel('H2',{exact:true})).toBeChecked();
  await expect(d.getByLabel('列表',{exact:true})).not.toBeChecked();
  await button('取消').click();
  const input=page.getByRole('textbox',{name:'原文'});
  await input.fill('# 原来的句子\n\n## 原来的句子\n\n- 原来的句子，普通列表\n\n原来的句子，这里是正文。');
  await input.press('Control+Enter');
  await expect(page.getByText('V2',{exact:true})).toBeVisible();
  await button('净稿').click();
  await expect(page.getByRole('textbox',{name:'改写结果'})).toHaveValue('# 原来的句子\n\n## 修改后的句子\n\n- 原来的句子，普通列表\n\n修改后的句子，这里是正文。');
});

test('预览与已保存修订双向滚动，净稿、删除开关、独立滚动与恢复联动',async({page})=>{
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const left=page.getByRole('textbox',{name:'原文'}),right=page.locator('.revisions');
  const bottom=e=>e.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop);
  const top=e=>e.evaluate(el=>el.scrollTop);
  const lines=Array.from({length:86},(_,i)=>'第'+(i+1)+'段，原来的句子，打开控制面板选择要导出的目录，保存后回到首页查看详细结果。');
  await left.fill('## 标题\n\n'+lines.join('\n\n'));
  await left.evaluate(el=>el.scrollTop=el.scrollHeight);
  await expect.poll(()=>bottom(right)).toBeLessThan(2);
  await right.evaluate(el=>el.scrollTop=0);
  await expect.poll(()=>top(left)).toBeLessThan(2);
  await click('Markdown 教程');
  await left.press('Control+Enter');
  await expect(page.getByText('V2',{exact:true})).toBeVisible();
  await expect.poll(()=>bottom(right)).toBeLessThan(2);
  await right.evaluate(el=>el.scrollTop=el.scrollHeight*.52);
  await expect.poll(()=>top(left)).toBeGreaterThan(400);
  await page.waitForTimeout(130);
  const orig=await top(left);
  await page.locator('.deletion-toggle').click();
  await click('净稿');
  const clean=page.getByRole('textbox',{name:'改写结果'});
  await expect.poll(()=>top(clean)).toBeGreaterThan(400);
  expect(Math.abs(orig-await top(left))).toBeLessThan(6);
  await clean.evaluate(el=>el.scrollTop=0);
  await expect.poll(()=>top(left)).toBeLessThan(2);
  await click('双栏联动');
  await left.evaluate(el=>el.scrollTop=el.scrollHeight);
  await page.waitForTimeout(80);
  expect(await top(clean)).toBeLessThan(2);
  await click('独立滚动');
  await expect.poll(()=>bottom(clean)).toBeLessThan(2);
  await click('修订');
  await expect.poll(()=>bottom(right)).toBeLessThan(2);
});
test('旧页托管模型失效时保留原稿，不把文章发往默认渠道',async({page})=>{
  const source='在后台重启时仍要保留的原文。';
  const calls=[];
  await page.route('**/api/channels',route=>route.fulfill({json:[{name:'默认',model:'remote',id:'remote',isDefault:true}]}));
  await page.addInitScript(s=>localStorage.setItem('xiaoyu:workspace:1',JSON.stringify({draft:s,channelId:'runtime-old',managedName:'托管 · demo-backend'})),source);
  page.on('request',req=>{if(req.method()==='POST')calls.push(req.url());});
  await page.reload();
  await page.getByRole('button',{name:/开始改写/}).click();
  await expect(page.getByRole('alert')).toContainText('没有已启用的改写渠道');
  await expect(page.getByRole('textbox',{name:'原文'})).toHaveValue(source);
  expect(calls).toEqual([]);
});

test('右边缘箭头随顶部类型切换，取消跨页草稿，保存后独立恢复偏好',async({page})=>{
  const button=name=>page.getByRole('button',{name,exact:true});
  const open=button('改写设置');
  const d=page.getByRole('dialog',{name:'改写设置'});
  const general=d.getByRole('tab',{name:'改写参数'});
  const article=d.getByRole('tab',{name:'行文与措辞'});
  const tone=d.getByLabel('行文语气');
  const pace=d.getByLabel('叙事节奏');
  const heading=d.getByLabel('H2',{exact:true});
  await expect(page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'改写设置'})).toHaveCount(0);
  await expect(open).toHaveAttribute('aria-haspopup','dialog');
  await expect(open.locator('svg.lucide-chevron-left')).toBeVisible();
  await open.click();
  await expect(article).toHaveAttribute('aria-selected','true');
  await general.focus();
  await page.keyboard.press('ArrowRight');
  await expect(article).toBeFocused();
  await tone.selectOption('casual');
  await button('收起设置').click();
  await expect(open.locator('.draft-dot')).toBeVisible();
  await open.click();
  await expect(tone).toHaveValue('casual');
  await general.click();
  await d.getByLabel('批次并发数').selectOption('2');
  await button('小说').click();
  await expect(d.locator('h2')).toHaveText('小说设置');
  await expect(tone).toHaveCount(0);
  await pace.selectOption('brisk');
  await button('Markdown 教程').click();
  await heading.uncheck();
  await button('普通文章').click();
  await expect(tone).toHaveValue('casual');
  await page.keyboard.press('Escape');
  await expect(d).toHaveCount(0);
  await expect(open).toBeFocused();
  await open.click();
  await expect(tone).toHaveValue('original');
  await tone.selectOption('formal');
  await general.click();
  await expect(d.getByLabel('批次并发数')).toHaveValue('0');
  await button('小说').click();
  await expect(pace).toHaveValue('original');
  await pace.selectOption('calm');
  await button('Markdown 教程').click();
  await expect(heading).toBeChecked();
  await heading.uncheck();
  await button('自动识别').click();
  await expect(tone).toHaveValue('formal');
  await button('保存设置').click();
  await page.reload();
  await expect(button('自动识别')).toHaveAttribute('aria-pressed','true');
  await open.click();
  await expect(tone).toHaveValue('formal');
  await button('小说').click();
  await expect(pace).toHaveValue('calm');
  await button('恢复预设').click();
  await expect(pace).toHaveValue('original');
  await button('普通文章').click();
  await expect(tone).toHaveValue('formal');
  await button('Markdown 教程').click();
  await expect(heading).not.toBeChecked();
  await button('取消').click();
});

test('自动识别和手选使用相同的类型偏好、保护和模型输入，小说模板不串用',async({page})=>{
  const button=name=>page.getByRole('button',{name,exact:true});
  const d=page.getByRole('dialog',{name:'改写设置'});
  const left=page.getByRole('textbox',{name:'原文'});
  await button('改写设置').click();
  await d.getByLabel('行文语气').selectOption('casual');
  await button('小说').click();
  await d.getByLabel('对白语气').selectOption('restrained');
  await d.getByLabel('提示词模板').selectOption('repo02');
  await button('Markdown 教程').click();
  await d.getByLabel('H2',{exact:true}).uncheck();
  await d.getByLabel('列表',{exact:true}).check();
  await button('自动识别').click();
  await button('保存设置').click();
  const run=async(text,title)=>{
    await left.fill(text);
    await button('改写设置').click();
    await expect(d.locator('h2')).toHaveText(title+'设置');
    await button('取消').click();
    await left.press('Control+Enter');
    await expect(button('复制改写结果')).toBeEnabled();
    const {id}=await page.evaluate(()=>JSON.parse(localStorage.getItem('xiaoyu:workspace:1')));
    return JSON.parse(readFileSync(join(home,'data','docs',id+'.json'),'utf8')).versions.at(-1);
  };
  const novel=await run('“原来的句子怎么了？”小李问道。','小说');
  expect(novel.humanize.presetId).toBe('repo02');
  expect(lastMessages[0].content).toContain('让对白简短克制');
  expect(lastMessages[0].content).not.toContain('用日常说话');
  const normal=await run('原来的句子过长，这一段需要重新整理。','普通文章');
  expect(normal.humanize.template.id).toBe('article');
  expect(lastMessages[0].content).toContain('用日常说话');
  expect(lastMessages[0].content).not.toContain('让对白简短克制');
  const md='# 保留一级标题\n\n## 原来的句子\n\n- 原来的句子，保留这行\n\n正文原来的句子。';
  const auto=await run(md,'Markdown 教程');
  expect(auto.humanize.template.id).toBe('tutorial');
  expect(auto.text).toBe(md.replace('## 原来的句子','## 修改后的句子').replace('正文原来的句子','正文修改后的句子'));
  expect(lastMessages[0].content).not.toMatch(/用日常说话|让对白简短克制/);
  await button('Markdown 教程').click();
  expect((await run(md,'Markdown 教程')).text).toBe(auto.text);
  await button('自动识别').click();
  const html=await run('<p>原来的句子，保留标签。</p>','HTML 文档');
  expect(html.text).toBe('<p>修改后的句子，保留标签。</p>');
  expect(lastMessages[0].content).not.toMatch(/用日常说话|让对白简短克制/);
});

test('折叠导航与窄屏下右侧设置可切换类型、滚动、取消和保存',async({page})=>{
  const button=name=>page.getByRole('button',{name,exact:true});
  await page.setViewportSize({width:1440,height:820});
  await button('收起菜单').click();
  for(const width of [1440,1191,1024,768,510,390,320]){
    await page.setViewportSize({width,height:690});
    const entry=button('改写设置');
    await expect(entry).toBeVisible();
    if(width<=390)await expect(entry.getByText('规则',{exact:true})).toBeVisible();
    const rect=await entry.boundingBox();
    expect(rect.x+rect.width).toBeGreaterThan(width-40);
    if(width>1020)expect(Math.abs(rect.y+rect.height/2-345)).toBeLessThan(1);
    await entry.click();
    const dialog=page.getByRole('dialog',{name:'改写设置'});
    await expect(dialog).toBeVisible();
    const collapse=button('收起设置');
    await expect(collapse).toBeInViewport();
    await expect(collapse.locator('svg.lucide-chevron-right')).toBeVisible();
    if(width>1020){
      const pos=await collapse.boundingBox();
      expect(Math.abs(pos.y-rect.y)).toBeLessThan(1);
      await expect.poll(async()=>Math.abs((await dialog.boundingBox()).x-pos.x-pos.width)).toBeLessThan(1);
    }
    await collapse.click();
    await expect(dialog).toHaveCount(0);
    await entry.click();
    await button('小说').click();
    await expect(dialog.getByLabel('叙事节奏')).toBeVisible();
    await button('Markdown 教程').click();
    await expect(dialog.locator('[data-option]')).toHaveCount(19);
    await dialog.getByRole('checkbox',{name:'数学公式'}).scrollIntoViewIfNeeded();
    await expect(button('保存设置')).toBeInViewport();
    await expect(button('取消')).toBeInViewport();
    await expect.poll(()=>dialog.evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
    await button('取消').click();
    await expect(dialog).not.toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});

test('页面地址支持深链接、刷新、前进后退和子菜单定位',async({page,request})=>{
  const btn=name=>page.getByRole('button',{name,exact:true});
  const path=target=>expect(page).toHaveURL(origin+target);
  const active=name=>expect(btn(name)).toHaveAttribute('aria-current','page');
  for(const [name,target] of [['文章创作','/'],['文章校对','/proofread'],['批量改写','/batch'],['文档历史','/documents'],
    ['任务管理','/tasks'],['报告对比','/reports'],['渠道管理','/channels'],['API 文档','/api-docs'],['设置','/settings']]){
    await expect(btn(name)).toHaveAttribute('href',target);
  }
  await btn('文章校对').click();
  await path('/proofread');
  const draft=page.getByRole('textbox',{name:'待校对稿',exact:true});
  await draft.fill('保留校对稿');
  await btn('设置').click();
  await btn('局域网访问').click();
  await path('/settings/network');
  await expect(page.getByRole('switch',{name:'允许局域网访问'})).toBeEnabled();
  await btn('改写与报告').click();
  await path('/settings/result');
  await page.goBack();
  await path('/settings/network');
  await expect(btn('局域网访问')).toHaveAttribute('aria-pressed','true');
  await page.goBack();
  await path('/settings');
  await page.goBack();
  await active('文章校对');
  await expect(draft).toHaveValue('保留校对稿');
  await page.goForward();
  await active('设置');
  await page.goForward();
  await page.reload();
  await expect(btn('局域网访问')).toHaveAttribute('aria-pressed','true');
  await btn('渠道管理').click();
  await btn('通用渠道').click();
  await path('/channels/general');
  await btn('新增渠道').click();
  await path('/channels/general/new');
  await page.reload();
  await expect(page.getByLabel('渠道用途')).toHaveValue('general');
  await page.goBack();
  await expect(btn('通用渠道')).toHaveAttribute('aria-pressed','true');
  await page.goForward();
  await expect(page.getByLabel('渠道用途')).toHaveValue('general');
  await btn('返回').click();
  await path('/channels/general');
  await btn('改写渠道').click();
  await page.locator('.channel-list article').first().getByRole('button',{name:'编辑',exact:true}).click();
  await expect(page).toHaveURL(/\/channels\/rewrite\/edit\/[^/]+$/);
  await page.reload();
  await expect(page.getByRole('heading',{name:'编辑渠道'})).toBeVisible();
  await btn('API 文档').click();
  await page.locator('.endpoint-link').filter({hasText:'同步批量改写'}).click();
  await path('/api-docs/batch');
  await page.reload();
  await expect(page.locator('.doc-path')).toContainText('/api/v1/rewrite/batch');
  await btn('返回创作').click();
  await path('/');
  await page.goBack();
  await active('API 文档');
  const doc=await (await request.post(origin+'/api/docs',{data:{title:'历史页面定位用例',text:'回到版本列表。'}})).json();
  try{
    await btn('文档历史').click();
    await page.locator('.doc-link').filter({hasText:'历史页面定位用例'}).click();
    await path('/documents/'+doc.id);
    await page.reload();
    await expect(btn('打开版本')).toBeVisible();
    await page.goBack();
    await path('/documents');
    await expect(page.getByRole('searchbox')).toBeVisible();
    await page.goForward();
    await expect(btn('打开版本')).toBeVisible();
  }finally{await request.delete(origin+'/api/docs/'+doc.id);}
  await page.goto(origin+'/settings/security');
  await expect(btn('登录与安全')).toHaveAttribute('aria-pressed','true');
  await expect(page).toHaveTitle('登录与安全 · 小鱼写作台');
  await page.goto(origin+'/unknown-page');
  await path('/');
  await active('文章创作');
});

test('登录时局域网开关可选择网卡、取消关闭并保留账号密钥',async({page},testInfo)=>{
  const btn=name=>page.getByRole('button',{name,exact:true});
  const share=page.getByRole('switch',{name:'允许局域网访问'});
  const updates=[];
  let state={loginRequired:true,enabled:false,managed:false,port:5678,host:'127.0.0.1',selectable:true,apiMode:'account',
    interfaces:[{name:'以太网',address:'192.168.10.32'},{name:'无线',address:'10.0.0.30'}]};
  await page.route('**/api/access',r=>r.fulfill({json:{local:true,authenticated:true,loginRequired:true,enabled:state.enabled}}));
  await page.route('**/api/access/settings',r=>{
    if(r.request().method()==='PUT'){
      const body=r.request().postDataJSON();
      updates.push(body);
      state={...state,enabled:body.enabled,address:body.enabled?body.address:''};
    }
    return r.fulfill({json:state});
  });
  await page.goto(origin+'/settings/network');
  await expect(share).toHaveAttribute('aria-checked','false');
  await page.getByLabel('监听网卡').selectOption('10.0.0.30');
  await share.click();
  await expect(share).toHaveAttribute('aria-checked','true');
  await expect(page.getByLabel('局域网地址',{exact:true})).toHaveValue('http://10.0.0.30:5678/');
  await expect(page.getByLabel('OpenAI 兼容地址（Base URL）')).toHaveValue('http://10.0.0.30:5678/v1');
  await expect(btn('重置访问码')).toHaveCount(0);
  await expect(btn('重置 API Key')).toHaveCount(0);
  await page.reload();
  await expect(share).toHaveAttribute('aria-checked','true');
  for(const width of [1440,320]){
    await page.setViewportSize({width,height:860});
    expect(await page.locator('.page-body').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({path:testInfo.outputPath('login-lan-'+width+'.png')});
  }
  page.once('dialog',d=>d.dismiss());
  await share.click();
  await expect(share).toHaveAttribute('aria-checked','true');
  page.once('dialog',d=>d.accept());
  await share.click();
  await expect(share).toHaveAttribute('aria-checked','false');
  expect(updates.map(x=>x.enabled)).toEqual([true,false]);
  expect(updates.every(x=>!x.rotate&&!x.rotateApi)).toBe(true);
  state={...state,host:'0.0.0.0',selectable:false,interfaces:[]};
  await page.reload();
  await expect(share).toBeEnabled();
  await expect(page.getByLabel('监听网卡')).toHaveCount(0);
  await share.click();
  await expect(share).toHaveAttribute('aria-checked','true');
  await expect(page.getByText('HOST=0.0.0.0')).toBeVisible();
  await btn('管理账号和 API Key').click();
  await expect(page).toHaveURL(origin+'/settings/security');
});

test('批量改写完成一篇即可预览、复制和查看对应版本，后续文章继续执行',async({page},info)=>{
  const btn=name=>page.getByRole('button',{name,exact:true});
  const left=page.getByRole('textbox',{name:'原文',exact:true});
  const draft='我在创作页还没保存的草稿。';
  const source='原来的句子，第一篇已经改写完成。';
  const result=source.replace('原来的句子','修改后的句子');
  const file=(name,text)=>({name:name+'.txt',mimeType:'text/plain',buffer:Buffer.from(text)});
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.batchCopy=text;}}}));
  await left.fill(draft);
  await btn('批量改写').click();
  await page.getByLabel('批量选择文件').setInputFiles([
    file('第一篇',source),file('第二篇','批量查看第二篇，原来的句子还在生成。'),file('第三篇','第三篇文章的原来的句子，继续处理。'),
  ]);
  const rows=page.locator('.queue article');
  const first=rows.first();
  batchReadGate=Promise.withResolvers();
  try{
    await page.getByRole('button',{name:/开始批量/}).click();
    await expect(page.locator('.queue-head')).toContainText('已完成 1 / 3');
    await expect(page.locator('.queue-head')).toContainText('本篇执行 1 路');
    await expect(btn('查看')).toBeEnabled();
    await expect(rows.nth(1).getByRole('button',{name:'查看'})).toHaveCount(0);
    await expect(rows.last()).toContainText('等待改写');
    await btn('预览净稿').click();
    await expect(first.locator('pre')).toHaveText(result);
    await btn('复制净稿').click();
    expect(await page.evaluate(()=>window.batchCopy)).toBe(result);
    await expect(page).toHaveURL(origin+'/batch');
    for(const width of [1440,360]){
      await page.setViewportSize({width,height:900});
      expect(await page.locator('.page-body').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({path:info.outputPath('early-view-'+width+'.png')});
    }
    await page.setViewportSize({width:1280,height:800});
    page.once('dialog',d=>d.dismiss());
    await btn('查看').click();
    await expect(btn('查看')).toBeEnabled();
    await expect(page).toHaveURL(origin+'/batch');
    await btn('返回创作').click();
    await expect(left).toHaveValue(draft);
    await btn('批量改写').click();
    await expect(first.locator('pre')).toHaveText(result);
    page.once('dialog',d=>d.accept());
    await btn('查看').click();
    await expect(page).toHaveURL(origin+'/');
    await expect(left).toHaveValue(source);
    await btn('净稿').click();
    await expect(page.getByRole('textbox',{name:'改写结果'})).toHaveValue(result);
    await expect(page.locator('.batch-progress')).toHaveText('1/3');
  }finally{
    batchReadGate.resolve();
    batchReadGate=undefined;
  }
  await expect(page.locator('.batch-progress')).toHaveCount(0);
  await expect(page.getByRole('textbox',{name:'改写结果'})).toHaveValue(result);
  await page.goBack();
  await expect(page.locator('.queue-head')).toContainText('已完成 3 / 3');
  await expect(btn('查看')).toHaveCount(3);
  await first.getByRole('button',{name:'收起',exact:true}).click();
  await rows.last().getByRole('button',{name:'预览净稿'}).click();
  await expect(rows.last().locator('pre')).toContainText('第三篇文章的修改后的句子');
});

test('批量任务逐篇返回 ID，断流与刷新后恢复，关闭页面仍可查到后续结果',async({page,request,context})=>{
  const path=origin+'/api/batch/tasks',apiPath=origin+'/api/v1/rewrite/tasks';
  const file=(name,text)=>({name:name+'.txt',mimeType:'text/plain',buffer:Buffer.from(text)});
  const btn=name=>page.getByRole('button',{name,exact:true});
  await btn('批量改写').click();
  await page.getByLabel('批量选择文件').setInputFiles([
    file('已完成','原来的句子，第一篇文章刚刚提交。'),
    file('还在改写','批量查看第二篇，等待模拟服务继续。\n\n第二段已经完成，可以看到片段进度。'),
    file('还在等待','第三篇文章的原来的句子也将改写。'),
  ]);
  batchReadGate=Promise.withResolvers();
  let task;
  try{
    const accepted=page.waitForResponse(r=>r.url()===path&&r.request().method()==='POST');
    await page.route('**/api/batch/tasks/*/events',route=>route.abort(),{times:1});
    await page.getByRole('button',{name:/开始批量/}).click();
    const response=await accepted;
    expect(response.status()).toBe(202);
    task=await response.json();
    expect(new Set(task.items.map(i=>i.item_task_id)).size).toBe(3);
    expect(task.waiting).toBe(3);
    await expect(btn('复制批次 ID 1')).toHaveAttribute('title',task.task_id);
    await expect(page.getByRole('link',{name:'单篇查询'})).toHaveAttribute('href','/api-docs/tasks/item');
    await expect(page.getByRole('link',{name:'实时进度'})).toHaveAttribute('href','/api-docs/tasks/events');
    await expect(btn('复制文章任务 ID 还在等待.txt')).toHaveAttribute('title',task.items[2].item_task_id);
    await expect(page.locator('.queue-head')).toContainText('已完成 1 / 3');
    const getItem=async i=>(await request.get(apiPath+'/items/'+task.items[i].item_task_id)).json();
    expect((await getItem(0)).result.text).toContain('修改后的句子');
    expect((await getItem(1)).status).toBe('running');
    expect((await getItem(2)).status).toBe('waiting');
    const events=page.waitForResponse(r=>r.url()===path+'/'+task.task_id+'/events');
    await page.reload();
    expect((await events).headers()['content-type']).toContain('text/event-stream');
    await expect(page.locator('.queue-head')).toContainText('已完成 1 / 3');
    await expect(page.locator('.queue article').nth(1)).toContainText(/已处理 \d+ \/ \d+ 段/);
    await btn('预览净稿').click();
    await expect(page.locator('.preview-result')).toContainText('修改后的句子');
    await page.getByLabel('批量选择文件').setInputFiles(file('追加文章','这篇文章在前一批执行时提交。'));
    await page.getByRole('button',{name:/加入队列/}).click();
    await expect(btn('复制批次 ID 2')).toBeVisible();
    await expect(page.locator('.queue-head')).toContainText('已完成 2 / 4');
    await page.close();
  }finally{
    batchReadGate.resolve();
    batchReadGate=undefined;
  }
  await expect.poll(async()=> (await (await request.get(apiPath+'/'+task.task_id)).json()).completed).toBe(3);
  const next=await context.newPage();
  await next.goto(origin+'/batch');
  await expect(next.locator('.queue-head')).toContainText('已完成 4 / 4');
  await expect(next.locator('.queue article')).toHaveCount(4);
  await next.getByRole('button',{name:'清空列表'}).click();
  await next.reload();
  await expect(next.getByLabel('批量选择文件')).toBeAttached();
  await expect(next.locator('.queue')).toHaveCount(0);
});

test('任务管理汇总网页和 API，查看原文和结果，提前下载、取消、重试与批量清理',async({page,request},info)=>{
  const btn=name=>page.getByRole('button',{name,exact:true});
  const apiRoot=origin+'/api/v1/rewrite/tasks';
  const admin=origin+'/api/admin/tasks';
  const input='这是原来的句子，已完成后可以核对。';
  const output=input.replace('原来的句子','修改后的句子');
  const file={name:'管理演示-网页文章.txt',mimeType:'text/plain',buffer:Buffer.from(input)};
  await btn('批量改写').click();
  await page.getByLabel('批量选择文件').setInputFiles(file);
  await page.getByRole('button',{name:/开始批量/}).click();
  await expect(page.locator('.queue-head')).toContainText('已完成 1 / 1');
  const webId=await btn('复制批次 ID 1').getAttribute('title');
  const historyId=(await (await request.get(admin+'/'+webId)).json()).items[0].document_id;
  const bad=await (await request.post(apiRoot,{data:{items:[{title:'管理演示-含失败项',text:input},{text:''}]}})).json();
  batchReadGate=Promise.withResolvers();
  try{
    const live=await (await request.post(apiRoot,{data:{items:[
      {title:'管理演示-异步改写',text:input},{title:'还在执行',text:'批量查看第二篇，暂时等待后续响应。'},{title:'待开始',text:input},
    ]}})).json();
    await page.getByRole('link',{name:'查看全部任务'}).click();
    await expect(page).toHaveURL(origin+'/tasks');
    const rows=page.locator('.task-row'),search=page.getByLabel('搜索任务');
    const active=rows.filter({hasText:'管理演示-异步改写'});
    await search.fill('管理演示');
    await expect(rows).toHaveCount(3);
    await expect(active).toContainText('执行中');
    await expect(active).toContainText('1 / 3');
    await expect(active.getByRole('checkbox')).toBeDisabled();
    await expect(page.locator('.load-line')).toContainText('tok/s');
    await expect(page.locator('.load-line')).toContainText('并发占用');
    await btn('执行中').click();
    await expect(rows).toHaveCount(1);
    await btn('全部批次').click();
    await page.getByLabel('任务来源').selectOption('web');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('管理演示-网页文章');
    await page.getByLabel('任务来源').selectOption('');
    await expect(rows).toHaveCount(3);
    const layout=async name=>{
      for(const [width,height] of [[1440,900],[1100,760],[900,740],[390,844],[320,720]]){
        await page.setViewportSize({width,height});
        const overflow=await page.locator('.task-manager,.task-manager .page-body,.manager-content,.task-grid,.article-row,.compare').evaluateAll(nodes=>nodes.map(el=>el.scrollWidth-el.clientWidth));
        expect(Math.max(...overflow),name+' '+width).toBeLessThanOrEqual(1);
        if([1440,390].includes(width))await page.screenshot({path:info.outputPath(name+'-'+width+'.png')});
      }
      await page.setViewportSize({width:1330,height:820});
    };
    await layout('manager');
    await active.getByRole('link',{name:'详情'}).click();
    await expect(page).toHaveURL(origin+'/tasks/'+live.task_id);
    await page.reload();
    await btn('查看对照').click();
    await expect(page.locator('.compare pre').first()).toHaveText(input);
    await expect(page.locator('.compare pre').last()).toHaveText(output);
    await expect(page.locator('.article-row').nth(1)).toContainText('执行中');
    await expect(page.locator('.article-row').nth(1)).toContainText('tok/s');
    await layout('manager-detail');
    const download=page.waitForEvent('download');
    await btn('下载已完成净稿').click();
    const {unzipSync,strFromU8}=await import('fflate');
    const files=unzipSync(readFileSync(await (await download).path()));
    expect(Object.keys(files)).toHaveLength(1);
    expect(strFromU8(Object.values(files)[0])).toBe(output);
    page.once('dialog',dialog=>dialog.accept());
    await btn('取消任务').click();
    await expect(page.locator('.detail-heading')).toContainText('已取消');
    expect((await (await request.get(apiRoot+'/'+live.task_id)).json()).cancelled).toBe(2);
    await btn('返回列表').click();
    await search.fill('管理演示');
    await expect(rows).toHaveCount(3);
    await btn('重试失败项').click();
    await expect.poll(async()=> (await (await request.get(apiRoot+'/'+bad.task_id)).json()).items.map(item=>item.attempts)).toEqual([1,2]);
    await btn('刷新').click();
    await page.getByLabel('全选本页已结束批次').check();
    await expect(page.locator('.task-row.chosen')).toHaveCount(3);
    page.once('dialog',dialog=>dialog.dismiss());
    await btn('批量清理').click();
    await expect(rows).toHaveCount(3);
    page.once('dialog',dialog=>dialog.accept());
    await btn('批量清理').click();
    await expect(rows).toHaveCount(0);
    expect((await request.get(apiRoot+'/'+bad.task_id)).status()).toBe(404);
    expect((await request.get(admin+'/'+webId)).status()).toBe(404);
    expect((await request.get(origin+'/api/docs/'+historyId)).status()).toBe(200);
    await btn('批量改写').click();
    await expect(page.locator('.queue')).toHaveCount(0);
  }finally{
    batchReadGate.resolve();
    batchReadGate=undefined;
  }
});

test('批量运行时能离开页面，进度继续更新且可回到批量页停止',async({page,request},info)=>{
  const btn=name=>page.getByRole('button',{name,exact:true});
  const left=page.getByRole('textbox',{name:'原文',exact:true});
  const source='后台任务不应覆盖创作页里的原稿。';
  await left.fill(source);
  await btn('批量改写').click();
  const pick=page.getByLabel('批量选择文件');
  const file=(name,text)=>({name:name+'.txt',mimeType:'text/plain',buffer:Buffer.from(text)});
  await pick.setInputFiles([file('后台演示甲','实时速度验证，保持列表状态。'),file('后台演示乙','实时速度验证，继续下一篇文章。')]);
  const start=page.getByRole('button',{name:/开始批量/});
  await start.click();
  await expect(btn('返回创作')).toBeEnabled();
  await btn('返回创作').click();
  await expect(left).toHaveValue(source);
  await expect(page.locator('.batch-progress')).toHaveText('0/2');
  await btn('渠道管理').click();
  await expect(page.getByRole('main',{name:'渠道管理'})).toBeVisible();
  await btn('文档历史').click();
  await page.getByLabel('搜索文档').fill('后台演示');
  await expect(page.getByText(/批量改写中/).first()).toBeVisible();
  await expect(page.locator('.doc-row input:disabled')).toHaveCount(1);
  await page.screenshot({path:info.outputPath('background.png')});
  await expect(page.locator('.doc-row')).toHaveCount(2);
  await expect(page.locator('.doc-row input:disabled')).toHaveCount(0);
  await expect(page.locator('.doc-row').filter({hasText:'2 个版本'})).toHaveCount(2);
  await expect(page.locator('.batch-progress')).toHaveCount(0);
  await btn('批量改写').click();
  await expect(page.locator('.queue-head')).toContainText('已完成 2 / 2');
  await expect(btn('下载 ZIP')).toBeEnabled();
  await pick.setInputFiles(file('后台演示停止','这里等待取消，不能写入新版本。'));
  await start.click();
  await expect(page.locator('.queue article').last()).toContainText(/生成中|已处理/);
  const working=(await (await request.get(origin+'/api/docs')).json()).find(d=>d.title==='后台演示停止');
  await expect(page.locator('.queue-head .output-speed')).toContainText(/[\d.]+ tok\/s/);
  expect((await request.delete(origin+'/api/docs/'+working.id)).status()).toBe(409);
  await btn('文章创作').click();
  await expect(left).toHaveValue(source);
  await page.goBack();
  await btn('停止批量').click();
  await expect(page.locator('.queue article').last()).toContainText('已停止');
  await expect(btn('下载 ZIP')).toBeEnabled();
  await expect(page.locator('.batch-progress')).toHaveCount(0);
  const docs=await (await request.get(origin+'/api/docs')).json();
  expect(docs.filter(d=>d.title==='后台演示停止')[0].versionCount).toBe(1);
  await expect.poll(async()=>(await request.delete(origin+'/api/docs/'+working.id)).status()).toBe(200);
});

test('历史多选仅处理当前搜索结果，打包最新版、取消和确认删除',async({page,request},info)=>{
  const btn=name=>page.getByRole('button',{name,exact:true});
  const docs=[];
  for(const title of ['样本文档甲一','样本文档甲二','样本文档乙']){
    const doc=await (await request.post(origin+'/api/docs',{data:{title,text:'原稿'+title}})).json();
    docs.push(doc);
  }
  try{
    await request.post(origin+'/api/docs/'+docs[0].id+'/versions',{data:{text:'确认仅导出最新版',parentId:docs[0].versions[0].id}});
    await btn('文档历史').click();
    const search=page.getByLabel('搜索文档');
    await search.fill('样本文档');
    const all=page.getByRole('checkbox',{name:'全选搜索结果'});
    await page.getByRole('checkbox',{name:'选择文档 样本文档乙'}).check();
    await expect(all).toHaveJSProperty('indeterminate',true);
    await all.check();
    await expect(page.getByText('已选 3 篇')).toBeVisible();
    await search.fill('样本文档甲');
    await expect(page.getByText('已选 2 篇')).toBeVisible();
    await expect(page.locator('.doc-row.selected')).toHaveCount(2);
    await page.screenshot({path:info.outputPath('docs-selected.png')});
    await btn('取消选择').click();
    await expect(btn('批量删除')).toBeDisabled();
    await all.check();
    await page.setViewportSize({width:360,height:760});
    expect(await page.locator('.page-body').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({path:info.outputPath('docs-mobile.png')});
    const downloading=page.waitForEvent('download');
    await btn('下载最新版本').click();
    const {unzipSync,strFromU8}=await import('fflate');
    const files=unzipSync(readFileSync(await (await downloading).path()));
    expect(Object.values(files).map(bytes=>strFromU8(bytes)).sort()).toEqual(['确认仅导出最新版','原稿样本文档甲二'].sort());
    let message;
    page.once('dialog',d=>{message=d.message();return d.dismiss();});
    await btn('批量删除').click();
    expect(message).toContain('共 2 篇文档');
    expect(message).not.toContain('样本文档乙');
    await expect(page.locator('.doc-row.selected')).toHaveCount(2);
    page.once('dialog',d=>d.accept());
    await btn('批量删除').click();
    await expect(page.getByText('没有找到相关文档')).toBeVisible();
    await search.fill('样本文档');
    await expect(page.locator('.doc-row')).toHaveCount(1);
    await expect(page.getByRole('checkbox',{name:'选择文档 样本文档乙'})).not.toBeChecked();
    expect((await request.get(origin+'/api/docs/'+docs[2].id)).status()).toBe(200);
  }finally{for(const d of docs)await request.delete(origin+'/api/docs/'+d.id);}
});

test('主导航直接切换页面，保留工作区和批量列表，不重复标题和编辑器操作',async({page})=>{
  const button=name=>page.getByRole('button',{name,exact:true});
  const left=page.getByRole('textbox',{name:'原文',exact:true});
  const draft=Array.from({length:80},(_,n)=>'这是需要保留的第'+n+'段。').join('\n\n');
  await left.fill(draft);
  await left.evaluate(el=>el.scrollTop=560);
  const main=page.getByRole('main');
  for(const name of ['批量改写','文档历史','报告对比','文章校对','渠道管理','设置']){
    await button(name).click();
    await expect(main).toHaveAccessibleName(name);
    await expect(button(name)).toHaveAttribute('aria-current','page');
    await expect(main.getByRole('heading',{name,exact:true})).toHaveCount(1);
    await expect(page.locator('dialog,.drawer-shade')).toHaveCount(0);
    await expect(button('双栏联动')).toHaveCount(0);
    await expect(button('新建文档')).toHaveCount(0);
    await expect(left).toHaveCount(0);
    if(name==='文章校对'){
      const copy=main.getByRole('textbox',{name:'校对原文',exact:true});
      await expect(copy).toHaveValue(draft);
      await expect(copy).toHaveJSProperty('readOnly',true);
      await expect(main.getByRole('slider',{name:'待校对稿缩略图'})).toBeVisible();
    }
    if(name==='批量改写')await main.getByLabel('批量选择文件').setInputFiles({name:'保留队列.md',mimeType:'text/plain',buffer:Buffer.from('一篇文章')});
    for(const width of [1440,390,320]){
      await page.setViewportSize({width,height:780});
      expect(await main.evaluate(el=>Math.abs(el.getBoundingClientRect().right-innerWidth))).toBeLessThan(1);
      expect(await main.locator('.page-body').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await page.setViewportSize({width:1280,height:720});
  }
  await button('文章校对').click();
  await page.getByRole('textbox',{name:'待校对稿',exact:true}).fill('校对页的编辑内容也应该保留');
  await button('批量改写').click();
  await expect(main).toContainText('保留队列.md');
  await button('文章校对').click();
  await expect(page.getByRole('textbox',{name:'待校对稿',exact:true})).toHaveValue('校对页的编辑内容也应该保留');
  await button('文章创作').click();
  await expect(left).toHaveValue(draft);
  await expect.poll(()=>left.evaluate(e=>e.scrollTop)).toBeGreaterThan(350);
  await expect(button('文章创作')).toHaveAttribute('aria-current','page');
});

test('跨句选区在修订与净稿里都能整组重写与还原，保留其余段落和坐标',async({page,request},info)=>{
  const btn=name=>page.getByRole('button',{name,exact:true});
  const left=page.getByRole('textbox',{name:'原文',exact:true});
  const source=['跨句演示第一句原来的句子需要调整。','跨句演示第二句原来的句子也要调整。'];
  const extra='末尾原来的句子，请不要修改其他部分。';
  const paragraph=source.join('');
  const text='## 标题\n\n'+paragraph+'\n\n'+extra;
  selectionCalls.length=0;
  await btn('Markdown 教程').click();
  await left.fill(text);
  await left.press('Control+Enter');
  await expect(page.getByText('V2',{exact:true})).toBeVisible();
  const region=page.getByRole('region',{name:'修订内容'});
  const after=text.replaceAll('原来的句子','修改后的句子');
  const drag=()=>region.evaluate(el=>{
    const nodes=[...el.querySelectorAll('ins')].slice(0,2);
    const first=nodes[0].firstChild,last=nodes[1].firstChild;
    el.focus();
    getSelection().setBaseAndExtent(last,last.length,first,0);
    el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
  });
  const rewrite=btn('重写 2 个片段');
  await drag();
  await expect(rewrite).toBeVisible();
  await page.screenshot({path:info.outputPath('group-toolbar.png')});
  await page.locator('.deletion-toggle').click();
  await drag();
  await rewrite.click();
  await expect(page.getByText('V3',{exact:true})).toBeVisible();
  expect(selectionCalls).toEqual([...source,...source]);
  await btn('净稿').click();
  const right=page.getByRole('textbox',{name:'改写结果',exact:true});
  const revised=after.replace(paragraph.replaceAll('原来的句子','修改后的句子'),paragraph.replaceAll('原来的句子','换一种写法'));
  await expect(right).toHaveValue(revised);
  await right.evaluate(el=>{
    el.focus();
    el.setSelectionRange(el.value.indexOf('跨句演示')-1,el.value.indexOf('末尾'),'backward');
    el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
  });
  await expect(rewrite).toBeVisible();
  await btn('还原原文').click();
  await expect(page.getByText('V4',{exact:true})).toBeVisible();
  await expect(right).toHaveValue(text.replace(extra,extra.replace('原来的','修改后的')));
  const id=await page.evaluate(()=>JSON.parse(localStorage.getItem('xiaoyu:workspace:1')).id);
  const doc=await (await request.get(origin+'/api/docs/'+id)).json();
  expect(doc.versions).toHaveLength(4);
  expect(doc.versions[1].text).toBe(after);
  expect(doc.versions[2].text).toBe(revised);
  for(const v of doc.versions.slice(1)){
    const span=v.humanize.unitRanges[2];
    expect(v.text.slice(...span.output)).toBe(extra.replace('原来的','修改后的'));
  }
});

test('修订区拖选原位流式重写，保留其余各段、原版本和删除显示偏好',async({page,request})=>{
  const button=name=>page.getByRole('button',{name,exact:true});
  const left=page.getByRole('textbox',{name:'原文'});
  const region=page.getByRole('region',{name:'修订内容'});
  const bar=page.locator('.paragraph-tools');
  const rows=Array.from({length:38},(_,i)=>'第'+(i+1)+'段原来的句子，请核对内容再保存。');
  await button('Markdown 教程').click();
  await left.fill('# 图文指南\n\n'+rows.join('\n\n'));
  await left.press('Control+Enter');
  await expect(page.getByText('V2',{exact:true})).toBeVisible();
  await left.evaluate(el=>el.scrollTop=0);
  await expect.poll(()=>region.evaluate(el=>el.scrollTop)).toBeLessThan(2);
  const drag=async()=>{
    const r=await region.locator('ins').nth(1).boundingBox();
    await page.mouse.move(r.x+1,r.y+r.height/2);
    await page.mouse.down();
    await page.mouse.move(r.x+r.width-1,r.y+r.height/2,{steps:6});
    await page.mouse.up();
    await expect(bar).toHaveAttribute('aria-label','第 2 段操作');
    const pos=await bar.boundingBox();
    expect(Math.abs(pos.y-r.y)).toBeLessThan(75);
    expect(pos.x).toBeGreaterThanOrEqual((await region.boundingBox()).x);
  };
  await expect(bar).toHaveCount(0);
  await drag();
  await region.evaluate(el=>el.scrollTop=el.scrollHeight);
  await expect(bar).toHaveCount(0);
  await region.evaluate(el=>el.scrollTop=0);
  await page.locator('.deletion-toggle').click();
  await drag();
  await button('重写本段').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(button('停止重写')).toBeVisible();
  const visibleText=()=>region.evaluate(el=>el.innerText);
  await expect.poll(visibleText).toContain('第2段已重新写好');
  expect(await visibleText()).toContain('第38段修改后的句子');
  await expect(page.locator('.paragraph-cursor .scan-row')).toBeVisible();
  expect(lastMessages.at(-1).content).toBe(rows[1]);
  await expect(page.getByText('V2',{exact:true})).toBeVisible();
  await expect(page.getByText('V3',{exact:true})).toBeVisible();
  const id=await page.evaluate(()=>JSON.parse(localStorage.getItem('xiaoyu:workspace:1')).id);
  const doc=await (await request.get(origin+'/api/docs/'+id)).json();
  expect(doc.versions).toHaveLength(3);
  const before=doc.versions[1],after=doc.versions[2];
  expect(after.text).toBe(before.text.replace('第2段修改后的句子','第2段已重新写好'));
  expect(after.humanize.revisedFrom).toBe(before.id);
  const span=after.humanize.unitRanges[2];
  expect(after.text.slice(...span.output)).toBe(rows[2].replace('原来的','修改后的'));
  await expect(page.locator('.deletion-toggle')).toHaveAttribute('aria-pressed','false');
  await expect(button('修订')).toHaveAttribute('aria-pressed','true');
  await expect(bar).toHaveCount(0);
});

test('设置页沿用旧偏好，刷新后应用到预览与改写，并保留原稿和当前版本',async({page})=>{
  const btn=name=>page.getByRole('button',{name,exact:true});
  const toggle=name=>page.getByRole('switch',{name});
  const source='原来的句子，下一句保留。';
  // 旧版缓存应在应用初始化前写入，避开上一个页面卸载时的草稿保存。
  await page.addInitScript(text=>{
    if(sessionStorage.getItem('seededPreferences'))return;
    sessionStorage.setItem('seededPreferences','1');
    localStorage.removeItem('xiaoyu:preferences:1');
    localStorage.setItem('xiaoyu:lineNumbers','off');
    localStorage.setItem('xiaoyu:minimap','off');
    localStorage.setItem('xiaoyu:font','18');
    localStorage.setItem('xiaoyu:linked','off');
    localStorage.setItem('xiaoyu:workspace:1',JSON.stringify({segmentEnabled:false,draft:text,compact:false,estimateMode:'original'}));
  },source);
  await page.reload();
  await btn('设置').click();
  await expect(toggle('显示行号')).not.toBeChecked();
  await expect(toggle(/原文缩略图/)).not.toBeChecked();
  await expect(toggle('双栏联动')).not.toBeChecked();
  await expect(page.getByText('18 px')).toBeVisible();
  await btn('增大字号').click();
  await btn('改写与报告').click();
  await expect(toggle('去掉汉字和英文之间的空格')).not.toBeChecked();
  await expect(page.getByLabel('绿色占比估算')).toHaveValue('original');
  await toggle('显示删除内容').uncheck();
  await page.getByLabel('默认结果视图').selectOption({label:'净稿'});
  await page.reload();
  await expect(btn('改写与报告')).toHaveAttribute('aria-pressed','true');
  await btn('返回创作').click();
  const left=page.getByRole('textbox',{name:'原文'});
  await expect(left).toHaveValue(source);
  await expect(left).toHaveCSS('font-size','19px');
  await expect(page.getByRole('region',{name:'修订内容'})).toHaveText(source);
  await left.press('Control+Enter');
  await expect(page.getByText('V2',{exact:true})).toBeVisible();
  await expect(page.getByRole('textbox',{name:'改写结果'})).toHaveValue('修改后的句子，下一句保留。');
  await btn('修订').click();
  await expect(page.locator('.revisions del').first()).toBeHidden();
  await page.locator('.deletion-toggle').click();
  await expect(page.locator('.revisions del').first()).toBeVisible();
  await btn('设置').click();
  await btn('改写与报告').click();
  await expect(toggle('显示删除内容')).toBeChecked();
  await btn('恢复默认').click();
  await btn('返回创作').click();
  await expect(left).toHaveValue(source);
  await expect(left).toHaveCSS('font-size','16px');
  await expect(page.getByText('V2',{exact:true})).toBeVisible();
  await expect(page.locator('.line-numbers')).toHaveCount(2);
});

test('净稿原位重写可停止，校验失败和相同结果都不写入历史',async({page,request})=>{
  const btn=name=>page.getByRole('button',{name,exact:true});
  const left=page.getByRole('textbox',{name:'原文'});
  const right=page.getByRole('textbox',{name:'改写结果'});
  const text='单段流式验证，原来的句子要保留。\n\n单段数值验证，显存8G。\n\n末段原来的句子，保持原样。';
  await btn('Markdown 教程').click();
  await left.fill(text);
  await left.press('Control+Enter');
  await expect(page.getByText('V2',{exact:true})).toBeVisible();
  await btn('净稿').click();
  const prior=text.replaceAll('原来的句子','修改后的句子');
  await expect(right).toHaveValue(prior);
  const rewrite=async word=>{
    await right.evaluate((el,word)=>{
      const i=el.value.indexOf(word);
      el.focus();el.setSelectionRange(i,i+2);
      el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
    },word);
    await btn('重写本段').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  await rewrite('单段流式');
  await expect(right).toHaveValue(/^本段正在逐字生成/);
  await expect(right).toHaveValue(/末段修改后的句子，保持原样。$/);
  const follow=page.locator('.follow-action');
  await expect(follow).toHaveAccessibleName('暂停跟随');
  await follow.click();
  await expect(follow).toHaveAccessibleName('跟随改写');
  await expect(follow).toHaveAttribute('aria-pressed','false');
  await follow.click();
  await expect(follow).toHaveAccessibleName('暂停跟随');
  await expect(follow).toHaveAttribute('aria-pressed','true');
  await btn('停止重写').click();
  await expect(right).toHaveValue(prior);
  await expect(btn('净稿')).toHaveAttribute('aria-pressed','true');
  await rewrite('单段数值');
  await expect(page.getByRole('alert')).toContainText('技术数值或单位发生变化');
  await expect(right).toHaveValue(prior);
  await rewrite('末段');
  await expect(page.locator('.toast')).toContainText('内容相同');
  await expect(right).toHaveValue(prior);
  const id=await page.evaluate(()=>JSON.parse(localStorage.getItem('xiaoyu:workspace:1')).id);
  const doc=await (await request.get(origin+'/api/docs/'+id)).json();
  expect(doc.versions).toHaveLength(2);
  expect(doc.versions.at(-1).text).toBe(prior);
});

test('OpenAI Chat Completions 与单篇、批量改写 API 可用，文档页能试调用',async({page,request})=>{
  const models=await (await request.get(origin+'/v1/models')).json();
  expect(models.object).toBe('list');
  expect(models.data.map(x=>x.id)).toContain('rewrite');
  expect(JSON.stringify(models)).not.toContain('mock-segmented-alias');
  const chat=await (await request.post(origin+'/v1/chat/completions',{data:{
    model:'rewrite',messages:[{role:'user',content:'这是原来的句子。'}],stream:false,
  }})).json();
  expect(chat.object).toBe('chat.completion');
  expect(chat.model).toBe('rewrite');
  expect(chat.choices[0].message.content).toContain('这是修改后的句子');
  const streamed=await request.post(origin+'/v1/chat/completions',{data:{
    model:'rewrite',messages:[{role:'user',content:'这是原来的句子。'}],stream:true,
  }});
  const chunks=await streamed.text();
  expect(streamed.status()).toBe(200);
  expect(chunks).toContain('chat.completion.chunk');
  expect(chunks).not.toContain('mock-segmented-alias');
  expect(chunks).toContain('data: [DONE]');
  const before=(await (await request.get(origin+'/api/docs')).json()).length;
  const one=await (await request.post(origin+'/api/v1/rewrite',{data:{
    id:'external-1',model:'rewrite',title:'API 单篇',text:'## 保留标题\n\n这是原来的句子。',genre:'tutorial',format:'markdown',settings:{segmented:false,intensity:5,rules:{h2:true}},
  }})).json();
  expect(one.object).toBe('rewrite.result');
  expect(one.text).toContain('## 保留标题');
  expect(one.text).toContain('这是修改后的句子');
  expect(one.genre).toBe('tutorial');
  expect(one.format).toBe('markdown');
  expect((await (await request.get(origin+'/api/docs')).json()).length).toBe(before);
  const saved=await (await request.post(origin+'/api/v1/rewrite',{data:{
    model:'rewrite',title:'API 历史测试',text:'这是原来的句子。',genre:'article',format:'text',saveToHistory:true,
  }})).json();
  expect(saved.document_id).toBeTruthy();
  const record=await (await request.get(origin+'/api/docs/'+saved.document_id)).json();
  expect(record.versions.at(-1).humanize.model).toBe('rewrite');
  expect(JSON.stringify(record)).not.toContain('mock-segmented-alias');
  expect(JSON.stringify(record)).not.toContain('测试渠道');
  expect((await (await request.get(origin+'/api/docs')).json()).length).toBe(before+1);
  await request.delete(origin+'/api/docs/'+saved.document_id);
  const batch=await (await request.post(origin+'/api/v1/rewrite/batch',{data:{
    model:'rewrite',genre:'article',format:'text',settings:{segmented:false,intensity:5},
    items:[{id:'article-1',text:'这是原来的句子。'},{id:'tutorial-1',genre:'tutorial',format:'markdown',settings:{rules:{h2:true}},text:'## 批量标题\n\n教程原来的句子。'},{id:'bad',text:''}],
  }})).json();
  expect(batch.object).toBe('rewrite.batch');
  expect(batch.results.map(x=>x.id)).toEqual(['article-1','tutorial-1','bad']);
  expect(batch.results[0].ok).toBeTruthy();
  expect(batch.results[1].ok).toBeTruthy();
  expect(batch.results[1].result.text).toContain('## 批量标题');
  expect(batch.results[2].ok).toBeFalsy();
  await page.getByRole('button',{name:'API 文档'}).click();
  const apiPage=page.getByRole('main',{name:'API 文档'});
  await expect(apiPage).toContainText('OpenAI 兼容接口');
  await expect(apiPage).toContainText('/api/v1/rewrite/batch');
  await apiPage.locator('.endpoint-link').filter({hasText:'聊天补全'}).click();
  await expect(apiPage.locator('[title="messages[].role"]')).toBeVisible();
  await expect(page.getByRole('link',{name:'OpenAPI JSON'})).toHaveAttribute('href','/openapi.json');
});

test('API 文档首页列出所有操作，目录、文档和调试标签支持搜索与独立导航',async({page,request},info)=>{
  const all=page.locator('.endpoint-link');
  const btn=name=>page.getByRole('button',{name,exact:true});
  const search=page.getByLabel('搜索接口');
  const spec=await (await request.get(origin+'/openapi.json')).json();
  const endpoints=Object.entries(spec.paths).flatMap(([path,entry])=>Object.keys(entry).map(m=>m.toUpperCase()+' '+path));
  const sent=[];
  page.on('request',req=>{if(req.url().startsWith(origin+'/api/v1/rewrite/'))sent.push(req.url());});
  await page.setViewportSize({width:1366,height:768});
  await btn('API 文档').click();
  await expect(all).toHaveCount(endpoints.length);
  const actual=await page.locator('.operation-row').evaluateAll(rows=>rows.map(el=>el.querySelector('b').textContent+' '+el.querySelector('code').textContent));
  expect(actual.sort()).toEqual(endpoints.sort());
  expect(new Set(await all.evaluateAll(rows=>rows.map(el=>el.href))).size).toBe(endpoints.length);
  await expect(page.locator('.api-detail')).toHaveCount(0);
  await expect(page.getByRole('combobox',{name:'任务操作'})).toHaveCount(0);
  const event=all.filter({hasText:'订阅实时进度'}),item=all.filter({hasText:'查询单篇任务'});
  await expect(event).toBeInViewport({ratio:1});
  await expect(item).toBeInViewport({ratio:1});
  await expect(all.last()).toBeInViewport({ratio:1});
  for(const [width,height] of [[1440,900],[1366,768],[1100,720],[980,768],[768,820],[390,844],[320,760]]){
    await page.setViewportSize({width,height});
    const overflow=await page.locator('.api-page,.page-body,.api-heading,.api-main,.api-home,.catalog,.operation-row').evaluateAll(nodes=>nodes.map(el=>el.scrollWidth-el.clientWidth));
    expect(Math.max(...overflow),'接口总览 '+width).toBeLessThanOrEqual(1);
    if([1440,1366,390].includes(width))await page.screenshot({path:info.outputPath('overview-'+width+'.png')});
  }
  await page.setViewportSize({width:1366,height:768});
  const group=page.locator('.group-toggle').filter({hasText:'异步改写'});
  await search.fill('批量');
  await expect(all).toHaveCount(2);
  await expect(all.first()).toHaveAttribute('title',/100 篇/);
  await expect(all.last()).toHaveAttribute('title',/50 篇/);
  await search.press('Escape');
  await group.click();
  await expect(event).toHaveCount(0);
  await search.fill('get SSE');
  await expect(all).toHaveCount(1);
  await event.click();
  await expect(page).toHaveURL(origin+'/api-docs/tasks/events');
  await expect(page.locator('.doc-path')).toContainText('/events');
  await expect(page.locator('.response-example pre')).toContainText('event: progress');
  await page.reload();
  await expect(event).toHaveAttribute('aria-current','page');
  await expect(page.locator('.doc-path')).toBeInViewport();
  await item.click();
  await expect(page).toHaveURL(origin+'/api-docs/tasks/item');
  await expect(page.locator('.tabs .tab')).toHaveCount(2);
  await btn('调试').click();
  await page.getByLabel('文章任务 ID',{exact:true}).fill('draft-42');
  await page.goBack();
  await expect(event).toHaveAttribute('aria-current','page');
  await expect(page.locator('.doc-path')).toContainText('/events');
  await page.goForward();
  await expect(item).toHaveAttribute('aria-current','page');
  await expect(page.getByLabel('文章任务 ID',{exact:true})).toHaveValue('draft-42');
  await btn('关闭查询单篇任务').click();
  await expect(page).toHaveURL(origin+'/api-docs/tasks/events');
  await expect(page.locator('.tabs .tab')).toHaveCount(1);
  await search.fill('/cancel');
  await search.press('Enter');
  await expect(page).toHaveURL(origin+'/api-docs/tasks/cancel');
  await btn('清空搜索').click();
  await all.filter({hasText:'提交异步任务'}).click();
  await expect(page.locator('.manual')).toContainText('100 篇');
  await expect(page.locator('.manual')).toContainText('item_task_id');
  const taskSpec=spec.paths['/api/v1/rewrite/tasks'].post;
  const examples=await page.locator('.manual pre').allTextContents();
  expect(JSON.parse(examples[0])).toEqual(taskSpec.requestBody.content['application/json'].example);
  expect(JSON.parse(examples[1])).toEqual(taskSpec.responses[202].content['application/json'].example);
  await page.screenshot({path:info.outputPath('docs-desktop.png')});
  await btn('展开或收起 items[].settings').first().click();
  await expect(page.locator('[title="items[].settings.segmentStrength"]')).toBeVisible();
  await search.fill('字段不存在');
  await btn('查看全部接口').click();
  await expect(all).toHaveCount(endpoints.length);
  await btn('收起接口目录').click();
  await expect(all).toHaveCount(0);
  await btn('展开接口目录').click();
  await expect(all).toHaveCount(endpoints.length);
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin+'/api-docs/tasks/item');
  await expect(page.locator('.doc-path')).toBeInViewport();
  await page.screenshot({path:info.outputPath('mobile-item.png')});
  await btn('去调试').click();
  await expect(page.getByLabel('文章任务 ID',{exact:true})).toBeInViewport();
  await btn('展开接口目录').click();
  await event.click();
  await expect(page.locator('.doc-path')).toContainText('/events');
  await expect(all).toHaveCount(0);
  expect(sent).toEqual([]);
});

test('API 文档批量调试区分示例与实测，100 篇先提示，支持逐篇核对和取消',async({page},info)=>{
  const btn=name=>page.getByRole('button',{name,exact:true});
  const editor=page.getByLabel('请求 JSON',{exact:true});
  const response=page.locator('.response-block');
  const requests=[];
  page.on('request',req=>{if(req.url()===origin+'/api/v1/rewrite/batch')requests.push(req);});
  await page.goto(origin+'/api-docs/batch');
  await expect(page.locator('.manual')).toContainText('整批结束后一次返回');
  await page.locator('.batch-guide summary').click();
  await expect(page.locator('.batch-guide')).toContainText('至少分两批');
  await expect(page.locator('.batch-guide')).toContainText('saveToHistory: true');
  await page.locator('.batch-guide summary').click();
  await btn('调试').click();
  await expect(response).toContainText('示例数据');
  await expect(response).toContainText('成功 1 · 失败 1');
  await expect(btn('实际响应')).toBeDisabled();
  await btn('展开请求').click();
  await expect(response).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(response).toBeVisible();
  await expect(page).toHaveURL(origin+'/api-docs/batch');
  await editor.fill('{');
  await btn('格式化').click();
  await expect(page.getByRole('alert')).toContainText('JSON 格式有误');
  await editor.fill(JSON.stringify({items:Array.from({length:100},(_,i)=>({id:'item-'+i,text:'稿件'}))}));
  await btn('发送').click();
  await expect(page.getByRole('alert')).toContainText('当前 100 篇，至少拆成 2 批');
  expect(requests).toHaveLength(0);
  await btn('恢复请求示例').click();
  const keep=page.getByRole('switch',{name:'保存到历史'});
  await keep.click();
  expect(JSON.parse(await editor.inputValue()).saveToHistory).toBe(true);
  await keep.click();
  await btn('文档').click();
  await page.getByLabel('查找响应参数').fill('results[].result.text');
  await expect(page.locator('.param-wrap').last().locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('.statuses')).toContainText('413');
  await expect(page.locator('.param-wrap tbody tr').first()).toContainText('items');
  await btn('调试').click();
  const items=[{id:'one',text:'这个例子包含原来的句子，测试调试功能。'},{id:'empty',text:''}];
  await editor.fill(JSON.stringify({items}));
  await btn('格式化').click();
  const formatted=await editor.inputValue();
  await btn('发送').click();
  await expect(response).toContainText('HTTP 200');
  await expect(btn('实际响应')).toHaveAttribute('aria-pressed','true');
  await expect(response).toContainText('成功 1 · 失败 1');
  await expect(response.locator('.batch-item').first()).toContainText('修改后的句子');
  await expect(response.locator('.batch-item').last()).toContainText('text 必须是非空字符串');
  await btn('只看失败').click();
  await expect(response.locator('.batch-item')).toHaveCount(1);
  await expect(response.locator('.batch-item')).toContainText('empty');
  await btn('查看全部').click();
  await expect(btn('复制 one 的结果')).toBeVisible();
  await btn('原始 JSON').click();
  const raw=JSON.parse(await response.locator('pre').textContent());
  expect(raw.results.map(r=>r.id)).toEqual(['one','empty']);
  await btn('逐篇查看').click();
  await btn('响应示例').click();
  await expect(response).toContainText('article-1');
  await btn('实际响应').click();
  await expect(response).toContainText('empty');
  for(const [width,height] of [[1920,910],[1366,768],[1100,720],[950,800],[760,810],[390,844],[320,760]]){
    await page.setViewportSize({width,height});
    const overflow=await page.locator('.api-page,.api-page .page-body,.api-detail,.panel').evaluateAll(nodes=>nodes.map(el=>el.scrollWidth-el.clientWidth));
    expect(Math.max(...overflow)).toBeLessThanOrEqual(1);
    if(width>=1280)await expect(btn('发送')).toBeInViewport({ratio:1});
    if(width===1920||width===390)await page.screenshot({path:info.outputPath('api-batch-'+width+'.png')});
  }
  await page.setViewportSize({width:1366,height:768});
  await page.locator('.endpoint-link').filter({hasText:'模型列表'}).click();
  await expect(editor).toHaveCount(0);
  await btn('调试').click();
  await btn('发送').click();
  await expect(response.locator('pre')).toContainText('"object": "list"');
  await page.locator('.endpoint-link').filter({hasText:'批量改写'}).click();
  await expect(editor).toHaveValue(formatted);
  await expect(response).toContainText('修改后的句子');
  await btn('响应头').click();
  await expect(response.locator('.headers')).toContainText('application/json');
  await btn('实际响应').click();
  await editor.fill(JSON.stringify({items:[{id:'cancel',text:'这一篇文章等待取消操作。'}]}));
  await btn('发送').click();
  await expect(response).toContainText('正在按顺序处理本批文章');
  await btn('取消请求').click();
  await expect(response).toContainText('已取消');
  await expect(btn('发送')).toBeEnabled();
});

test('API 文档支持网页任务的单篇查询与实时订阅，停止等待不会停止任务',async({page,request})=>{
  const btn=name=>page.getByRole('button',{name,exact:true});
  const path=origin+'/api/batch/tasks';
  batchReadGate=Promise.withResolvers();
  const res=await request.post(path,{data:{items:[
    {text:'原来的句子，第一篇已处理完成。'},{text:'批量查看第二篇，仍在处理的句子。'},
  ]}});
  const task=await res.json();
  try{
    await page.goto(origin+'/api-docs/tasks');
    await page.locator('.endpoint-link').filter({hasText:'查询单篇任务'}).click();
    await btn('调试').click();
    await page.getByLabel('文章任务 ID',{exact:true}).fill(task.items[0].item_task_id);
    await expect(btn('复制接口地址')).toHaveAttribute('title','复制 '+origin+'/api/v1/rewrite/tasks/items/'+task.items[0].item_task_id);
    await btn('发送').click();
    await expect(page.locator('.response-block pre')).toContainText('修改后的句子');
    await btn('代码示例').click();
    await expect(page.locator('.code-sample pre')).toContainText('/items/'+task.items[0].item_task_id);
    await page.locator('.endpoint-link').filter({hasText:'订阅实时进度'}).click();
    await btn('调试').click();
    await expect(page.getByLabel('任务 ID',{exact:true})).toHaveValue(task.task_id);
    await btn('发送').click();
    await expect(page.locator('.response-block pre')).toContainText('event: progress');
    await btn('代码示例').click();
    await expect(page.locator('.code-sample pre')).toContainText('curl -N -X GET');
    await btn('停止等待').click();
    await expect(btn('发送')).toBeEnabled();
    expect((await (await request.get(path+'/'+task.task_id)).json()).running).toBe(1);
    await btn('发送').click();
    await expect(page.locator('.response-block pre')).toContainText('event: progress');
  }finally{
    batchReadGate.resolve();
    batchReadGate=undefined;
  }
  await expect(page.locator('.response-block pre')).toContainText('event: done');
});

test('API 文档异步任务立即返回，离开页面继续执行，可提前取回、重试和取消',async({page,request},info)=>{
  const btn=name=>page.getByRole('button',{name,exact:true});
  const editor=page.getByLabel('请求 JSON',{exact:true});
  const taskPath=origin+'/api/v1/rewrite/tasks';
  await page.goto(origin+'/api-docs/batch');
  await btn('调试').click();
  await editor.fill(JSON.stringify({items:Array.from({length:100},(_,i)=>({id:'doc-'+i,text:'异步文章。'}))}));
  await btn('发送').click();
  await btn('改用异步任务').click();
  await expect(page).toHaveURL(origin+'/api-docs/tasks');
  await expect(page.getByText('本次 100 / 100 篇')).toBeVisible();
  const items=[
    {id:'done',text:'原来的句子，这一段可以提前看。'},
    {id:'slow',text:'实时速度验证，这一段稍后再返回。'},
    {id:'invalid',text:''},
  ];
  await editor.fill(JSON.stringify({items},null,2));
  const submit=page.waitForResponse(r=>r.url()===taskPath&&r.request().method()==='POST');
  await btn('发送').click();
  const accepted=await submit;
  expect(accepted.status()).toBe(202);
  const id=(await accepted.json()).task_id;
  await expect(page.locator('.tasks')).toContainText(id);
  await expect(page.locator('.response-foot')).toContainText('HTTP 202');
  await expect(btn('文档历史')).toBeEnabled();
  await btn('文档历史').click();
  await btn('API 文档').click();
  await page.locator('.endpoint-link').filter({hasText:'异步任务'}).click();
  await btn('调试').click();
  await btn('最近任务').click();
  await page.locator('.history-row').filter({hasText:id}).click();
  await expect(page.locator('.item-row')).toHaveCount(3);
  await expect(page.locator('.tasks')).toContainText('部分失败',{timeout:6000});
  await page.screenshot({path:info.outputPath('tasks-progress.png')});
  await btn('查看正文').first().click();
  await expect(page.locator('.tasks')).toContainText('修改后的句子');
  await btn('代码示例').click();
  await expect(page.locator('.code-sample pre')).toContainText('/results?id=done');
  await expect(page.locator('.code-sample pre')).not.toContainText(' -d ');
  await btn('实际响应').click();
  await btn('查看进度').click();
  await page.locator('.tasks').getByRole('button',{name:'重试失败项'}).click();
  await expect(page.locator('.response-foot')).toContainText('HTTP 202');
  await expect.poll(async()=> (await (await request.get(taskPath+'/'+id)).json()).items.map(item=>item.attempts)).toEqual([1,1,2]);
  await btn('新建任务').click();
  await editor.fill(JSON.stringify({items:[items[0],{id:'cancel',text:'这一篇文章等待取消操作。'}]}));
  await btn('发送').click();
  await expect(page.locator('.tasks')).toContainText('成功 1 / 2',{timeout:6000});
  const current=await page.locator('.id-row code').textContent();
  await btn('取已完成结果').click();
  await expect(page.locator('.item-row')).toHaveCount(1);
  await expect(page.locator('.tasks')).toContainText('修改后的句子');
  await expect(page.locator('.tasks')).toContainText('执行 1');
  page.once('dialog',d=>d.accept());
  await btn('取消此任务').click();
  await expect(page.locator('.tasks')).toContainText('已取消');
  const state=await (await request.get(taskPath+'/'+current)).json();
  expect(state.completed).toBe(1);
  expect(state.cancelled).toBe(1);
  await btn('取已完成结果').click();
  await expect(page.locator('.tasks')).toContainText('修改后的句子');
  for(const [width,height] of [[1440,900],[1280,720],[390,844],[320,720]]){
    await page.setViewportSize({width,height});
    const overflow=await page.locator('.api-page,.api-page .page-body,.api-detail,.panel,.tasks').evaluateAll(nodes=>nodes.map(el=>el.scrollWidth-el.clientWidth));
    expect(Math.max(...overflow)).toBeLessThanOrEqual(1);
    if(width===390||width===1440)await page.screenshot({path:info.outputPath('tasks-'+width+'.png')});
  }
});

test('API 文档支持聊天流式调试，密钥仅用于请求，示例代码始终使用占位符',async({page})=>{
  const btn=name=>page.getByRole('button',{name,exact:true});
  await page.route('**/openapi.json',async route=>{
    const data=await (await route.fetch()).json();
    for(const entry of Object.values(data.paths))for(const op of Object.values(entry))op.security=[{bearerApiKey:[]}];
    await route.fulfill({json:data});
  });
  await btn('API 文档').click();
  await page.locator('.endpoint-link').filter({hasText:'聊天补全'}).click();
  await btn('调试').click();
  await btn('发送').click();
  await expect(page.getByRole('alert')).toContainText('请先填写 API Key');
  await page.getByLabel('API Key',{exact:true}).fill('mock-secret-for-local-test');
  await page.getByRole('switch',{name:'流式响应'}).click();
  await expect(page.locator('.request-editor')).toHaveValue(/"stream": true/);
  await btn('请求头').click();
  await expect(page.locator('.request-block .headers')).toContainText('Authorization');
  await expect(page.locator('.request-block .headers')).not.toContainText('mock-secret-for-local-test');
  await btn('代码示例').click();
  const snippet=page.locator('.code-sample pre');
  for(const language of ['Python','Node.js','Shell']){
    await btn(language).click();
    await expect(snippet).toContainText('Bearer YOUR_API_KEY');
    await expect(snippet).not.toContainText('mock-secret-for-local-test');
  }
  const pending=page.waitForRequest(origin+'/v1/chat/completions');
  await btn('发送').click();
  expect((await pending).headers().authorization).toBe('Bearer mock-secret-for-local-test');
  await expect(page.locator('.response-block')).toContainText('HTTP 200');
  await expect(page.locator('.response-block pre')).toContainText('data: [DONE]');
});
test('改写渠道读取 llama-server 槽位，保存 64 路并发并验证实际占用',async({page,request},testInfo)=>{
  const btn=name=>page.getByRole('button',{name,exact:true});
  const endpoint=origin+'/api/channels';
  const baseUrl='http://127.0.0.1:'+mock.address().port+'/slots-test/v1';
  let id;
  try{
    await btn('渠道管理').click();
    await btn('新增渠道').click();
    await page.getByLabel('渠道名称').fill('Ubuntu 推理服务');
    await page.getByLabel('接口地址').fill(baseUrl);
    const modelField=page.getByRole('combobox',{name:'模型名称'});
    await expect(modelField).toHaveValue('');
    await modelField.fill('external-service');
    await btn('读取槽位').click();
    await expect(page.getByText('服务报告 64 个槽位')).toBeVisible();
    await expect(page.getByText(/每槽上下文 1,024/)).toBeVisible();
    const field=page.getByLabel('并发上限',{exact:true});
    await expect(field).toHaveValue('4');
    await btn('填入 64 路').click();
    await expect(field).toHaveValue('64');
    await page.screenshot({path:testInfo.outputPath('slots.png')});
    await btn('保存渠道').click();
    await expect(page.getByText('Ubuntu 推理服务',{exact:true})).toBeVisible();
    const channel=(await (await request.get(endpoint)).json()).find(c=>c.baseUrl===baseUrl);
    id=channel.id;
    expect(channel.maxConcurrency).toBe(64);
    const change=maxConcurrency=>request.put(endpoint+'/'+id,{data:{maxConcurrency}});
    for(const n of [0,-1,0.5,null,1e20])expect((await change(n)).status()).toBe(400);
    expect((await (await change(128)).json()).maxConcurrency).toBe(128);
    await change(64);
    await page.reload();
    await expect(btn('渠道管理')).toHaveAttribute('aria-current','page');
    await btn('返回创作').click();
    await expect(page.locator('.choice')).toContainText('/68 路');
    const text=Array.from({length:75},(_,n)=>'第'+(n+1)+'段用来验证分配顺序，原来的句子。').join('\n');
    const job=request.post(origin+'/api/v1/rewrite',{data:{text,format:'text'}});
    await expect.poll(async()=>{
      const state=await (await request.get(endpoint+'/status')).json();
      return state.channels.find(c=>c.id===id).active;
    },{intervals:[10,20,30],timeout:3000}).toBe(64);
    const result=await (await job).json();
    expect(result.text).toBe(text.replaceAll('原来的句子','修改后的句子'));
  }finally{if(id)await request.delete(endpoint+'/'+id);}
});

test('文章创作默认顺序请求，自定义与自动并发在刷新后生效，不限制批量任务',async({page},testInfo)=>{
  const click=name=>page.getByRole('button',{name,exact:true}).click({timeout:3000});
  const mode=page.getByLabel('文章创作并发',{exact:true});
  const input=page.getByRole('textbox',{name:'原文',exact:true});
  const lines=Array.from({length:6},(_,i)=>'创作并发验证第'+(i+1)+'段，原来的句子。');
  const text=lines.join('\n\n');
  const start=()=>{creationRun.peak=0;creationRun.order=[];};
  const run=async(peak,version)=>{
    start();
    await input.press('Control+Enter');
    await expect(page.getByText(version,{exact:true})).toBeVisible();
    expect(creationRun.peak).toBe(peak);
    if(peak===1)expect(creationRun.order).toEqual(lines);
    await click('扫描报告');
    await expect(page.locator('dialog .timing summary')).toContainText(peak===1?'顺序改写 · 1 路':'最多 '+peak+' 路并发');
    await click('关闭');
  };
  await input.fill(text);
  await expect(page.locator('.status-line')).toContainText('顺序改写 · 1 路');
  await run(1,'V2');
  await click('设置');
  await expect(mode).toHaveValue('sequential');
  await mode.selectOption('custom');
  const limit=page.getByLabel('每篇并发上限');
  await limit.fill('2');
  await page.reload();
  await expect(limit).toHaveValue('2');
  await click('返回创作');
  await expect(page.locator('.status-line')).toContainText('自定义并发 · 最多 2 路');
  await run(2,'V3');
  await click('设置');
  await expect(limit).toHaveValue('2');
  await limit.fill('64');
  await expect(page.locator('.capacity')).toContainText('单篇创作 4 路');
  await mode.selectOption('auto');
  await click('返回创作');
  await expect(page.locator('.status-line')).toContainText('自动并发 · 最多 4 路');
  await run(4,'V4');
  await click('设置');
  await click('恢复默认');
  await expect(mode).toHaveValue('sequential');
  await click('批量改写');
  start();
  await page.getByLabel('批量选择文件').setInputFiles({name:'测试.md',mimeType:'text/markdown',buffer:Buffer.from(text)});
  await page.getByRole('button',{name:/开始批量/}).click();
  await expect(page.getByRole('main')).toContainText('已完成 1 / 1');
  expect(creationRun.peak).toBe(4);
});

test('设置分类、实时样例和局域网开关在桌面与手机布局可用',async({page},testInfo)=>{
  const btn=name=>page.getByRole('button',{name,exact:true});
  const mockNet={enabled:false,port:5678,interfaces:[{name:'以太网',address:'192.168.10.32'}]};
  await page.route('**/api/access/settings',route=>{
    const request=route.request();
    if(request.method()==='PUT'){
      const body=request.postDataJSON();
      mockNet.enabled=body.enabled;
      mockNet.address=body.address;
      mockNet.apiMode=body.enabled?'generated':'missing';
      return route.fulfill({json:{...mockNet,
        code:body.enabled&&!body.rotateApi?'temporary-demo-value':null,
        apiKey:body.enabled?(body.rotateApi?'test-only-new-key':'test-only-initial-key'):null}});
    }
    return route.fulfill({json:mockNet});
  });
  await btn('设置').click();
  for(const name of ['编辑器','改写与报告','局域网访问']){
    await btn(name).click();
    await expect(btn(name)).toHaveAttribute('aria-pressed','true');
    if(name==='局域网访问')await expect(page.getByLabel('监听网卡')).toHaveValue('192.168.10.32');
    if(name==='编辑器'){
      await btn('增大字号').click();
      await expect(page.locator('.sample-text')).toHaveCSS('font-size','17px');
    }
    for(const width of [1920,1440,1100,768,390,320]){
      await page.setViewportSize({width,height:820});
      expect(await page.locator('.page-body').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
      const positions=await page.getByRole('navigation',{name:'设置分类'}).getByRole('button').evaluateAll(nodes=>nodes.map(el=>el.getBoundingClientRect().top));
      expect(positions[1]).toBeGreaterThan(positions[0]);
      expect(positions[2]).toBeGreaterThan(positions[1]);
      const area=await page.locator('.preferences').evaluate(el=>{
        const parent=el.parentElement,css=getComputedStyle(parent);
        const width=parent.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight);
        const height=parent.clientHeight-parseFloat(css.paddingTop)-parseFloat(css.paddingBottom);
        return {width:width-el.offsetWidth,height:height-el.offsetHeight};
      });
      expect(Math.abs(area.width)).toBeLessThanOrEqual(1);
      expect(area.height).toBeLessThanOrEqual(1);
      if([1920,1440,320].includes(width))await page.screenshot({path:testInfo.outputPath('prefs-'+name+'-'+width+'.png')});
    }
  }
  const toggle=page.getByRole('switch',{name:'允许局域网访问'});
  await toggle.click();
  await expect(page.getByLabel('工作台地址',{exact:true})).toHaveValue('http://192.168.10.32:5678/');
  await expect(page.getByLabel('局域网访问码',{exact:true})).toHaveAttribute('type','password');
  await expect(page.getByLabel('OpenAI 兼容地址（Base URL）')).toHaveValue('http://192.168.10.32:5678/v1');
  const key=page.getByLabel('API Key',{exact:true});
  await expect(key).toHaveAttribute('type','password');
  await expect(key).toHaveValue('test-only-initial-key');
  await expect(btn('复制单篇改写地址')).toHaveAttribute('title','复制 http://192.168.10.32:5678/api/v1/rewrite');
  await expect(btn('复制批量改写地址')).toHaveAttribute('title','复制 http://192.168.10.32:5678/api/v1/rewrite/batch');
  for(const width of [320,768,1024,1366,1920]){
    await page.setViewportSize({width,height:900});
    expect(await page.locator('.page-body').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    if(width>=1366)await page.screenshot({path:testInfo.outputPath('lan-api-'+width+'.png')});
  }
  page.once('dialog',d=>d.accept());
  await btn('重置 API Key').click();
  await expect(key).toHaveValue('test-only-new-key');
  await btn('显示访问码').click();
  await expect(page.getByLabel('局域网访问码',{exact:true})).toHaveValue('temporary-demo-value');
  await btn('编辑器').click();
  await btn('恢复默认').click();
  await btn('局域网访问').click();
  await expect(toggle).toHaveAttribute('aria-checked','true');
  await expect(btn('复制访问码')).toBeVisible();
  await expect(key).toHaveValue('test-only-new-key');
  page.once('dialog',d=>d.accept());
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked','false');
});

test('可信局域网免密显示管理功能，设置由环境托管，API 示例遵守显式密钥',async({page,request},testInfo)=>{
  const btn=name=>page.getByRole('button',{name,exact:true});
  let keyed=false;
  await page.route('**/api/access',route=>route.fulfill({json:{local:true,enabled:true,authenticated:true}}));
  await page.route('**/api/access/settings',route=>route.fulfill({json:{
    enabled:true,managed:true,trustLan:true,apiMode:keyed?'environment':'trusted',interfaces:[],port:5678
  }}));
  await page.route('**/openapi.json',async route=>{
    const spec=await (await route.fetch()).json();
    for(const methods of Object.values(spec.paths))for(const op of Object.values(methods)){
      op.security=keyed?[{bearerApiKey:[]}]:[];
    }
    await route.fulfill({json:spec});
  });
  const doc=await (await request.post(origin+'/api/docs',{data:{title:'可信内网测试',text:'测试文档。'}})).json();
  try{
    await page.reload();
    await expect(page.getByRole('main',{name:'局域网登录'})).toHaveCount(0);
    await btn('渠道管理').click();
    await expect(btn('新增渠道')).toBeVisible();
    await btn('文档历史').click();
    await page.getByLabel('搜索文档').fill('可信内网测试');
    await expect(btn('重命名')).toBeEnabled();
    await expect(btn('删除文档')).toBeEnabled();
    for(const requireKey of [false,true]){
      keyed=requireKey;
      await btn('设置').click();
      await btn('局域网访问').click();
      await expect(page.getByRole('heading',{name:'可信局域网免密完全管理'})).toBeVisible();
      const toggle=page.getByRole('switch',{name:'允许局域网访问'});
      await expect(toggle).toBeDisabled();
      await expect(toggle).toHaveAttribute('aria-checked','true');
      await expect(page.getByText(/XIAOYU_TRUST_LAN/)).toBeVisible();
      await expect(btn('重置访问码')).toHaveCount(0);
      await expect(btn('生成 API Key')).toHaveCount(0);
      await expect(page.getByText(keyed?/使用服务器配置的 XIAOYU_API_KEY/:/当前未设置 API Key/)).toBeVisible();
      if(!keyed)await page.screenshot({path:testInfo.outputPath('trusted-lan.png')});
      await btn('API 文档').click();
      await expect(page.locator('.server-url')).toContainText(keyed?'调用需填写 API Key':'可信局域网免密调用');
      await expect(page.getByLabel('API Key',{exact:true})).toHaveCount(keyed?1:0);
      await page.locator('.endpoint-link').filter({hasText:'聊天补全'}).click();
      for(const language of ['Shell','Node.js','Python']){
        await page.getByRole('tablist',{name:'代码语言'}).getByRole('button',{name:language,exact:true}).click();
        const snippet=page.locator('.code-sample pre');
        if(keyed)await expect(snippet).toContainText('Bearer');
        else await expect(snippet).not.toContainText('Authorization');
      }
    }
  }finally{await request.delete(origin+'/api/docs/'+doc.id);}
});

test('局域网登录后可用创作、校对，退出后重新显示访问码入口',async({page},testInfo)=>{
  let authenticated=false;
  const btn=name=>page.getByRole('button',{name,exact:true});
  await page.route('**/api/access',r=>r.fulfill({json:{local:false,enabled:true,authenticated}}));
  await page.route('**/api/access/login',r=>{
    authenticated=r.request().postDataJSON().code==='temporary-demo-value';
    return r.fulfill(authenticated?{json:{ok:true}}:{status:401,json:{error:'访问码不正确'}});
  });
  await page.route('**/api/access/logout',r=>{authenticated=false;return r.fulfill({json:{ok:true}});});
  await page.setViewportSize({width:390,height:820});
  await page.reload();
  await expect(btn('文章创作')).toHaveCount(0);
  const input=page.getByLabel('局域网访问码',{exact:true});
  await expect(input).toBeVisible();
  await page.screenshot({path:testInfo.outputPath('lan-login.png')});
  await input.fill('temporary-demo-value');
  await checkSecretToggle(page,'局域网访问码');
  await btn('进入工作台').click();
  await expect(btn('文章创作')).toBeVisible();
  await expect(btn('渠道管理')).toHaveCount(0);
  await expect(btn('任务管理')).toHaveCount(0);
  await page.goto(origin+'/tasks');
  await expect(page).toHaveURL(origin+'/');
  await page.goto(origin+'/channels/general');
  await expect(page).toHaveURL(origin+'/');
  await expect(btn('渠道管理')).toHaveCount(0);
  await page.goto(origin+'/settings/security');
  await expect(page).toHaveURL(origin+'/');
  await expect(page.getByRole('switch',{name:'登录鉴权'})).toHaveCount(0);
  await btn('文档历史').click();
  await expect(btn('批量删除')).toHaveCount(0);
  await expect(btn('删除文档')).toHaveCount(0);
  await btn('文章校对').click();
  await expect(page.getByRole('textbox',{name:'待校对稿'})).toBeVisible();
  await btn('设置').click();
  await btn('局域网访问').click();
  await btn('退出登录').click();
  await expect(input).toBeVisible();
});

test('渠道开关原位反馈，首选变更不换位置，等待时防重复提交，保存失败还原',async({page,request},testInfo)=>{
  const endpoint=origin+'/api/channels';
  const address='http://127.0.0.1:'+mock.address().port;
  const add=async(name,purpose,path,model)=>await (await request.post(endpoint,{data:{
    name,purpose,model,baseUrl:address+path,maxConcurrency:8,
  }})).json();
  const other=await add('备用服务器','rewrite','/test-node','rewrite');
  const general=await add('校对助手','general','/test-editor','editor');
  const second=await add('长文校对','general','/test-editor2','editor2');
  const button=name=>page.getByRole('button',{name,exact:true});
  const card=name=>page.getByRole('article',{name,exact:true});
  const power=name=>page.getByRole('switch',{name:'启用 '+name,exact:true});
  const toast=page.locator('.toast');
  const positions=()=>page.locator('.channel-head .power').evaluateAll(nodes=>nodes.map(el=>{
    const r=el.getBoundingClientRect();return [el.getAttribute('aria-label'),r.right,r.top];
  }));
  const first=power('测试渠道');
  const standby=card('备用服务器');
  let release;
  try{
    await page.setViewportSize({width:1366,height:768});
    await page.reload();
    await button('渠道管理').click();
    await expect(first).toHaveAttribute('aria-checked','true');
    await expect(card('测试渠道')).toContainText('首选');
    const initial=await positions();
    expect(initial).toHaveLength(2);
    await page.emulateMedia({reducedMotion:'no-preference'});
    await expect(first.locator('i')).toHaveCSS('transition-property','transform');
    expect(await first.locator('i').evaluate(el=>parseFloat(getComputedStyle(el).transitionDuration))).toBeGreaterThan(0);
    const waitForSave=new Promise(done=>{release=done;});
    let count=0;
    await page.route(endpoint+'/local',async route=>{
      count++;
      await waitForSave;
      await route.continue();
    });
    await first.click();
    await expect(first).toHaveText('停用中');
    await expect(first).toHaveAttribute('aria-busy','true');
    await expect(first).toHaveAttribute('aria-disabled','true');
    await expect(first).toHaveAttribute('aria-checked','false');
    await first.evaluate(el=>el.click());
    await expect.poll(()=>count).toBe(1);
    expect(await positions()).toEqual(initial);
    release();
    await expect(first).toHaveText('已停用');
    await expect(first).toHaveAttribute('aria-disabled','false');
    expect(count).toBe(1);
    await page.unroute(endpoint+'/local');
    await expect(first).toBeFocused();
    await expect(standby.locator('.preferred')).toContainText('首选');
    await expect(toast).toContainText('已停用「测试渠道」，已切换到「备用服务器」');
    await expect(card('测试渠道')).toContainText('不接收新请求');
    await expect(page.locator('.figures')).toContainText('并发占用 0 / 8');
    expect(await positions()).toEqual(initial);
    await expect(card('测试渠道')).toHaveCSS('background-color','rgb(248, 250, 251)');
    await page.screenshot({path:testInfo.outputPath('channels-off.png')});
    await first.press('Space');
    await expect(first).toHaveText('已启用');
    await expect(toast).toContainText('已启用「测试渠道」');
    await card('测试渠道').getByRole('button',{name:'设为首选'}).click();
    await expect(card('测试渠道').locator('.preferred')).toBeVisible();
    await expect(toast).toContainText('已将「测试渠道」设为首选');
    expect(await positions()).toEqual(initial);
    await page.route(endpoint+'/local',route=>route.fulfill({status:500,json:{error:'本次保存失败'}}),{times:1});
    await first.click();
    await expect(toast).toContainText('停用失败');
    await expect(first).toHaveAttribute('aria-checked','true');
    await expect(first).toHaveText('已启用');
    await expect(page.locator('.figures')).toContainText('并发占用 0 / 12');
    expect(await positions()).toEqual(initial);
    // 保存请求成功、随后列表刷新失败时，应保留后端已确认的开关和首选状态。
    await page.route(endpoint,route=>route.fulfill({status:503,json:{error:'临时刷新失败'}}),{times:1});
    await first.click();
    await expect(toast).toContainText('已保存，列表刷新失败');
    await expect(first).toHaveText('已停用');
    await expect(standby.locator('.preferred')).toHaveText('首选');
    expect(await positions()).toEqual(initial);
    await page.setViewportSize({width:320,height:820});
    await page.emulateMedia({reducedMotion:'reduce'});
    await button('通用渠道').click();
    const original=await positions();
    await expect(power('校对助手').locator('i')).toHaveCSS('transition-duration','0s');
    await power('校对助手').click();
    await expect(power('校对助手')).toHaveText('已停用');
    await expect(card('长文校对').locator('.preferred')).toContainText('默认');
    expect(await positions()).toEqual(original);
    expect(await page.locator('.page-body').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({path:testInfo.outputPath('channels-mobile.png')});
    await power('长文校对').click();
    await expect(toast).toContainText('当前没有可用的通用渠道');
    await expect(page.locator('.figures')).toContainText('已启用 0 / 2');
    await power('长文校对').click();
    await expect(card('长文校对').locator('.preferred')).toContainText('默认');
    await page.reload();
    await button('渠道管理').click();
    await button('通用渠道').click();
    await expect(power('校对助手')).toHaveText('已停用');
    expect(await positions()).toEqual(original);
  }finally{
    release?.();
    await request.put(endpoint+'/local',{data:{enabled:true,isDefault:true}});
    for(const c of [other,general,second])await request.delete(endpoint+'/'+c.id);
  }
});

test('多机改写共用并发，使用部署别名并保留重写顺序和单渠道开关',async({page,request})=>{
  const endpoint=origin+'/api/channels';
  const extra=await (await request.post(endpoint,{data:{name:'第二台',purpose:'rewrite',baseUrl:'http://127.0.0.1:'+mock.address().port+'/node2',model:'second-alias',maxConcurrency:2}})).json();
  expect(extra.id).toBeTruthy();
  const before=await (await request.get(origin+'/api/docs')).json();
  try{
    await page.reload();
    await expect(page.locator('.choice')).toContainText('2 台');
    await expect(page.locator('.choice')).toContainText('/6 路');
    const text=Array.from({length:14},(_,i)=>'第'+(i+1)+'段用来验证分配顺序，原来的句子。').join('\n');
    const rewrite=()=>request.post(origin+'/api/v1/rewrite',{data:{text,format:'text'}});
    const jobs=Promise.all([rewrite(),rewrite()]);
    await expect.poll(async()=>{
      const state=await (await request.get(endpoint+'/status')).json();
      return [state.channels.find(c=>c.id==='local').active,state.channels.find(c=>c.id===extra.id).active,state.rewrite.waiting>0,state.articles.api];
    },{intervals:[20,30,50],timeout:4000}).toEqual([4,2,true,2]);
    for(const res of await jobs){
      const body=await res.json();
      expect(body.model).toBe('rewrite');
      expect(body.text).toBe(text.replaceAll('原来的句子','修改后的句子'));
    }
    expect((await (await request.get(origin+'/api/docs')).json()).length).toBe(before.length);
    const state=await (await request.get(endpoint+'/status')).json();
    expect(state.rewrite).toEqual({active:0,capacity:6,waiting:0});
    expect(state.articles).toEqual({api:0,web:0,total:0});
    expect(state.channels.find(c=>c.id===extra.id).completed).toBeGreaterThan(0);
    await page.getByRole('button',{name:'渠道管理'}).click();
    await page.getByRole('switch',{name:'启用 第二台'}).click();
    await expect(page.getByRole('switch',{name:'启用 第二台'})).toHaveAttribute('aria-checked','false');
    await expect.poll(async()=>(await (await request.get(endpoint+'/status')).json()).rewrite.capacity).toBe(4);
    await page.reload();
    await expect(page.getByRole('switch',{name:'启用 第二台'})).toHaveAttribute('aria-checked','false');
    await page.getByRole('button',{name:'返回创作'}).click();
    await expect(page.locator('.choice')).toContainText('1 台');
  }finally{await request.delete(endpoint+'/'+extra.id);}
});

const mockPreviewImage={contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="960" height="360"><rect width="960" height="360" fill="#e3f3f0"/></svg>'};

test('校对预览自动显示图床图片，支持引用、隐藏、重试和实时换图',async({page})=>{
  const btn=name=>page.getByRole('button',{name,exact:true});
  const requests=[];
  await page.route('https://pictures.example/**',route=>{
    const req=route.request();
    const path=new URL(req.url()).pathname;
    requests.push({path,referer:req.headers().referer});
    if(path==='/retry.png'&&requests.filter(r=>r.path===path).length===1)return route.fulfill({status:503,body:'unavailable'});
    return route.fulfill(mockPreviewImage);
  });
  await btn('文章校对').click();
  const draft=page.getByRole('textbox',{name:'待校对稿',exact:true});
  const text='![安装](https://pictures.example/intro.png)\n\n![设置][setting]\n\n[setting]: https://pictures.example/retry.png\n\n![非法](javascript:alert(1))\n\n'+'下文。\n\n'.repeat(40);
  await draft.fill(text);
  // 粘贴后光标在文末，先回到含图片的段落再验证浏览器的按需加载。
  await draft.press('Control+Home');
  expect(requests).toHaveLength(0);
  await btn('预览').click();
  const view=page.getByLabel('Markdown 预览正文');
  const img=view.getByRole('img',{name:'安装'});
  await expect.poll(()=>img.evaluate(el=>el.naturalWidth)).toBe(960);
  expect(await img.evaluate(el=>el.width<=el.parentElement.clientWidth)).toBe(true);
  await expect(view).toContainText('图片加载失败 · 设置');
  await btn('重试').click();
  await expect.poll(()=>view.getByRole('img',{name:'设置'}).evaluate(el=>el.naturalWidth)).toBe(960);
  await expect(view.locator('img')).toHaveCount(2);
  expect(requests.every(r=>!r.referer)).toBe(true);
  await view.evaluate(el=>el.scrollTop=el.scrollHeight);
  await expect(btn('隐藏图片')).toBeInViewport();
  await btn('隐藏图片').click();
  await expect(view.locator('img')).toHaveCount(0);
  await draft.fill(text.replace('intro.png','new.png'));
  await expect(view.locator('.image-label').first()).toHaveAttribute('title',/new\.png$/);
  expect(requests.some(r=>r.path==='/new.png')).toBe(false);
  await draft.press('Control+Home');
  await btn('显示图片').click();
  await expect(img).toHaveAttribute('src',/new\.png$/);
  await expect.poll(()=>img.evaluate(el=>el.naturalWidth)).toBe(960);
  await draft.fill(text.replace('intro.png','latest.png'));
  await draft.press('Control+Home');
  await expect(img).toHaveAttribute('src',/latest\.png$/);
  await expect.poll(()=>img.evaluate(el=>el.naturalWidth)).toBe(960);
});

test('文章校对从创作页带入 Markdown 和朱雀报告，双栏联动与可选实时预览',async({page},testInfo)=>{
  test.skip(!existsSync(localMarkdown)||!existsSync(samplePdf),'使用本地提供的检测样本');
  const btn=name=>page.getByRole('button',{name,exact:true});
  const source=readFileSync(sampleMarkdown,'utf8').replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  const file=page.locator('input[type=file]');
  await file.setInputFiles(sampleMarkdown);
  await file.setInputFiles(samplePdf);
  await expect(page.locator('.report-bar')).toContainText('10 个片段');
  await page.locator('button.run').click();
  await btn('校对').click({timeout:15000});
  const proof=page.getByRole('main',{name:'文章校对'});
  const ref=proof.getByLabel('校对原文',{exact:true}),draft=proof.getByLabel('待校对稿',{exact:true});
  await expect(proof.locator('.paper')).toHaveCount(2);
  await expect(proof.locator('.findings')).toHaveCount(0);
  await expect(proof.locator('.report-bar')).toContainText('10 个片段');
  await expect(ref).toHaveValue(source);
  await expect(ref).toHaveCSS('background-image',/url\(/);
  const [download]=await Promise.all([page.waitForEvent('download'),btn('下载朱雀 PDF').click()]);
  expect(readFileSync(await download.path()).equals(readFileSync(samplePdf))).toBe(true);
  const map=proof.getByRole('slider',{name:'原文缩略图'});
  await expect(proof.getByRole('slider',{name:'待校对稿缩略图'})).toBeVisible();
  await map.press('End');
  await expect.poll(()=>draft.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight)).toBeLessThan(2);
  await map.press('Home');
  await expect.poll(()=>draft.evaluate(el=>el.scrollTop)).toBeLessThan(2);
  await page.route('https://**/*',route=>route.fulfill(mockPreviewImage));
  await btn('预览').click();
  const view=proof.getByLabel('Markdown 预览正文');
  await expect(view.locator('h1').first()).toContainText('Bili2Text');
  await expect.poll(()=>view.locator('img').first().evaluate(el=>el.naturalWidth)).toBe(960);
  await expect(proof.locator('.paper')).toHaveCount(3);
  await page.setViewportSize({width:1850,height:924});
  await expect.poll(()=>proof.locator('.layout').evaluate(el=>innerHeight-el.getBoundingClientRect().bottom)).toBeLessThan(30);
  await expect.poll(()=>proof.locator('.paper').evaluateAll(rows=>rows.every(el=>el.offsetTop===rows[0].offsetTop))).toBe(true);
  await page.screenshot({path:testInfo.outputPath('proof-three.png')});
  await map.press('End');
  await expect.poll(()=>view.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight)).toBeLessThan(2);
  await map.press('Home');
  await expect.poll(()=>view.evaluate(el=>el.scrollTop)).toBeLessThan(2);
  await proof.locator('.report-bar .expand').click();
  await proof.locator('.fragments button').last().click();
  await expect.poll(()=>ref.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  await proof.locator('.report-bar .expand').click();
  await draft.fill('# 实时标题\n\n**加粗**\n\n|列|\n|---|\n|值|\n\n<img src=x onerror=alert(1)>\n\n[无效链接](javascript:alert(1))');
  await expect(view.locator('h1')).toHaveText('实时标题');
  await expect(view.locator('strong')).toHaveText('加粗');
  await expect(view.locator('td')).toHaveText('值');
  await expect(view.locator('img,script,a[href^="javascript"]')).toHaveCount(0);
  await expect(proof.locator('.report-bar')).toBeVisible();
  await ref.fill('另一篇原文。');
  await expect(proof.locator('.report-bar')).toHaveCount(0);
  await expect(ref).toHaveCSS('background-image','none');
  await ref.fill(source);
  await expect(proof.locator('.report-bar')).toBeVisible();
  await btn('关闭预览').click();
  await expect(proof.locator('.paper')).toHaveCount(2);
  await btn('返回创作').click();
  await expect(page.getByRole('textbox',{name:'原文',exact:true})).toHaveValue(source);
  await page.setViewportSize({width:390,height:820});
  await btn('校对').click();
  await expect(draft).toHaveValue(/^# 实时标题/);
  await expect(btn('下载朱雀 PDF')).toBeVisible();
  await page.setViewportSize({width:1280,height:800});
  await page.reload();
  await btn('文章校对').click();
  await expect(proof.locator('.report-bar')).toContainText('10 个片段');
  await expect(btn('下载朱雀 PDF')).toHaveCount(0);
  await expect(proof.locator('.original header')).toContainText('朱雀报告');
});

test('校对下划线可悬停、点击和键盘切换，手改后其余建议位置随文字移动',async({page,request},testInfo)=>{
  const c=await (await request.post(origin+'/api/channels',{data:{name:'行内建议',model:'mock-editor',purpose:'general',baseUrl:'http://127.0.0.1:'+mock.address().port+'/catalog'}})).json();
  const btn=name=>page.getByRole('button',{name,exact:true});
  try{
    await page.reload();await btn('文章校对').click();await btn('文字校对').click();
    const input=page.getByRole('textbox',{name:'待校对稿',exact:true}),effort=page.getByLabel('思考级别');
    await effort.selectOption('none');
    await expect(effort).toHaveValue('none');
    const text='我门今天出门。\n\n下雨了，，在在车站碰头。';
    await input.fill(text);await btn('预览').click();await btn('开始校对').click();
    const marks=page.locator('.proof-ink .underline'),pop=page.getByRole('article',{name:'校对建议'});
    await expect(marks).toHaveCount(3);
    expect(lastCall.reasoning_effort).toBe('none');
    await expect(pop).toBeVisible();
    await btn('关闭建议').click();
    const point=async i=>{const b=await marks.nth(i).boundingBox();return [b.x+b.width/2,b.y+b.height/2];};
    await page.mouse.move(...await point(1));await expect(pop.locator('del')).toHaveText('，，');
    await pop.getByRole('button',{name:'采用建议'}).hover();
    await expect(pop).toBeVisible();
    await page.mouse.click(...await point(1));
    await expect(pop).toBeVisible();
    await page.keyboard.press('Escape');await expect(pop).toHaveCount(0);
    await input.fill('请看下文。\n'+text);await expect(marks).toHaveCount(3);
    await input.press('F8');await expect(pop.locator('del')).toHaveText('我门');
    await expect(btn('第 2 行')).toBeVisible();
    await btn('下一条建议').click();await expect(pop.locator('del')).toHaveText('，，');
    await btn('采用建议').click();
    await expect(input).toHaveValue('请看下文。\n'+text.replace('，，','，'));
    await expect(page.locator('.md-preview')).toContainText('下雨了，在在');
    await expect(marks).toHaveCount(2);
    await page.mouse.click(...await point(1));await expect(pop.locator('del')).toHaveText('在在');
    await page.screenshot({path:testInfo.outputPath('proof-inline.png')});
    await btn('忽略').click();await expect(marks).toHaveCount(1);
    await btn('撤销').click();await expect(marks).toHaveCount(2);
    const long='我门今天出门。\n\n'+'这是用来检查长文中的建议位置的一整段。\n\n'.repeat(100)+'下雨了，，在在车站碰头。';
    await input.fill(long);
    await btn('开始校对').click();
    await expect(pop.locator('del')).toHaveText('我门');
    await expect(marks).toHaveCount(1);
    await input.press('Shift+F8');
    await expect(pop.locator('del')).toHaveText('在在');
    await expect(pop).toBeVisible();
    await expect(btn('第 203 行')).toBeVisible();
    await expect(marks).toHaveCount(2);
    await page.setViewportSize({width:1080,height:700});
    await expect(pop).toBeVisible();
    await btn('采用建议').click();
    await expect(input).toHaveValue(long.replace('在在','在'));
  }finally{await request.delete(origin+'/api/channels/'+c.id);}
});

test('校对可一键采纳、撤销及清空换稿，换个说法需确认，失败或停止保留建议',async({page,request},testInfo)=>{
  const c=await (await request.post(origin+'/api/channels',{data:{name:'编辑助手',model:'mock-editor',purpose:'general',
    baseUrl:'http://127.0.0.1:'+mock.address().port+'/catalog',maxConcurrency:1}})).json();
  const btn=name=>page.getByRole('button',{name,exact:true});
  const original=page.getByLabel('校对原文',{exact:true}),draft=page.getByLabel('待校对稿',{exact:true});
  const status=page.getByLabel('校对请求状态');
  const review=async()=>{
    await btn('开始校对').click();
    await expect(status).toContainText('校对完成');
  };
  const paper=page.getByRole('main',{name:'文章校对'});
  const first='我门今天出门。\n\n下雨了，，在在车站碰头。';
  const reference='备份文件保留 7 天，不能把它上传到云端。\n\n打开字幕。';
  const revised='备份文件保留 30 天，可以把它上传到云端。\n\n打开配音。';
  const updated='备份只留 7 天，不能上传到云端。\n\n打开字幕。';
  try{
    await page.reload();
    await page.getByRole('textbox',{name:'原文',exact:true}).fill(first);
    await btn('文章校对').click();
    await review();
    await expect(paper).toContainText('另有 1 条无法准确定位');
    await expect(btn('一键采纳 (3)')).toBeEnabled();
    await paper.locator('article').first().getByRole('button',{name:'忽略'}).click();
    const calls=proofCalls.length;
    await btn('一键采纳 (2)').click();
    await expect(draft).toHaveValue('我门今天出门。\n\n下雨了，在车站碰头。');
    await btn('撤销').click();
    await expect(draft).toHaveValue(first);
    await expect(btn('一键采纳 (2)')).toBeEnabled();
    await btn('撤销').click();
    await btn('一键采纳 (3)').click();
    await expect(draft).toHaveValue('我们今天出门。\n\n下雨了，在车站碰头。');
    expect(proofCalls.length).toBe(calls);
    await btn('清空全部').click();
    await expect(draft).toHaveValue('');
    await expect(draft).toBeFocused();
    await expect(status).toHaveCount(0);
    await btn('原文对照').click();
    await original.fill(reference);await draft.fill(revised);
    await review();
    const card=paper.locator('article').first();
    await expect(card).toContainText('与原文相同');
    await expect(btn('一键采纳 (1)')).toBeEnabled();
    await page.screenshot({path:testInfo.outputPath('proof-batch.png')});
    await btn('一键采纳 (1)').click();
    await expect(draft).toHaveValue(revised.replace('配音','字幕'));
    await expect(btn('一键采纳 (0)')).toBeDisabled();
    await btn('撤销').click();
    await card.getByRole('button',{name:'换个说法'}).click();
    await expect(status).toContainText('新说法已生成');
    await expect(card).toContainText('备份只留 7 天');
    await expect(draft).toHaveValue(revised);
    expect(proofCalls.at(-1)).not.toHaveProperty('text');
    expect(proofCalls.at(-1).originalQuote).toBe(reference.split('\n')[0]);
    await btn('切换到上一条说法').click();
    await expect(card).toContainText('与原文相同');
    await btn('切换到上一条说法').click();
    await expect(btn('一键采纳 (2)')).toBeEnabled();
    for(const width of [1440,1190,1024,390,320]){
      await page.setViewportSize({width,height:820});
      expect(await paper.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
      expect(await paper.locator('.page-body').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
      expect(await paper.locator('.cards').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
      if(width===1440)await page.screenshot({path:testInfo.outputPath('proof-version.png')});
      if(width===320){
        await btn('一键采纳 (2)').scrollIntoViewIfNeeded();
        await page.screenshot({path:testInfo.outputPath('proof-version-mobile.png')});
      }
    }
    await page.setViewportSize({width:1280,height:800});
    await btn('一键采纳 (2)').click();
    await expect(draft).toHaveValue(updated);
    await expect(original).toHaveValue(reference);
    await btn('撤销').click();
    await expect(draft).toHaveValue(revised);
    await btn('清空待校对稿').click();
    await expect(draft).toHaveValue('');await expect(original).toHaveValue(reference);
    await expect(paper.locator('article')).toHaveCount(0);
    await btn('撤销').click();
    await expect(btn('一键采纳 (2)')).toBeEnabled();
    await btn('清空原文').click();
    await expect(original).toHaveValue('');await expect(draft).toHaveValue(revised);
    await btn('撤销').click();
    await draft.fill('生成异常'+revised);
    await review();
    await card.getByRole('button',{name:'换个说法'}).click();
    await expect(card.getByRole('alert')).toContainText('已保留当前建议');
    await expect(draft).toHaveValue('生成异常'+revised);
    await draft.fill('需要停止'+revised);
    await review();
    await card.getByRole('button',{name:'换个说法'}).click();
    await expect(status).toContainText('模型正在思考');
    await expect(btn('清空全部')).toBeDisabled();
    await expect(btn('一键采纳 (1)')).toBeDisabled();
    await btn('停止生成').click();
    await expect(status).toContainText('已停止生成');
    await expect(card).toContainText('与原文相同');
    await expect(draft).toHaveValue('需要停止'+revised);
    await btn('清空全部').click();
    await expect(original).toHaveValue('');await expect(draft).toHaveValue('');
    await expect(original).toBeFocused();
    await expect(paper.locator('article')).toHaveCount(0);
    await btn('返回创作').click();
    await expect(page.getByRole('textbox',{name:'原文',exact:true})).toHaveValue(first);
    expect((await request.post(origin+'/api/proofread/rephrase',{data:{channelId:'local'}})).status()).toBe(400);
  }finally{await request.delete(origin+'/api/channels/'+c.id);}
});

test('校对页文字折行、空行和设置切换后，行号仍对齐原稿',async({page},testInfo)=>{
  const button=name=>page.getByRole('button',{name,exact:true});
  await button('文章校对').click();
  const proof=page.getByRole('main',{name:'文章校对'});
  await expect(button('原文对照')).toHaveAttribute('aria-pressed','true');
  await expect(proof.locator('.paper')).toHaveCount(2);
  await button('文字校对').click();
  await expect(proof).toContainText('错别字');
  await expect(proof).toContainText('搭配不当');
  const editor=page.getByRole('textbox',{name:'待校对稿',exact:true});
  const draft='视频转文字以后，想找某一句话，先在稿子里搜一下关键词。点一下对应的时间，就能回到视频里接着看。'.repeat(2)+'\n\n下一行接着校对。';
  await editor.fill(draft);
  const lines=proof.locator('.line-numbers span');
  await expect(lines).toHaveText(['1','2','3']);
  const step=await editor.evaluate(el=>parseFloat(getComputedStyle(el).lineHeight));
  const [a,b,c]=await lines.evaluateAll(rows=>rows.map(row=>row.offsetTop));
  expect(b-a).toBeGreaterThan(step);
  expect(c-b).toBeCloseTo(step,0);
  await page.screenshot({path:testInfo.outputPath('proof-language.png')});
  await button('设置').click();
  await page.getByRole('switch',{name:'显示行号'}).click();
  await button('增大字号').click();
  await button('文章校对').click();
  await expect(editor).toHaveValue(draft);
  await expect(editor).toHaveCSS('font-size','17px');
  await expect(lines).toHaveCount(0);
  await button('设置').click();
  await page.getByRole('switch',{name:'显示行号'}).click();
  await button('文章校对').click();
  await button('原文对照').click();
  await expect(proof.locator('.line-numbers')).toHaveCount(2);
  await expect(proof).toContainText('否定条件');
  for(const width of [1440,960,390,320]){
    await page.setViewportSize({width,height:820});
    await expect(proof.locator('.line-numbers').last().locator('span').first()).toHaveText('1');
    expect(await proof.locator('.page-body').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    if(width===390)await page.screenshot({path:testInfo.outputPath('proof-phone.png')});
  }
});

test('校对流式显示正在思考和逐条建议，行号持续可见，停止后草稿保留',async({page,request},testInfo)=>{
 const c=await (await request.post(origin+'/api/channels',{data:{name:'慢校对',model:'mock-editor',purpose:'general',baseUrl:'http://127.0.0.1:'+mock.address().port+'/catalog',maxConcurrency:1}})).json();
 try{
  await page.reload();await page.getByRole('button',{name:'文章校对'}).click();
  await page.getByRole('button',{name:'原文对照'}).click();
  await expect(page.locator('.line-numbers')).toHaveCount(2);
  const columns=page.locator('.proof .line-numbers');
  for(const column of await columns.all())await expect(column.locator('span')).toHaveText('1');
  const original=Array.from({length:42},(_,i)=>'字幕原稿第'+(i+1)+'行内容。').join('\n');
  const draft=original.replaceAll('字幕原稿','配音改写');
  const editor=page.getByRole('textbox',{name:'待校对稿',exact:true});
  await page.getByLabel('校对原文').fill(original);
  await editor.fill(draft);
  await editor.evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await expect(columns.last().locator('span').last()).toHaveText('42');
  await page.getByRole('button',{name:'开始校对'}).click();
  const status=page.getByLabel('校对请求状态');
  await expect(status).toContainText('模型正在思考');
  await expect(status).toContainText('正在接收建议');
  await page.evaluate(()=>window.history.back());
  await expect(page.getByText('当前任务正在进行，请完成或停止后再切换页面')).toBeVisible();
  await expect(page).toHaveURL(origin+'/proofread');
  await expect(status).toContainText('已接收');
  await expect(status).toContainText(/\d+ (毫秒|秒)/);
  await expect(status).not.toContainText('未收到新数据');
  await expect(page.getByRole('button',{name:'采用建议'})).toHaveCount(0);
  await page.getByRole('button',{name:'第 1 行',exact:true}).click({timeout:3000});
  await expect(columns.first().locator('span').first()).toHaveText('1');
  await expect(columns.last().locator('span').first()).toHaveText('1');
  expect(await editor.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd))).toBe('配音');
  await page.screenshot({path:testInfo.outputPath('proof-stream.png')});
  await page.getByRole('button',{name:'停止校对'}).click();
  await expect(page.getByLabel('校对请求状态')).toContainText('校对已停止');
  await expect(page.getByRole('alert')).toContainText('已保留草稿');
  await expect(page.getByRole('textbox',{name:'待校对稿',exact:true})).toHaveValue(draft);
 }finally{await request.delete(origin+'/api/channels/'+c.id);}
});

test('流式修订按模型已发送片段显示，较短改写不重复旧句尾',async()=>{
 const {revision}=await import('../web/src/revisions.js');
 const source='打开设置页面之后再保存文件。接下来可以继续操作。';
 const output='打开设置，保存文件。';
 const view=revision(source,output,false,10,source.indexOf('接下来'));
 expect(view.ops.filter(op=>op.kind!==-1).map(op=>op.text).join('')).toBe(output);
 expect(view.ops.every(op=>!op.text.includes('接下来可以继续操作'))).toBeTruthy();
 expect(view.tail).toBe('接下来可以继续操作。');
 const {previewPrefix}=await import('../server/core/preview-output.js');
 const repeated='请在这里选择安装目录，然后点击按钮确认当前的文件路径。';
 expect(previewPrefix('请先检查，然后保存文件。保存',repeated)).toBe('请先检查，然后保存文件。');
 expect(previewPrefix('原文里本来就这样。这样','原文里本来就这样。')).toBe('原文里本来就这样。');
});

test('实时速度验证，创作、批量与渠道统计使用上游计数并保留平均速度',async({page},info)=>{
  const btn=name=>page.getByRole('button',{name,exact:true});
  const source='实时速度验证，打开界面查看改写进度。';
  const left=page.getByRole('textbox',{name:'原文',exact:true});
  await left.fill(source);
  await left.press('Control+Enter');
  const live=page.locator('.target .pane-heading .output-speed');
  await expect(live).toHaveText(/^[1-9][\d.]* tok\/s$/);
  await page.screenshot({path:info.outputPath('rate-live.png')});
  await expect(page.locator('.revision-bar .output-speed')).toHaveText(/^平均 [\d.]+ tok\/s$/);
  await expect(page.locator('.revision-bar .output-speed')).toHaveAttribute('title',/20 token/);
  await expect(live).toHaveCount(0);
  await btn('渠道管理').click();
  await expect(page.locator('.figures .output-speed')).toContainText('tok/s');
  await expect(page.locator('.load-info .output-speed').first()).toContainText('tok/s');
  await btn('批量改写').click();
  await page.getByLabel('批量选择文件').setInputFiles(['甲','乙'].map(name=>({name:name+'.md',mimeType:'text/markdown',buffer:Buffer.from(source)})));
  await page.getByRole('button',{name:/开始批量/}).click();
  await expect(page.locator('.queue-head .output-speed')).toHaveText(/^[1-9][\d.]* tok\/s$/);
  await expect(page.locator('.queue-head')).toContainText('本篇执行 1 路');
  await expect(page.locator('.queue article').last()).toContainText('等待改写');
  await page.screenshot({path:info.outputPath('rate-batch.png')});
  await expect(page.locator('.queue-head')).toContainText('已完成 2 / 2');
  await expect(page.locator('.queue article .output-speed')).toHaveCount(2);
  await expect(page.locator('.queue article .output-speed').last()).toHaveAttribute('title',/20 token/);
  await page.setViewportSize({width:360,height:800});
  expect(await page.locator('.page-body').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
});

test('全篇和本段流式改写中自动跟随开关始终可见并可临时暂停',async({page})=>{
 const left=page.getByRole('textbox',{name:'原文'});
 const button=name=>page.getByRole('button',{name,exact:true});
 const control=page.getByRole('button',{name:'自动跟随'});
 await expect(control).toBeVisible();
 await control.click();await expect(control).toHaveAttribute('aria-pressed','false');
 await control.click();await expect(control).toHaveAttribute('aria-pressed','true');
 await left.fill('第一段需要继续改写，确保流式扫描正常进行。\n\n第二段稍后会接着处理，最后还需要回到结尾位置。');
 await left.press('Control+Enter');
 const pause=page.getByRole('button',{name:'暂停跟随'});
 await expect(pause).toBeVisible();
 await expect(page.locator('.target .pane-heading .output-speed')).toContainText(/约 [\d.]+ tok\/s/);
 await pause.click();
 await expect(page.getByRole('button',{name:'跟随改写'})).toHaveAttribute('aria-pressed','false');
 await page.getByRole('button',{name:'跟随改写'}).click();
 await expect(page.getByRole('button',{name:'暂停跟随'})).toHaveAttribute('aria-pressed','true');
 await expect(page.getByText('V2',{exact:true})).toBeVisible();
 await button('净稿').click();
 await expect(control).toHaveAttribute('aria-pressed','true');
 const right=page.getByRole('textbox',{name:'改写结果'});
 const before=await right.inputValue();
 await right.evaluate(el=>{
   el.focus();
   el.setSelectionRange(0,el.value.indexOf('\n'));
   el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
 });
 await button('重写本段').click({timeout:3000});
 await expect(right).toHaveValue('第一段需\n\n第二段稍后会接着处理，最后还需要回到结尾位置。');
 await expect(page.locator('.target .pane-heading .output-speed')).toContainText(/约 [\d.]+ tok\/s/);
 await pause.click({timeout:2000});
 await expect(button('跟随改写')).toHaveAttribute('aria-pressed','false');
 await button('跟随改写').click({timeout:2000});
 await expect(pause).toHaveAttribute('aria-pressed','true');
 await button('停止重写').click({timeout:2000});
 await expect(right).toHaveValue(before);
 await expect(page.locator('.target .pane-heading .output-speed')).toHaveCount(0);
 await expect(control).toHaveAttribute('aria-pressed','true');
});

test('小窗口登录、初始化与密钥输入完整可见，切换显隐不会提交表单',async({page},testInfo)=>{
  const btn=name=>page.getByRole('button',{name,exact:true});
  for(const path of ['/channels/rewrite/new','/api-docs']){
    await page.goto(origin+path);
    await page.getByLabel('API Key',{exact:true}).fill('example-token-for-ui-check');
    await checkSecretToggle(page,'API Key');
  }
  let setup=false,submissions=0;
  await page.route('**/api/access',r=>r.fulfill({json:{loginRequired:true,setupRequired:setup,authenticated:false,local:false,enabled:false}}));
  await page.route('**/api/access/login',r=>{
    submissions++;
    return r.fulfill({status:401,json:{error:'用户名或密码不正确。'}});
  });
  for(const first of [false,true]){
    setup=first;
    await page.reload();
    const submit=btn(first?'创建管理员并登录':'登录');
    await expect(submit).toBeVisible();
    const sizes=first?[[320,480],[390,667],[524,516],[667,375]]:[[320,480],[524,516],[667,375],[568,320]];
    for(const [width,height] of sizes){
      await page.setViewportSize({width,height});
      const card=await page.locator('.gate form').boundingBox();
      expect(card.y).toBeGreaterThanOrEqual(0);
      expect(card.y+card.height).toBeLessThanOrEqual(height);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await expect(submit).toBeInViewport({ratio:1});
      if(width===524||width===667)await page.screenshot({path:testInfo.outputPath((first?'setup-':'login-')+width+'.png')});
    }
    if(!first){
      await page.getByLabel('用户名',{exact:true}).fill('editor');
      const field=page.getByLabel('密码',{exact:true});
      await field.fill('test input with more characters than fit in the password field');
      await checkSecretToggle(page,'密码');
      expect(submissions).toBe(0);
      await btn('显示密码').focus();
      await page.keyboard.press('Space');
      await expect(field).toHaveAttribute('type','text');
      await submit.click();
      await expect(page.getByRole('alert')).toContainText('用户名或密码不正确');
      await expect(field).toHaveAttribute('type','password');
      expect(submissions).toBe(1);
    }
  }
  await page.setViewportSize({width:320,height:360});
  const submit=btn('创建管理员并登录');
  await submit.scrollIntoViewIfNeeded();
  await expect(submit).toBeInViewport({ratio:1});
  await page.evaluate(()=>window.scrollTo(0,0));
  await expect(page.getByRole('heading',{name:'创建管理员'})).toBeInViewport({ratio:1});
});

test('API 文档旧密钥需要原值和密码，禁止自动复制时可临时手动复制',async({page},info)=>{
  const btn=name=>page.getByRole('button',{name,exact:true});
  const field=name=>page.getByLabel(name,{exact:true});
  const fakeKey='temporary-demo-key';
  await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:undefined}));
  await page.route('**/api/access',route=>route.fulfill({json:{local:true,enabled:true,authenticated:true,loginRequired:true}}));
  await page.route('**/openapi.json',async route=>{
    const spec=await (await route.fetch()).json();
    for(const methods of Object.values(spec.paths))for(const op of Object.values(methods))op.security=[{bearerApiKey:[]}];
    await route.fulfill({json:spec});
  });
  let copies=0;
  await page.route('**/api/access/auth',route=>{
    if(route.request().method()==='GET')return route.fulfill({json:{enabled:true,apiMode:'account',apiKeyCopyable:false}});
    const body=route.request().postDataJSON();
    if(body.action==='copy'&&body.currentPassword==='demo-password'&&body.existingKey===fakeKey){
      copies++;
      return route.fulfill({json:{apiKey:fakeKey}});
    }
    return route.fulfill({status:401,json:{error:'验证失败'}});
  });
  await page.goto(origin+'/api-docs/batch');
  await btn('复制 API Key').click();
  await expect(btn('验证并复制')).toBeDisabled();
  await expect(page.getByRole('dialog')).toContainText('旧版仅保存了密钥校验值');
  await page.screenshot({path:info.outputPath('key-copy-dialog.png')});
  await field('原 API Key').fill(fakeKey);
  await expect(btn('验证并复制')).toBeDisabled();
  await field('登录密码').fill('demo-password');
  await btn('验证并复制').click();
  await expect(field('手动复制 API Key')).toHaveValue(fakeKey);
  await btn('完成').click();
  await expect(field('手动复制 API Key')).toHaveCount(0);
  await btn('复制 API Key').click();
  await expect(field('原 API Key')).toHaveCount(0);
  await expect(field('登录密码')).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(origin+'/api-docs/batch');
  expect(copies).toBe(1);
});

test('无桌面首次初始化需要服务器初始化码，输入一致的密码后创建管理员',async({page},testInfo)=>{
  let created=false;
  await page.route('**/api/access',route=>route.fulfill({json:{
    loginRequired:true,setupRequired:!created,authenticated:created,local:created,enabled:true
  }}));
  await page.route('**/api/access/setup',route=>{
    const body=route.request().postDataJSON();
    created=body.setupCode==='setup for tests only'&&body.username==='admin'&&body.password==='test-password';
    return route.fulfill(created?{json:{apiMode:'account',apiKeyCopyable:true,enabled:true}}:{status:401,json:{error:'初始化码不正确。'}});
  });
  await page.setViewportSize({width:390,height:810});
  await page.reload();
  await expect(page.getByRole('heading',{name:'创建管理员'})).toBeVisible();
  await page.screenshot({path:testInfo.outputPath('setup.png')});
  await page.getByLabel('初始化码',{exact:true}).fill('setup for tests only');
  await page.getByLabel('用户名',{exact:true}).fill('admin');
  await page.getByLabel('密码',{exact:true}).fill('test-password');
  await page.getByLabel('确认密码',{exact:true}).fill('not-matching');
  for(const field of ['初始化码','密码','确认密码'])await checkSecretToggle(page,field);
  await page.getByRole('button',{name:'创建管理员并登录'}).click();
  await expect(page.getByRole('alert')).toContainText('密码不一致');
  await page.getByLabel('确认密码',{exact:true}).fill('test-password');
  await page.getByRole('button',{name:'创建管理员并登录'}).click();
  await expect(page.getByRole('button',{name:'复制 API Key',exact:true})).toBeVisible();
  await expect(page.getByLabel('新 API Key',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'进入工作台'}).click();
  await expect(page.getByRole('button',{name:'渠道管理'})).toBeVisible();
});

test('登录与安全能创建管理员、改名、改密、重置密钥、退出、关闭并重启鉴权',async({page,browser,request},testInfo)=>{
  test.setTimeout(45000);
  const btn=(name,p=page)=>p.getByRole('button',{name,exact:true});
  const input=(name,p=page)=>p.getByLabel(name,{exact:true});
  const toggle=page.getByRole('switch',{name:'登录鉴权'});
  const security=async()=>{await btn('设置').click();await btn('登录与安全').click();};
  const password='test-account-2026',nextPassword='another test password';
  // 只使用隔离页面中的模拟剪贴板，避免改动用户系统剪贴板。
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.testCopy=text;}}}));
  const copy=async(pass,wrongFirst=false)=>{
    await page.evaluate(()=>{window.testCopy='';});
    await btn('复制 API Key').click();
    const dialog=page.getByRole('dialog',{name:'复制 API Key'});
    await expect(dialog).toBeVisible();
    await expect(input('登录密码')).toHaveValue('');
    if(wrongFirst){
      await input('登录密码').fill('incorrect password');
      await btn('验证并复制').click();
      await expect(dialog.getByRole('alert')).toContainText('密码不正确');
      expect(await page.evaluate(()=>window.testCopy)).toBe('');
      await expect(input('登录密码')).toHaveValue('');
    }
    await input('登录密码').fill(pass);
    await btn('验证并复制').click();
    await expect(dialog).toHaveCount(0);
    return page.evaluate(()=>window.testCopy);
  };
  const login=async(p,user,pass)=>{
    await input('用户名',p).fill(user);
    await input('密码',p).fill(pass);
    await btn('登录',p).click();
  };
  await security();
  await toggle.click();
  await expect(btn('创建并开启登录')).toBeVisible();
  await page.screenshot({path:testInfo.outputPath('account.png')});
  await input('用户名').fill('editor');
  await input('密码').fill(password);
  await input('确认密码').fill(password);
  await checkSecretToggle(page,'密码');
  await checkSecretToggle(page,'确认密码');
  await btn('创建并开启登录').click();
  await expect(toggle).toHaveAttribute('aria-checked','true');
  await expect(input('新 API Key')).toHaveCount(0);
  const key=await copy(password,true);
  expect(key.length).toBeGreaterThanOrEqual(32);
  const models=k=>request.get(origin+'/v1/models',{headers:k?{authorization:'Bearer '+k}:{}});
  expect((await models()).status()).toBe(401);
  expect((await models(key)).status()).toBe(200);
  for(const width of [1440,390,320]){
    await page.setViewportSize({width,height:900});
    expect(await page.locator('.page-body').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    if(width!==390)await page.screenshot({path:testInfo.outputPath('account-'+width+'.png')});
  }
  await page.setViewportSize({width:1340,height:840});
  const other=await browser.newPage();
  try{
    await other.goto(origin+'/channels/general');
    await expect(btn('渠道管理',other)).toHaveCount(0);
    await expect(btn('登录',other)).toBeVisible();
    await other.screenshot({path:testInfo.outputPath('login.png')});
    await login(other,'editor',password);
    await expect(btn('渠道管理',other)).toBeVisible();
    await expect(btn('通用渠道',other)).toHaveAttribute('aria-pressed','true');
    await expect(other).toHaveURL(origin+'/channels/general');
    await btn('修改账号').click();
    await input('用户名').fill('new-editor');
    await input('当前密码').fill(password);
    await btn('保存修改').click();
    await expect(page.getByText('new-editor',{exact:true})).toBeVisible();
    await other.reload();
    await expect(btn('登录',other)).toBeVisible();
    await login(other,'new-editor',password);
    await expect(btn('渠道管理',other)).toBeVisible();
    await btn('修改账号').click();
    await input('当前密码').fill(password);
    await input('新密码').fill(nextPassword);
    await input('确认新密码').fill(nextPassword);
    for(const field of ['当前密码','新密码','确认新密码'])await checkSecretToggle(page,field);
    await btn('保存修改').click();
    await expect(btn('修改账号')).toBeVisible();
    expect(await copy(nextPassword)).toBe(key);
    await other.reload();
    await login(other,'new-editor',password);
    await expect(other.getByRole('alert')).toContainText('用户名或密码不正确');
  }finally{await other.close();}
  await btn('重置 API Key').click();
  await input('当前密码').fill(nextPassword);
  await btn('确认重置 API Key').click();
  const fresh=await copy(nextPassword);
  expect(fresh).not.toBe(key);
  expect(fresh.length).toBeGreaterThanOrEqual(32);
  expect((await models(key)).status()).toBe(401);
  expect((await models(fresh)).status()).toBe(200);
  await btn('API 文档').click();
  await expect(input('API Key')).toHaveValue('');
  await page.locator('.endpoint-link').filter({hasText:'聊天补全'}).click();
  expect(await copy(nextPassword)).toBe(fresh);
  await expect(input('API Key')).toHaveValue('');
  await expect(page.locator('.code-sample pre')).not.toContainText(fresh);
  expect(await page.evaluate(k=>JSON.stringify(localStorage).includes(k)||JSON.stringify(sessionStorage).includes(k),fresh)).toBe(false);
  await security();
  await btn('局域网访问').click();
  await expect(page.getByText('已启用登录鉴权',{exact:true})).toBeVisible();
  const share=page.getByRole('switch',{name:'允许局域网访问'});
  await expect(share).toHaveAttribute('aria-checked','false');
  await expect(input('监听网卡')).toBeVisible();
  await expect(btn('重置访问码')).toHaveCount(0);
  await expect(btn('生成 API Key')).toHaveCount(0);
  await expect(input('当前工作台地址')).toHaveValue(origin+'/');
  await btn('管理账号和 API Key').click();
  await expect(input('新 API Key')).toHaveCount(0);
  await btn('退出登录').click();
  await expect(btn('登录')).toBeVisible();
  await login(page,'new-editor',nextPassword);
  await expect(btn('渠道管理')).toBeVisible();
  await expect(page).toHaveURL(origin+'/settings/security');
  for(const enable of [false,true,false]){
    if(!await toggle.count())await security();
    await toggle.click();
    await input('当前密码').fill(nextPassword);
    await btn(enable?'开启登录鉴权':'关闭登录鉴权').click();
    if(enable)await expect(toggle).toHaveAttribute('aria-checked','true');
    else {
      await expect(toggle).toHaveAttribute('aria-checked','false');
      await expect(btn('登录与安全')).toHaveAttribute('aria-pressed','true');
    }
    expect((await models()).status()).toBe(enable?401:200);
  }
});
