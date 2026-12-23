import test from 'node:test';
import assert from 'node:assert/strict';
import { writingOptions, writingInstructions } from '../shared/writing-options.js';
import { formatRules, resetFormatRules } from '../shared/format-options.js';
import { resolveWritingType } from '../server/core/genre.js';
import { segmentMessages } from '../server/core/segment-rewrite.js';

test('未选偏好时不额外发送指令，未知值不进入模型消息',()=>{
  const values=writingOptions({article:{tone:'其他指令'},novel:{pace:'其他指令'}});
  assert.deepEqual(values,writingOptions());
  for(const type of ['article','novel','tutorial','html']){
    const extra=writingInstructions(type,values,' ');
    assert.deepEqual(segmentMessages('原文',extra),[{role:'user',content:'原文'}]);
  }
});

test('只附加当前类型的偏好，手填要求独立保留',()=>{
  const options=writingOptions({article:{tone:'formal',wording:'simple'},novel:{pace:'brisk',dialogue:'spoken'}});
  const article=writingInstructions('article',options,'保留标题');
  const novel=writingInstructions('novel',options,'保留人名');
  assert.match(article,/正式.*\n.*技术数据.*\n保留标题/);
  assert.doesNotMatch(article,/人物|对白/);
  assert.match(novel,/收紧叙事节奏.*\n.*对白.*\n保留人名/);
  assert.doesNotMatch(novel,/正式|技术数据/);
  for(const type of ['tutorial','html'])assert.equal(writingInstructions(type,options,'保留段落'),'保留段落');
});

test('手动类型优先于自动检测，显式文件格式优先于类型',()=>{
  const html='<article>原文</article>';
  assert.equal(resolveWritingType(html,'auto','auto'),'html');
  assert.equal(resolveWritingType(html,'novel','auto'),'novel');
  assert.equal(resolveWritingType(html,'novel','text'),'article');
  assert.equal(resolveWritingType(html,'novel','markdown'),'tutorial');
  assert.equal(resolveWritingType('“这是小说里的对话。”','auto','auto'),'novel');
  assert.equal(resolveWritingType('## 标题\n\n![图](a.jpg)','auto','auto'),'tutorial');
});

test('恢复 Markdown 和 HTML 预设只影响当前规则组',()=>{
  const rules=formatRules({h3:false,inline:true,htmlHeadings:true,htmlComments:false});
  resetFormatRules(rules,'markdown');
  assert.deepEqual(rules,formatRules({htmlHeadings:true,htmlComments:false}));
  rules.bold=true;
  resetFormatRules(rules,'html');
  assert.deepEqual(rules,formatRules({bold:true}));
});
