import {test} from 'node:test';
import assert from 'node:assert/strict';
import {formatRules,markdownGroups,htmlGroups} from '../shared/format-options.js';
import {rewriteMarkdown} from '../server/core/markdown.js';

async function run(text,format,values,replace=s=>s.replaceAll('样本甲','样本乙'),scope={}){
  let output='';
  const calls=[];
  const result=await rewriteMarkdown(text,{format,html:format==='html',rules:formatRules(values),
    generate:async body=>{calls.push(body);return replace(body);},emit:s=>{output+=s;},progress(){},...scope});
  assert.equal(output,result.full);
  return {result,input:calls.join('\n')};
}

const md={
  ...Object.fromEntries(Array.from({length:6},(_,i)=>['h'+(i+1),'#'.repeat(i+1)+' 样本甲标题'])),
  code:'~~~text\n样本甲代码\n~~~',
  links:'阅读[样本甲链接](https://example.org/x)了解详细内容。',
  images:'配图![样本甲图片](photo.png)请见下方。',
  autolinks:'详细说明可见 <https://example.org/docs> 。',
  tables:'| 名称 | 描述 |\n| --- | --- |\n| 样本甲 | 原始数据 |',
  quotes:'> 样本甲引用内容。',
  lists:'1. 样本甲普通列表。',
  tasks:'- [x] 样本甲任务列表。',
  breaks:'---',
  footnotes:'正文注明[^1]。\n\n[^1]: 样本甲脚注内容。',
  htmlBlocks:'<div>样本甲内容</div>',
  yaml:'---\ntitle: 样本甲标题\n---',
  formula:'正文里有 $样本甲+x$ 。',
};
test('配置覆盖 19 个 Markdown 和 10 个 HTML 项，预设保留独立列表选项',()=>{
  assert.deepEqual(markdownGroups.flatMap(([,rows])=>rows.map(([k])=>k)).sort(),Object.keys(md).sort());
  assert.equal(htmlGroups.flatMap(([,rows])=>rows).length,10);
  assert.equal(formatRules().tasks,true);
  assert.equal(formatRules().lists,false);
  assert.equal(formatRules().quotes,false);
});
for(const [key,sample] of Object.entries(md)){
  test('Markdown 保护开关实际控制模型输入和回填 · '+key,async()=>{
    const text=sample+'\r\n\r\n正常正文保留在最后。';
    const needle=key==='breaks'?'---':key==='autolinks'?'https://example.org/docs':'样本甲';
    const replace=s=>s.replaceAll('样本甲','样本乙').replaceAll('https://example.org/docs','https://example.org/help').replaceAll('---','***');
    const locked=await run(text,'markdown',{[key]:true},replace);
    assert.ok(!locked.input.includes(needle),locked.input);
    assert.equal(locked.result.full,text);
    const unlocked=await run(text,'markdown',{[key]:false},replace);
    assert.ok(unlocked.input.includes(needle),unlocked.input);
    assert.equal(unlocked.result.full,['tables','yaml'].includes(key)?text.replace('样本甲','样本乙'):replace(text),JSON.stringify(unlocked.result.fallbackDetails));
  });
}
const html={
 htmlHeadings:'<h2>样本甲</h2>',htmlTables:'<table><tr><td>样本甲</td></tr></table>',
 htmlLinks:'<a href="a.html">样本甲</a>',htmlImages:'<img src="test.png" alt="样本甲">',
 htmlCode:'<code>样本甲</code>',htmlScriptStyle:'<style>/* 样本甲 */</style>',
 htmlMetadata:'<head><title>样本甲</title></head>',htmlVectorMath:'<svg><text>样本甲</text></svg>',
 htmlMedia:'<video src="demo.mp4">样本甲</video>',htmlComments:'<!-- 样本甲 -->',
};
for(const [key,sample]of Object.entries(html)){
 test('HTML 保护开关控制文字且标签不变 · '+key,async()=>{
   const text=sample+'<p>其他文字</p>';
   const locked=await run(text,'html',{[key]:true});
   assert.ok(!locked.input.includes('样本甲'));assert.equal(locked.result.full,text);
   const free=await run(text,'html',{[key]:false});
   assert.ok(free.input.includes('样本甲'),free.input);
   assert.equal(free.result.full,text.replace('样本甲','样本乙'));
 });
}
test('嵌套普通列表和任务项分别处理，选区及报告不能放宽保护',async()=>{
 const text='- 样本甲项目\n  - [ ] 样本甲任务\n\n> 样本甲引用\n\n样本甲正文';
 const out=await run(text,'markdown',{lists:true,tasks:false,quotes:true},undefined,{reportRanges:[{start:0,end:text.length}]});
 assert.equal(out.result.full,'- 样本甲项目\n  - [ ] 样本乙任务\n\n> 样本甲引用\n\n样本乙正文');
 const part=await run(text,'markdown',{lists:false,tasks:true,quotes:false},undefined,{selection:{start:0,end:text.indexOf('样本甲正文')}});
 assert.equal(part.result.full,'- 样本乙项目\n  - [ ] 样本甲任务\n\n> 样本乙引用\n\n样本甲正文');
});
test('纯文本保留原有符号，选中纯文本时不套用 Markdown 规则',async()=>{
 const text='### 样本甲标题\n\n样本甲正文。';
 const out=await run(text,'text',{h3:true});
 assert.equal(out.result.full,'### 样本乙标题\n\n样本乙正文。');
});
test('改写选择渠道池，禁用和通用渠道均不可代发',async()=>{
 const {selectGroup}=await import('../shared/channels.js');
 const old={id:'qwen',model:'qwen',isDefault:true};
 const segmented={id:'a',model:'rewrite',purpose:'rewrite'};
 assert.equal(selectGroup([old],'rewrite','rewrite'),undefined);
 assert.equal(selectGroup([old,segmented],'rewrite','qwen'),undefined);
 assert.equal(selectGroup([old,segmented],'rewrite','runtime-retired'),undefined);
 assert.equal(selectGroup([old,segmented],'rewrite','rewrite').id,'a');
 assert.equal(selectGroup([old,{...segmented,enabled:false}],'rewrite'),undefined);
 assert.equal(selectGroup([segmented],'general','a'),undefined);
});

test('本地路径含空格、嵌套括号的图片和链接保持原样，独立加粗步骤标题不送出',async()=>{
 const text=['**1.下载安装cpolar**','> 官网地址：https://www.cpolar.com','![屏幕截图](./教程 1/Windows 11 (2).png)','[下载说明](./中文 文件.md)','可以调整的样本甲正文。'].join('\r\n\r\n');
 const got=await run(text,'markdown',{});
 assert.equal(got.input,'可以调整的样本甲正文。');
 assert.equal(got.result.full,text.replace('样本甲','样本乙'));
});
