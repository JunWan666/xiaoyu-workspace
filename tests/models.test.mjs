import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rewriteMarkdown} from '../server/core/markdown.js';

test('HTML 只改写正文，禁止新增标签，禁止改写脚本、标题和代码',async()=>{
  const text='<!doctype html><html><body><h1>标题</h1><script>函数()</script><p data-v="原文">原来的句子。<strong>这是第二句。</strong>正文&amp;字符</p><code>不能改</code></body></html>';
  const got=[];
  const result=await rewriteMarkdown(text,{html:true,emit(){},progress(){},generate:async s=>{
    got.push(s);
    return s.includes('第二句')?'<i>新增</i>':s.replace('原来','之前');
  }});
  assert.deepEqual(got,['原来的句子。','这是第二句。','正文&amp;字符']);
  assert.equal(result.full,text.replace('原来的句子','之前的句子'));
  assert.deepEqual(result.retained,[2]);
});
test('改写渠道多路生成乱序完成时按源顺序发布，选区外保留',async()=>{
  let current=0,max=0,full='';
  const text='不发送\n第一段原文，只需局部改写。\n第二段原文，只需局部改写。\n结尾保留';
  const v=await rewriteMarkdown(text,{segmented:{strength:5},concurrency:2,selection:{start:text.indexOf('第一'),end:text.indexOf('结尾')},
    progress(){},emit:s=>full+=s,generate:async body=>{
      current++;max=Math.max(current,max);
      await new Promise(resolve=>setTimeout(resolve,body.includes('第一')?30:1));
      current--;
      return body.replace('原文','正文');
    }});
  assert.equal(max,2);
  assert.equal(full,text.replaceAll('原文','正文'));
  assert.equal(full,v.full);
});
