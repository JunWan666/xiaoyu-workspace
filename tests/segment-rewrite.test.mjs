import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rewriteMarkdown } from '../server/core/markdown.js';
import { segmentMessages, rewriteSegment, splitRewriteText } from '../server/core/segment-rewrite.js';
import { isRewriteChannel, segmentLevels } from '../shared/rewrite.js';
import { chatStream } from '../server/core/llm.js';
import {previewPrefix} from '../server/core/preview-output.js';

async function rewrite(text,generate,strength=5,options={}) {
  let output='';
  const result=await rewriteMarkdown(text,{segmented:{strength},generate,emit:t=>output+=t,progress(){},...options});
  assert.equal(output,result.full);
  return result;
}

test('按渠道用途选择逐段模式，无附加要求时只发一条正文消息',()=>{
  assert.equal(isRewriteChannel({purpose:'rewrite',model:'custom',baseUrl:'https://example.org/v1'}),true);
  assert.equal(isRewriteChannel({purpose:'general',model:'rewrite'}),false);
  assert.equal(isRewriteChannel({model:'rewrite',baseUrl:'http://localhost:8080/v1'}),false);
  assert.deepEqual(segmentMessages('测试',''),[{role:'user',content:'测试'}]);
  assert.equal(segmentMessages('测试','保持语气')[0].content,'保持语气');
});

test('逐段改写按标点与 80 字边界拆分，并原样拼回',()=>{
  const source='第一句需要完整处理，第二句也需要单独改写。短句。'+ '长'.repeat(170);
  const pieces=splitRewriteText(source);
  assert.equal(pieces.join(''),source);
  assert.ok(pieces.every(piece=>piece.length<=80));
  assert.equal(pieces[0],'第一句需要完整处理，第二句也需要单独改写。');
  assert.equal(pieces[1],'短句。');
  assert.equal(pieces.slice(-3).map(piece=>piece.length).join(','),'80,80,10');
});

test('逐段改写提示词和强度安全回退开关可独立工作',async()=>{
  const source='我过去总是担心这种事情会发生，也不知道应该如何确认问题已经解决。';
  const candidate='当时一直觉得每一步都很难理解，心里也没有任何把握。';
  for(const [fixedPrompt,safeFallback,expected] of [[true,true,source],[false,false,candidate]]){
    let request;
    const row=await rewriteSegment({body:source},{strength:5,fixedPrompt,safeFallback,
      generate:async(content,system)=>{request={content,system};return candidate;},validate:()=>''});
    assert.equal(request.content,source);
    assert.equal(Boolean(request.system),fixedPrompt);
    assert.equal(row.line,expected);
    assert.equal(Boolean(row.limited),safeFallback);
  }
});

test('逐段模式 10 档采样参数随流式请求发送',async t=>{
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;});
  let request;
  globalThis.fetch=async(_url,options)=>{
    request=JSON.parse(options.body);
    return new Response('data: {"choices":[{"delta":{"content":"完成"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n',{headers:{'content-type':'text/event-stream'}});
  };
  const result=await chatStream({baseUrl:'http://127.0.0.1:8080/v1',model:'rewrite'},
    [{role:'user',content:'待改写内容'}],()=>{},undefined,{sampling:segmentLevels[4]});
  assert.equal(result,'完成');
  assert.equal(request.top_p,.95);
  assert.equal(request.top_k,40);
  assert.equal(request.min_p,.1);
  assert.equal(request.typical_p,.85);
  assert.equal(request.repeat_penalty,1.1);
  assert.equal(request.repeat_last_n,128);
  assert.equal(request.presence_penalty,.15);
  assert.equal(request.frequency_penalty,.15);
  assert.equal(request.max_tokens,350);
});

test('本地逐段改写不合并正文，流式预览还原标记，引用、代码和非中文保持原样',async()=>{
  const text=['# 教程','请在这里打开[帮助页面](private.url)查看文件，别忘了阅读安装说明。','![插图](a.png)','> 请保持这个示例。','~~~','echo hello','~~~','untranslated','这是第二个段落，原文有一个〔1〕编号。'].join('\r\n');
  const calls=[],views=[];
  const result=await rewrite(text,async(body,system,onDelta)=>{
    assert.doesNotMatch(body,/private|echo|\n/);
    assert.equal(system,'');
    calls.push(body);
    const out=body.replace('这里','此处');
    onDelta(out);
    return out;
  },5,{outlineFirst:true,concurrency:4,preview:({partial})=>views.push(partial)});
  assert.equal(calls.length,2);
  assert.equal(result.full,text.replace('这里','此处'));
  assert.equal(result.localStats.skipped,1);
  assert.match(views[0],/private\.url/);
  assert.equal(result.outline,null);
});

test('逐段模式严格限制范围，端口错误、链接损坏和步骤丢失能逐个复核',async()=>{
  const s='未选中部分。\n打开目录，使用端口 8080 访问这个页面。\n请看[完整手册](secret.md)中的示意图，再把运行结果保存下来。\n选择输出目录，点击保存并重启程序。\n保留结尾。';
  const v=await rewrite(s,async body=>{
    assert.doesNotMatch(body,/未选中|结尾|secret/);
    return body.replace('8080','5000').replace('〔1〕','').replace('选择输出目录','在输出目录处');
  },5,{reportRanges:[{start:s.indexOf('打开'),end:s.indexOf('保留结尾')}]});
  assert.equal(v.full,s);
  assert.deepEqual(v.retained,[1,2,3]);
  assert.equal(v.fallbackDetails[1].candidates.length,0);
  assert.equal(v.fallbackDetails[0].candidates[0].text.includes('5000'),true);
});

test('低档自动保留过大变化，高档从原文再生成，校验失败不会覆盖首轮',async()=>{
  const s='打开这个页面以后，先选择本地文件并确认内容，然后点击保存。';
  const changed=s.replace('打开这个页面以后','进入页面后');
  const v=await rewrite(s,async()=>changed,1);
  assert.equal(v.full,s);
  assert.deepEqual(v.localStats.limited,[1]);
  assert.equal(v.retained.length,0);
  for(const wrong of [true,false]){
    let count=0;
    const out=await rewrite(s,async(body,sys)=>{
      count++;
      assert.equal(body,s);
      return sys ? wrong ? changed+'改成9080端口。' : changed : s;
    },10);
    assert.equal(out.full,wrong?s:changed);
    assert.equal(count,2);
  }
});

test('单段扩写失控或达到模型长度限制时只退回本段，后续继续，取消和连接错误仍须中止',async()=>{
  const text='第一段内容保持原文。\n第二段内容保持原文。\n第三段的内容可以正常改写。';
  const r=await rewrite(text,async(body,sys,delta,stage,batch,partSignal)=>{
    if(body.startsWith('第一')){
      delta('额外的回答。'.repeat(80));
      assert.equal(partSignal.aborted,true);
      partSignal.throwIfAborted();
    }
    if(body.startsWith('第二'))throw Object.assign(Error('长度限制'),{code:'MODEL_LENGTH'});
    return body.replace('正常','继续');
  });
  assert.deepEqual(r.retained,[1,2]);
  assert.equal(r.full,text.replace('正常','继续'));
  await assert.rejects(rewrite(text,async()=>{throw Error('连接失败');}),/连接失败/);
  const stop=new AbortController();
  await assert.rejects(rewrite(text,async()=>{stop.abort();throw Object.assign(Error('长度限制'),{code:'MODEL_LENGTH'});},5,{signal:stop.signal}),{name:'AbortError'});
});

test('逐段模式跳过独立示例标签，保留段落坐标、空行和代码，正常改写完整句子',async()=>{
  const source='示例：\n\n~~~\nserver {}\n~~~\n\n**参数说明**：\n\n这里是示例：打开页面查看帮助。';
  const calls=[];
  const r=await rewrite(source,async body=>{
    calls.push(body);
    return body.replace('这里','此处');
  },5,{format:'markdown',concurrency:4});
  assert.deepEqual(calls,['这里是示例：打开页面查看帮助。']);
  assert.equal(r.full,source.replace('这里','此处'));
  assert.equal(r.localStats.labels,2);
  assert.equal(r.localStats.skipped,0);
  assert.deepEqual(r.retained,[]);
  assert.equal(r.full.slice(...r.unitRanges[0].output),'示例：');
});

test('逐段模式遇到跨分片循环及时取消本段，预览、候选和落盘正文不带循环',async()=>{
  const first='先看看这一节里的配置方法，然后再根据自己的情况选择合适的参数。';
  const second='下一段原来的句子，仍然需要保留。';
  const views=[];
  let calls=0;
  const r=await rewrite(first+'\n'+second,async(body,sys,delta,stage,batch,partSignal)=>{
    calls++;
    if(body===second)return second.replace('原来的','改好的');
    for(let n=0;n<40;n++){
      delta('示');
      delta('例： ');
      if(partSignal.aborted){
        assert.ok(n<=3);
        partSignal.throwIfAborted();
      }
    }
    assert.fail('未提前中止重复内容');
  },10,{concurrency:4,preview:({partial})=>views.push(partial)});
  assert.equal(calls,2);
  assert.equal(r.full,first+'\n'+second.replace('原来的','改好的'));
  assert.deepEqual(r.retained,[1]);
  assert.match(r.fallbackDetails[0].reason,/连续重复/);
  assert.deepEqual(r.fallbackDetails[0].candidates,[]);
  assert.ok(views.every(t=>!t.includes('示例： 示例：')));
});

test('选中长段的逐句流式预览累计保留段内前文',async()=>{
  const source='段落前文保留。第一处可改写内容需要达到单句长度。第二处内容继续处理，并确认段尾结构。';
  const start=source.indexOf('第一处'),end=source.length,views=[];
  const result=await rewrite(source,async(body,_system,delta)=>{
    const text=body.replace('可改写','可以编辑').replace('继续处理','接着处理');
    delta(text);return text;
  },5,{segmented:{strength:5},selection:{start,end},previewFromStart:true,
    preview:({partial})=>views.push(partial.slice(start)),});
  const expected=source.replace('可改写','可以编辑').replace('继续处理','接着处理');
  assert.equal(result.full.slice(start),expected.slice(start));
  assert.ok(views.some(value=>value.includes('可以编辑')));
  assert.ok(views.some(value=>value.includes('接着处理')));
});

test('跨分片重复不刷屏，预览保留首份与后续新句，成稿仍走原有校验',async()=>{
  const original='先在安装页面检查设置，把文件保存一下，然后再核对结果。';
  const first='请先检查设置，然后保存文件。';
  const duplicate=first+'保存文件。之后核对结果。';
  assert.equal(previewPrefix(first+'保存',original),first);
  assert.equal(previewPrefix(first+'保存 文件。',original),first);
  assert.equal(previewPrefix(duplicate,original),first+'之后核对结果。');
  assert.equal(previewPrefix(first+'保存到桌面。',original),first+'保存到桌面。');
  assert.equal(previewPrefix('慢慢来，慢慢来，先别急。','慢慢来，慢慢来，别着急。'),'慢慢来，慢慢来，先别急。');
  const frames=[];
  const result=await rewrite(original,async(body,sys,delta)=>{
    for(const piece of [first,'保存','文件。','之后核对结果。'])delta(piece);
    return duplicate;
  },5,{previewInterval:0,preview:frame=>frames.push(frame),segmented:{strength:5,safeFallback:false}});
  assert.deepEqual(frames.map(f=>f.partial),[first,first+'之后核对结果。']);
  assert.ok(frames.every(frame=>frame.tailStart===original.length));
  assert.equal(result.full,original);
  assert.match(result.fallbackDetails[0].reason,/保存或重启步骤/);
  assert.equal(result.fallbackDetails[0].candidates[0].text,duplicate);
});

test('逐段模式对整块循环、无增量返回和忽略取消的生成器都保留原文，原有重复允许通过',async()=>{
  const source='打开编辑页面，把需要保存的文件放在这个位置。';
  for(const mode of ['chunk','final','ignored']){
    const r=await rewrite(source,async(body,sys,delta)=>{
      const loop='这样就可以了。'.repeat(4);
      if(mode!=='final')delta(loop);
      return mode==='ignored'?body:loop;
    },5,{preview:()=>assert.fail('不得预览已检测到的循环')});
    assert.match(r.fallbackDetails[0].reason,/连续重复/);
    assert.equal(r.full,source);
  }
  const text='他连着喊了几声：“快走！快走！快走！快走！”';
  const result=await rewrite(text,async(body,sys,delta)=>{delta(body);return body;});
  assert.equal(result.full,text);
  assert.deepEqual(result.retained,[]);
});
