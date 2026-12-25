import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {adviseSegments,reviewSegments,repairSegments,clarifyInput} from '../server/core/segment-advisor.js';
import {suggestParagraph} from '../server/core/paragraph-review.js';
import {rewriteMarkdown} from '../server/core/markdown.js';
import {formatRules} from '../shared/format-options.js';
import {selectedThinking,thinkingLevels,thinkingPayload} from '../shared/thinking.js';
import {segmentChecks,segmentParams} from '../shared/rewrite.js';
import {meaningIssue,termExpansion} from '../server/core/meaning-checks.js';

const advisor={id:'planner',purpose:'general',model:'deepseek-flash',baseUrl:'http://planner.invalid/v1'};
const rewrite={id:'writer',purpose:'rewrite',model:'rewrite-test',baseUrl:'http://writer.invalid/v1'};
const sample='青木开源了用于分类的**Forest-3B**模型，社区的推理工具**Pine**随后也跟进了适配。';
const second='项目的试用包中并没有低比特量化版本。';
test('通用渠道思考设置按模型映射，默认不添加参数，切换渠道不串用',()=>{
  assert.deepEqual(thinkingLevels(advisor.model),['default','none','low','high','max']);
  assert.deepEqual(thinkingPayload(advisor,'default'),{});
  assert.equal(selectedThinking(advisor,{planner:'none'}),'none');
  assert.equal(selectedThinking(advisor,{other:'high'}),'default');
  assert.deepEqual(thinkingPayload(advisor,'none'),{thinking:{type:'disabled'}});
  for(const value of ['low','high','max']){
    assert.deepEqual(thinkingPayload(advisor,value),{thinking:{type:'enabled'},reasoning_effort:value});
  }
  assert.throws(()=>thinkingPayload(advisor,'unknown'),/思考级别/);
  assert.deepEqual(thinkingPayload({model:'qwen4-35b-a3b'},'none'),{chat_template_kwargs:{enable_thinking:false}});
  assert.deepEqual(thinkingPayload({model:'qwen-plus',baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1'},'enabled'),{enable_thinking:true});
  assert.deepEqual(thinkingPayload({model:'compatible'},'none'),{reasoning_effort:'none'});
});
function reply(content){
  const choice={delta:{content},finish_reason:'stop'};
  return new Response('data: '+JSON.stringify({choices:[choice]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
}

const repairOptions={strength:5,safeFallback:false,checks:{clarify:true,semantic:true}};
const unchangedPlan=bodies=>({summary:{},pieces:bodies.map(text=>[{text}])});

test('缩写跨词误读不能被语义核对的通过结论放行，补改与兜底也要检查，允许正确改述',async()=>{
  const text='实验台重启后完成了第二轮自动改参。';
  const wrong='实验台重启后完成了第二次自动化修改参与度。';
  const fixed='重启实验台后，第二轮参数自动调整就完成了。';
  const keep=['第二轮自动改参'];
  const run=async repair=>{
    const requests=[],checks=[],repairs=[];
    const result=await rewriteMarkdown(text,{
      segmented:repairOptions,planSegments:()=>({summary:{},pieces:[[{text,keep}]]}),
      generate:async (input,_,delta,stage)=>{
        requests.push(input);
        return stage==='direct'?wrong:'重启实验台后，开始第二轮自动修改参选人。';
      },
      reviewSegments:async pairs=>{checks.push(pairs);return new Map();},
      repairSegments:async batch=>{repairs.push(batch);return new Map([[1,repair]]);},
      emit(){},progress(){},
    });
    assert.deepEqual(requests,[text,text.replace('改参','调整参数')]);
    assert.deepEqual(checks[0][0].keep,keep);
    assert.match(checks[0][0].problem,/改参/);
    assert.deepEqual(repairs[0][0].gloss,{from:'改参',to:'调整参数'});
    assert.match(repairs[0][0].retryProblem,/参选/);
    return result;
  };
  const good=await run(fixed);
  assert.equal(good.full,fixed);
  assert.ok(good.unitRanges[0].repaired);
  const bad=await run('重启实验台后，接着自动修改了第二轮的参与度。');
  assert.equal(bad.full,text);
  assert.deepEqual(bad.retained,[1]);
  assert.equal(meaningIssue(text,'重启实验台后，第二次自动调参就完成了。',keep),'');
  assert.equal(meaningIssue(text,'重启实验台后，第二次自动修改参数就完成了。',keep),'');
  assert.equal(termExpansion('请修改参与活动的人员名单。'),undefined);
  assert.equal(meaningIssue('本次活动参与度较高。','本次活动有很多人报名。'),'');
  assert.match(meaningIssue('系统可以自动改签。','系统可以自动修改签名。',['自动改签']),/词义/);
  assert.equal(meaningIssue('请按建议设置自动休眠。','建议配置自动休眠，并非必须。'),'');
});

test('原有检查开关生效，识别速度下限、开源动作和配置要求，允许全半角及空格差异',async()=>{
  const lines=['实测速度基本能稳在200+ tok/s。','缓存命中时可以达到300~350 tok/s。',
    '甲方开源了模型，开源推理工具随后跟进了适配。','官方建议配置为12GB显存。','该线路首班车在08:15出发。'];
  const outputs=['实际运行速度稳定在200tok/s左右。','缓存命中后可达到300～350tok/s。',
    '甲方开源了模型，随后开源了推理工具，完成了适配。','官方要求配备12GB显存。','这条线路的首班车在08：15出发。'];
  const run=async checks=>rewriteMarkdown(lines.join('\n'),{
    segmented:{strength:5,safeFallback:false,checks},planSegments:unchangedPlan,
    generate:async s=>outputs[lines.indexOf(s)],emit(){},progress(){},reviewSegments:async()=>new Map(),
  });
  assert.deepEqual((await run({numbers:true,semantic:true})).retained,[1,3,4]);
  assert.deepEqual((await run({numbers:false,semantic:true})).retained,[3,4]);
  assert.deepEqual((await run({numbers:true,semantic:false})).retained,[1]);
  assert.deepEqual((await run({free:true})).retained,[]);
});

test('先用原文，再消歧补改，仍不合格才由通用渠道兜底。样例限定在改写范围内',async t=>{
  const source='外部信息不能发送。\r\n老师通知学生周末暂时不用返校。\r\n周一请查看[手册](https://hidden.example)再调整参数。\r\n另一处不发送。';
  const ranges=[{start:source.indexOf('老师'),end:source.indexOf('\r\n另一处')}];
  const generated=[],verified=[],received=[],events=[],published=[];
  const accepted='周一先查看[[MD_1]]，然后再调整参数。';
  const fixed='老师告诉学生，周末暂时不用回学校。';
  t.mock.method(globalThis,'fetch',async(_url,options)=>{
    const {messages,thinking}=JSON.parse(options.body);
    assert.deepEqual(thinking,{type:'disabled'});
    assert.match(messages[0].content,/voice/);
    received.push(JSON.parse(messages[1].content));
    return reply(JSON.stringify({repairs:[{id:1,text:fixed}]}));
  });
  const planSegments=bodies=>{
    const plan=unchangedPlan(bodies);
    plan.pieces[0][0].clarifications=[{from:'返校',to:'返回学校'}];
    return plan;
  };
  const result=await rewriteMarkdown(source,{
    segmented:repairOptions,reportRanges:ranges,planSegments,format:'markdown',rules:formatRules(),
    emit:s=>published.push(s),progress:p=>events.push(p.stage),
    generate:async (text,p,delta,stage,n)=>{
      generated.push([text,stage,n]);
      if(n===2)return text.replace('请查看','先查看').replace('再调整','，然后再调整');
      return stage==='direct'?'老师通知学生周末暂时不用返家。':'老师要求学生周末暂时不用回家。';
    },
    reviewSegments:async pairs=>{
      verified.push(pairs);
      return new Map([[1,'返校改成了回家']]);
    },
    repairSegments:(rows,voice)=>repairSegments({...advisor,thinkingLevel:'none'},rows,voice),
  });
  assert.equal(generated.length,3);
  assert.equal(generated[0][0],'老师通知学生周末暂时不用返校。');
  assert.equal(generated[2][0],'老师通知学生周末暂时不用返回学校。');
  assert.equal(verified.length,2);
  assert.equal(received.length,1);
  assert.equal(received[0].repairs.length,1);
  assert.equal(received[0].repairs[0].original,generated[0][0]);
  assert.match(received[0].repairs[0].first,/返家/);
  assert.match(received[0].repairs[0].retry,/回家/);
  assert.match(received[0].repairs[0].retryProblem,/返校/);
  assert.doesNotMatch(JSON.stringify(received),/外部信息|另一处|hidden|手册/);
  assert.deepEqual(received[0].voice,[accepted]);
  assert.equal(result.full,source.replace(generated[0][0],fixed).replace('请查看','先查看').replace('再调整','，然后再调整'));
  assert.equal(result.full,published.join(''));
  assert.deepEqual(result.retained,[]);
  assert.equal(result.unitRanges[0].repaired,true);
  assert.equal(result.full.slice(...result.unitRanges[0].output),fixed);
  assert.deepEqual(result.localStats.assistance.review.repair.accepted,[1]);
  assert.ok(events.indexOf('segment-repair')>events.indexOf('clarify-review'));
});

test('数值失败、原样照抄和占位符丢失逐项兜底。拒绝数字错误、缺号、重复编号和跨行内容',async t=>{
  const lines=['这趟班车在 10 分钟后发车。','今天的天气非常晴朗。','访问[手册](https://hidden.example)了解具体细节。','他推开窗户望向街角。','她把书放在桌子上面。','他看见山脚下的村庄。'];
  const first='这趟班车将在 10 分钟后出发。';
  let calls=0;
  t.mock.method(globalThis,'fetch',async(_url,options)=>{
    const {repairs,voice}=JSON.parse(JSON.parse(options.body).messages.at(-1).content);
    calls++;
    assert.equal(repairs.length,6);
    assert.deepEqual(voice,[]);
    assert.doesNotMatch(JSON.stringify(repairs),/hidden/);
    return reply(JSON.stringify({repairs:[
      {id:'1',text:first},{id:2,text:lines[1]},{id:3,text:'请访问说明了解具体细节。'},
      {id:4,text:'他打开窗户看向街角。'},{id:4,text:'他看了看街角。'},
      {id:5,text:'她把书本放在了桌子上面。\n下一段'},{id:7,text:'不属于当前范围。'},
    ]}));
  });
  const result=await rewriteMarkdown(lines.join('\n'),{
    format:'markdown',rules:formatRules(),segmented:repairOptions,planSegments:unchangedPlan,
    emit(){},progress(){},generate:async text=>text.replace('10','100'),reviewSegments:async()=>new Map(),
    repairSegments:(rows,voice)=>repairSegments(advisor,rows,voice),
  });
  assert.equal(calls,1);
  assert.deepEqual(result.retained,[2,3,4,5,6]);
  assert.equal(result.full,[first,...lines.slice(1)].join('\n'));
});

test('兜底按批隔离错误，不能覆盖数字、取消不能发布、关闭语义核对时不兜底',async()=>{
  const text='操作前需要耐心等待 20 秒。';
  const controller=new AbortController();
  const actions=[];
  const run=(repairSegments,extra={})=>rewriteMarkdown(Array(17).fill(text).join('\n'),{
    segmented:repairOptions,planSegments:unchangedPlan,signal:controller.signal,
    emit:t=>actions.push(t),progress(){},generate:async s=>s.replace('20','2'),
    reviewSegments:async()=>new Map(),repairSegments,...extra,
  });
  const result=await run(async batch=>{
    if(batch.length===16)throw Error('服务繁忙');
    return new Map([[17,'操作之前需要等待 30 秒。']]);
  });
  assert.equal(result.localStats.assistance.review.repair.requests,2);
  assert.equal(result.retained.length,17);
  assert.match(result.fallbackDetails.at(-1).reason,/技术数值/);
  let called=false;
  await run(()=>{called=true;},{segmented:{...repairOptions,checks:{semantic:false,clarify:true}}});
  assert.equal(called,false);
  actions.length=0;
  await assert.rejects(run(()=>{controller.abort();return new Map();}),{name:'AbortError'});
  assert.deepEqual(actions,[]);
});

test('消歧建议只能在指定分句内唯一定位，不能突破字数、格式和数字限制',async t=>{
  const source=['工程师调整了模型参数，随后进行了第二轮改参。','售后说明写着“请走原路返程”。','会后小林把稿件发给了她。','甲'.repeat(77)+'返程。'];
  const changes=[
    {id:2,from:'改参',to:'调整模型参数'},
    {id:1,from:'改参',to:'系统配置'},
    {id:3,from:'返程',to:'回家'},
    {id:4,from:'她',to:'**不可信**'},
    {id:5,from:'返程',to:'返回出发地点'},
    {id:99,from:'甲',to:'其他'},
  ];
  t.mock.method(globalThis,'fetch',async()=>reply(JSON.stringify({cuts:[1],keep:[],clarify:changes})));
  const plan=await adviseSegments(advisor,source,null,{clarify:true});
  assert.deepEqual(plan.summary.clarifications,[{paragraph:2,from:'改参',to:'调整模型参数'}]);
  assert.equal(plan.summary.skippedClarifications,5);
  assert.deepEqual(plan.pieces.map(row=>row.map(p=>p.text).join('')),source);
  assert.equal(clarifyInput('他看见他走了。',[{from:'他',to:'小刘'}]),null);
  assert.equal(clarifyInput('这里需要等待再重启。',[{from:'等待',to:'等待30秒'}]),null);
  assert.equal(clarifyInput('他们发邮件提醒不要重启。',[{from:'不要重启',to:'立即重启'}]),null);
  assert.equal(clarifyInput('请在'+'\x60选项\x60'+'页面退出。',[{from:'选项',to:'界面设置'}]),null);
  assert.equal(clarifyInput('小张遇见其他朋友。',[{from:'小张',to:'小张先生'},{from:'张遇见',to:'张曾遇见'}]),null);
  assert.equal(clarifyInput('显存与内存均有余量。',[{from:'显存',to:'显卡'}]),null);
  assert.equal(clarifyInput('文件需要拆开分别整理。',[{from:'拆开',to:'分层'}]),null);
  const disabled=await adviseSegments(advisor,source,null,{clarify:false});
  assert.equal(disabled.summary.clarifications,undefined);
  assert.equal(disabled.pieces[0][1].clarifications,undefined);
  assert.equal(segmentChecks({free:true,clarify:true},true).clarify,undefined);
  assert.equal(segmentChecks({clarify:true},false).clarify,undefined);
});

test('消歧只改变改写输入，语义核对与偏移使用最初原文，重写本段复用已验证的释义',async t=>{
  const source='不应发送的前文。\r\n老师准备下周组织学生返校，随后请家长查看[说明](https://hidden.example)。\r\n不应发送的后文。';
  const selection={start:source.indexOf('老师'),end:source.indexOf('\r\n不应发送的后文')};
  const calls=[];
  t.mock.method(globalThis,'fetch',async(_url,options)=>{
    const messages=JSON.parse(options.body).messages;
    const content=messages.at(-1).content;
    calls.push(content);
    if(content.startsWith('{"rows"'))return reply(JSON.stringify({cuts:[],keep:['返校'],clarify:[{id:1,from:'返校',to:'返回学校'}]}));
    if(content.startsWith('{"pairs"'))return reply('{"ok":[1],"changed":[]}');
    return reply(content.replace('老师准备','老师计划'));
  });
  const segmented={strength:5,safeFallback:false,checks:{clarify:true,semantic:true}};
  const result=await rewriteMarkdown(source,{
    segmented,selection,format:'markdown',rules:formatRules(),
    planSegments:bodies=>adviseSegments(advisor,bodies,null,segmented.checks),
    reviewSegments:(pairs,clarify)=>reviewSegments(advisor,pairs,null,true,clarify),
    generate:async (body,prompt)=>{calls.push(body);assert.doesNotMatch(prompt,/返校/);return body.replace('老师准备','老师计划');},
    progress(){},emit(){},
  });
  assert.equal(result.full,source.replace('老师准备','老师计划').replace('返校','返回学校'));
  assert.deepEqual(result.unitRanges[0].source,[selection.start,selection.end]);
  assert.equal(calls.length,3);
  assert.match(calls[1],/返回学校/);
  const pair=JSON.parse(calls[2]).pairs[0];
  assert.match(pair.original,/返校/);
  assert.doesNotMatch(pair.original,/返回学校/);
  assert.match(pair.revised,/返回学校/);
  const version={text:result.full,humanize:{genre:'tutorial',format:'markdown',rules:formatRules(),unitRanges:result.unitRanges,
    segmented:{...segmented,assistance:result.localStats.assistance}}};
  await suggestParagraph({text:source},version,{paragraph:1,scope:'body',segmentChecks:{clarify:true}},rewrite,new AbortController().signal);
  assert.match(calls[3],/返回学校/);
  await suggestParagraph({text:source},version,{paragraph:1,scope:'body',segmentChecks:{free:true,clarify:true}},rewrite,new AbortController().signal);
  assert.match(calls[4],/返校/);
  assert.doesNotMatch(JSON.stringify(calls),/不应发送|hidden\.example/);
});

test('只给语义未通过的片段保守补改一轮，无可靠释义时使用原文，保留顺序和原文依据',async()=>{
  const lines=['周五傍晚她从学校返家。','下午需要再次复诊。','小陈把这封信交给了他。','通知说明有三项调整。'];
  const answers=['周五傍晚她回到家中。','下午还需要再次查看病历。','小陈把这封信交给了别人。','通知说明有三处变动。'];
  const generations=[],reviews=[],events=[];
  const result=await rewriteMarkdown(lines.join('\n'),{
    segmented:{strength:5,safeFallback:false,checks:{clarify:true}},concurrency:3,emit(){},progress:p=>events.push(p.stage),
    planSegments:bodies=>({pieces:bodies.map(text=>[{text}]),summary:{}}),
    generate:async (body,_,delta,stage,batch)=>{
      generations.push([stage,batch,body]);
      if(stage==='direct')return answers[batch-1];
      if(batch===4)return answers[3];
      return batch===2?'下午还需要去医院复诊。':'小陈把这封信交给了老李。';
    },
    reviewSegments:async(pairs,clarify)=>{
      reviews.push({pairs,clarify});
      if(clarify)return new Map([[3,{reason:'指代错误',from:'他',to:'小林'}],[2,{reason:'动作错误',from:'复诊',to:'去医院复诊'}],[4,'不确定']]);
      return new Map([[3,'收件人仍不正确']]);
    },
  });
  assert.deepEqual(generations.slice(4),[['recover',2,'下午需要再次去医院复诊。'],['recover',3,'小陈把这封信交给了小林。'],['recover',4,lines[3]]]);
  assert.deepEqual(reviews.map(r=>r.clarify),[true,false]);
  assert.deepEqual(reviews[1].pairs.map(p=>p.original),lines.slice(1,3));
  assert.ok(events.includes('clarify-retry')&&events.includes('clarify-review'));
  assert.equal(result.full,[answers[0],'下午还需要去医院复诊。',lines[2],lines[3]].join('\n'));
  assert.deepEqual(result.retained,[3,4]);
  assert.equal(result.fallbackDetails[0].candidates.length,2);
  assert.equal(result.localStats.assistance.review.retry.accepted,1);
  assert.equal(result.unitRanges[1].clarifications[0].to,'去医院复诊');
});

test('补改使用同一通用渠道复核，复核异常、重复释义和中止都不会误发或误采纳',async t=>{
  const source='这次会上讨论了工作交接的安排。';
  const first='本次上网讨论了工作交接的安排。',second='此次会议上讨论了工作交接安排。';
  const calls=[];
  let mode,controller;
  t.mock.method(globalThis,'fetch',async(_,options)=>{
    const data=JSON.parse(options.body);
    const payload=JSON.parse(data.messages.at(-1).content);
    calls.push(payload);
    if(payload.rows)return reply(JSON.stringify({cuts:[],keep:[],clarify:[{id:1,from:'会上',to:'会议上'}]}));
    if(calls.length===2)return reply(JSON.stringify({ok:[],changed:[{id:1,reason:'开会变成上网',from:'会上',to:mode==='same'?'会议上':'工作会议上'}]}));
    if(mode==='abort')controller.abort();
    if(mode==='broken')return reply('没有完整的结果');
    return reply('{"ok":[1],"changed":[]}');
  });
  const checks={clarify:true,semantic:true};
  const run=state=>{
    mode=state;calls.length=0;controller=new AbortController();
    return rewriteMarkdown(source,{segmented:{strength:5,safeFallback:false,checks},
      signal:controller.signal,progress(){},emit(){},
      planSegments:bodies=>adviseSegments(advisor,bodies,controller.signal,checks),
      reviewSegments:(pairs,clarify)=>reviewSegments(advisor,pairs,controller.signal,true,clarify),
      generate:async(body,prompt,delta,stage)=>stage==='direct'?first:second,
    });
  };
  const success=await run('success');
  assert.equal(success.full,second);
  assert.equal(calls.length,3);
  assert.deepEqual(calls.slice(1).map(x=>x.pairs[0].original),[source,source]);
  assert.deepEqual(calls.slice(1).map(x=>x.pairs[0].tried[0].to),['会议上','工作会议上']);
  const same=await run('same');
  assert.equal(same.full,second);
  assert.equal(calls.length,3);
  assert.deepEqual(calls[2].pairs[0].tried,[]);
  const failed=await run('broken');
  assert.equal(failed.full,source);
  assert.match(failed.localStats.assistance.review.retry.error,/不完整/);
  assert.equal(failed.fallbackDetails[0].candidates.length,2);
  await assert.rejects(run('abort'),{name:'AbortError'});
});

test('数值和语义控制可独立切换，自由改写只采用首轮并保留结构边界',async()=>{
  const lines=['第一条通知要求在 15 天内提交申请。','他在窗边等了一整夜，天快亮时才合上眼睛。','先保存当前文件，再重新启动软件。','请查看[手册](https://hidden.example)了解所有操作步骤。'];
  const answers=['第一条通知要求在 30 天内提交申请。','他睡了。','文件配置完成后请等待软件响应。','所有的操作步骤都在这里。'];
  const run=async prefs=>{
    const checks=segmentChecks(prefs,true);
    const requests=[],reviews=[];
    const result=await rewriteMarkdown(lines.join('\n'),{
      format:'markdown',rules:formatRules(),segmented:{strength:10,safeFallback:checks.free,checks},
      planSegments:bodies=>({pieces:bodies.map(text=>[{text}])}),
      generate:async body=>{requests.push(body);return answers[lines.findIndex(s=>s.slice(0,3)===body.slice(0,3))];},
      reviewSegments:async pairs=>{reviews.push(pairs);return new Map();},
      progress(){},emit(){},
    });
    return {result,requests,reviews};
  };
  assert.deepEqual(segmentChecks(undefined,true),{free:false,numbers:true,semantic:true});
  const numbers=await run({semantic:false});
  assert.deepEqual(numbers.result.retained,[1,2,3,4]);
  assert.equal(numbers.reviews.length,0);
  const semantic=await run({numbers:false});
  assert.deepEqual(semantic.result.retained,[2,3,4]);
  assert.deepEqual(semantic.reviews[0].map(r=>r.id),[1]);
  const free=await run({free:true,semantic:true,numbers:true});
  assert.equal(free.requests.length,4);
  assert.equal(free.reviews.length,0);
  assert.deepEqual(free.result.retained,[4]);
  assert.equal(free.result.full,[...answers.slice(0,3),lines[3]].join('\n'));
});

test('AI 分段保护成对引号、数字和无切点的长句，长摘录不覆盖切点',async t=>{
  const rows=['他说：“这里有问题吗？”她低头检查了半天，没有回答。','先读取原始数据，再保存，最后关闭窗口。','价格是 1,250 元，需要核实。','太长'.repeat(50),'好。'.repeat(60)];
  const keep=['先读取原始数据，再保存','凭空增加','1,250 元','1,250 元'];
  t.mock.method(globalThis,'fetch',async(_url,options)=>{
    const payload=JSON.parse(options.body);
    const {rows:parts}=JSON.parse(payload.messages.at(-1).content);
    assert.deepEqual(parts.map(row=>row.map(([,s])=>s).join('')),rows);
    assert.equal(parts[0][0][1],'他说：“这里有问题吗？”');
    assert.equal(parts[2][0][1],'价格是 1,250 元，');
    return reply(JSON.stringify({cuts:[1,parts[1][0][0]],keep}));
  });
  const {pieces,summary}=await adviseSegments(advisor,rows);
  assert.deepEqual(pieces.map(row=>row.map(p=>p.text).join('')),rows);
  assert.equal(pieces[1].length,2);
  assert.deepEqual(summary.terms,[keep[0],keep[2]]);
  assert.equal(summary.ignored,1);
  assert.equal(summary.oversize,1);
  assert.ok(pieces.flat().every(p=>p.preserve||p.text.length<=80));
});

test('规划和核对均只读实际选区和黄红区，不发送保护内容。只退回含义改变的候选',async t=>{
  const source='前面不发送\n先打开[手册](https://hidden.example)，然后安装 Pine 工具。\n中间不发送\n'+second+'\n结尾不发送';
  const ranges=[{start:source.indexOf('先打开'),end:source.indexOf('\n中间')},{start:source.indexOf(second),end:source.indexOf('\n结尾')}];
  let called=0;
  t.mock.method(globalThis,'fetch',async(_url,options)=>{
    const raw=JSON.parse(options.body).messages.at(-1).content;
    assert.doesNotMatch(raw,/不发送|hidden|手册/);
    called++;
    const {rows,pairs}=JSON.parse(raw);
    if(pairs){
      assert.deepEqual(pairs.map(p=>p.id),[1,2]);
      return reply(JSON.stringify({ok:[1],changed:[{id:2,reason:'将量化规格改成了细化程度'}]}));
    }
    assert.equal(rows.length,2);
    return reply(JSON.stringify({cuts:[],keep:['安装 Pine 工具','低比特量化版本']}));
  });
  const result=await rewriteMarkdown(source,{
    format:'markdown',rules:formatRules(),segmented:{strength:5},reportRanges:ranges,compact:true,
    planSegments:bodies=>adviseSegments(advisor,bodies),progress(){},emit(){},
    reviewSegments:pairs=>reviewSegments(advisor,pairs),
    generate:async body=>body.replace('先打开','先查看').replace('低比特量化版本','细化版的界面'),
  });
  assert.equal(called,2);
  assert.equal(result.full,source.replace('先打开','先查看').replace('安装 Pine 工具','安装Pine工具'));
  assert.deepEqual(result.retained,[2]);
  assert.match(result.fallbackDetails[0].reason,/语义变化.*量化规格/);
  assert.deepEqual(result.localStats.assistance.review,{checked:2,changed:1});
  assert.equal(result.fallbackDetails[0].candidates[0].text,second.replace('低比特量化版本','细化版的界面'));
  assert.equal(result.full.slice(...result.unitRanges[1].output),second);
});

test('全部编号异常或没有可用判断时，不能当作核对通过',async t=>{
  const pairs=[{id:2,original:'原文',revised:'改写稿'}];
  let answer;
  t.mock.method(globalThis,'fetch',async()=>reply(answer));
  for(answer of ['invalid','{"ok":[],"changed":[]}','{"ok":[1,1],"changed":[]}',
    '{"ok":[2],"changed":[]}', '{"ok":[1],"changed":[{"id":1,"reason":"重复编号"}]}',
    '{"ok":[],"changed":[{"id":1,"reason":""}]}']){
    await assert.rejects(reviewSegments(advisor,pairs),/语义核对结果不完整/);
  }
});

test('复核对不连续的原文段号重新编号，缺号和冲突只影响相应片段',async t=>{
  const pairs=[1,2,4,7,10].map(id=>({id,original:'原文'+id,revised:'新稿'+id}));
  t.mock.method(globalThis,'fetch',async(_url,options)=>{
    const payload=JSON.parse(JSON.parse(options.body).messages.at(-1).content);
    assert.deepEqual(payload.pairs.map(p=>p.id),[1,2,3,4,5]);
    return reply(JSON.stringify({ok:['1',3,4,4,50],changed:[{id:'2',reason:'出现新动作'}]}));
  });
  const issues=await reviewSegments(advisor,pairs);
  assert.equal(issues.has(1),false);
  assert.equal(issues.has(4),false);
  assert.equal(issues.get(2),'出现新动作');
  assert.equal(issues.get(7).unverified,true);
  assert.equal(issues.get(10).unverified,true);
});

test('首轮沿用所选档位，数字失败的保守补改沿用原文并只做一次，不再循环',async()=>{
  const text='系统会在调整参数后等待 10 秒再重启。';
  const options={strength:10,safeFallback:true,checks:{clarify:true,semantic:true}};
  const calls=[];
  const result=await rewriteMarkdown(text,{
    segmented:options,emit(){},progress(){},
    planSegments:()=>({summary:{},pieces:[[{text,clarifications:[{from:'调整参数',to:'调整模型参数'}]}]]}),
    reviewSegments:async pairs=>new Map([[1,'动作不符']]),
    generate:async(body,_,delta,stage)=>{
      calls.push([stage,body]);
      return stage==='direct'?body.replace('10','20'):body.replace('系统会','系统将');
    },
  });
  assert.deepEqual(calls,[['direct',text.replace('调整参数','调整模型参数')],['recover',text]]);
  assert.equal(result.full,text);
  assert.equal(result.localStats.assistance.review.retry,undefined);
  assert.equal(segmentParams(10,'direct').temperature,1);
  assert.equal(segmentParams(10,'recover').temperature,0.75);
  assert.equal(segmentParams(10,'recover').repeat_penalty,1.03);
  assert.equal(segmentParams(10,'recover').frequency_penalty,0.03);
  assert.equal(segmentParams(1,'recover').temperature,0.5);
});

test('并发生成后只核对有变化且合格的片段，最终顺序、偏移和编辑统计按核对结果计算',async()=>{
  const lines=['第一段保持原文便于核对。','第二段写了 5000 字。','第三段修改了原来的说法。','第四段只是更换了描述方式。'];
  const outputs=[lines[0],'第二段写了 50000 字。','第三段删除了所有资料。','第四段仅仅调整了表述。'];
  const source=lines.join('\r\n');
  const emitted=[],drafts=[],observed=[];
  let seen;
  const result=await rewriteMarkdown(source,{
    segmented:{strength:5,safeFallback:false},concurrency:4,
    generate:async text=>outputs[lines.indexOf(text)],progress(){},
    emit:delta=>emitted.push(delta),preview:frame=>{if(frame.append)drafts.push(frame.partial);},
    observe:(before,after)=>observed.push(after),
    reviewSegments:async pairs=>{
      seen=pairs;
      assert.equal(emitted.length,0);
      return new Map([[3,'把调整说法改成了删除资料']]);
    },
  });
  assert.deepEqual(seen.map(pair=>pair.id),[3,4]);
  assert.deepEqual(result.retained,[2,3]);
  assert.match(result.fallbackDetails[0].reason,/技术数值/);
  assert.match(result.fallbackDetails[1].reason,/删除资料/);
  assert.ok(drafts.join('').includes(outputs[2]));
  assert.deepEqual(observed,[...lines.slice(0,3),outputs[3]]);
  assert.equal(emitted.join(''),observed.join('\r\n'));
  for(const [i,u] of result.unitRanges.entries()){
    assert.equal(source.slice(...u.source),lines[i]);
    assert.equal(result.full.slice(...u.output),observed[i]);
  }
});

test('无可核对的修改时跳过请求，核对失败保留候选，中止不发布未核对的正文',async()=>{
  const source='打开设置页面之后再启动服务。';
  const revised='先打开设置页面，再启动服务。';
  let checks=0,emitted='';
  const run=(generate,reviewSegments,signal)=>rewriteMarkdown(source,{segmented:{strength:5,safeFallback:false},
    generate,reviewSegments,signal,progress(){},emit:delta=>{emitted+=delta;}});
  await run(async()=>source,()=>{checks++;});
  assert.equal(checks,0);
  const failed=await run(async()=>revised,async()=>{throw Error('连接中断');});
  assert.equal(failed.full,source);
  assert.match(failed.fallbackDetails[0].reason,/核对未完成/);
  assert.equal(failed.fallbackDetails[0].candidates[0].text,revised);
  const controller=new AbortController();
  emitted='';
  await assert.rejects(run(async()=>revised,async()=>{controller.abort();return new Map();},controller.signal),{name:'AbortError'});
  assert.equal(emitted,'');
});

test('无效计划、请求中断都不启动改写',async t=>{
  const controller=new AbortController();
  let answer='这不是分段建议';
  t.mock.method(globalThis,'fetch',async()=>{
    if(answer==='stop')controller.abort();
    return reply(answer);
  });
  let requests=0;
  const run=()=>rewriteMarkdown(sample,{segmented:{strength:5},signal:controller.signal,
    planSegments:bodies=>adviseSegments(advisor,bodies,controller.signal),generate(){requests++;},emit(){},progress(){}});
  await assert.rejects(run(),/有效的分段/);
  answer='{"cuts":[99],"keep":[]}';
  await assert.rejects(run(),/有效的分段/);
  answer='stop';
  await assert.rejects(run(),{name:'AbortError'});
  assert.equal(requests,0);
});

test('创作接口默认关闭，指定通用渠道只通读和核对各一次，重写本段只核对当前段',async t=>{
  const home=mkdtempSync(join(tmpdir(),'xy-advisor-'));
  const keys=['XIAOYU_HOME','XIAOYU_TRUST_LAN','XIAOYU_API_KEY','XIAOYU_LAN_CODE','XIAOYU_SETUP_CODE','XIAOYU_PUBLIC_URL'];
  const previous=keys.map(key=>[key,process.env[key]]);
  let app;
  t.after(async()=>{
    await app?.close();
    for(const [key,value] of previous){
      if(value===undefined)delete process.env[key];
      else process.env[key]=value;
    }
    rmSync(home,{recursive:true,force:true});
  });
  for(const key of keys)delete process.env[key];
  process.env.XIAOYU_HOME=home;
  writeFileSync(join(home,'config.json'),JSON.stringify({channels:[rewrite,{...advisor,id:'other',model:'other',isDefault:true},advisor]}));
  const server=await import('../server/index.js');
  app=server.app;
  t.mock.method(app.server,'address',()=>({port:5678,address:'127.0.0.1'}));
  await server.lan.start();
  const call=(url,payload)=>app.inject({url,remoteAddress:'127.0.0.1',headers:{host:'127.0.0.1:5678'},method:payload?'POST':'GET',payload});
  const doc=(await call('/api/docs',{text:sample+second})).json();
  const run=segmentAdvisor=>call('/api/docs/'+doc.id+'/humanize',{versionId:doc.versions[0].id,segmentAdvisor,segmented:true,thinkingLevel:'none'});
  const calls=[];
  const keep=['青木开源','**Pine**随后也跟进了适配','低比特量化版本'];
  t.mock.method(globalThis,'fetch',async(_url,options)=>{
    const data=JSON.parse(options.body);
    calls.push(data);
    if(data.model===advisor.model){
      const {pairs,text,repairs}=JSON.parse(data.messages.at(-1).content);
      if(repairs)return reply(JSON.stringify({repairs:repairs.map(({id,original})=>({
        id,text:original.replace('随后也跟进了适配','很快也完成了适配').replace('中并没有','里没有')
      }))}));
      if(text)return reply('{"issues":[]}');
      if(!pairs)return reply(JSON.stringify({cuts:[1,2],keep}));
      if(pairs.length===1)return reply(JSON.stringify({ok:[],changed:[{id:1,reason:'新增了发布动作'}]}));
      return reply(JSON.stringify({ok:[1],changed:[{id:3,reason:'量化含义变化'},{id:2,reason:'新增了发布动作'}]}));
    }
    return reply(data.messages.at(-1).content.replace('青木开源','青木团队开源').replace('跟进了适配','发布了模型').replace('低比特量化版本','细化版的界面'));
  });
  assert.equal((await run('writer')).statusCode,400);
  assert.equal((await run('missing')).statusCode,400);
  assert.equal(calls.length,0);
  assert.match((await run()).body,/event: done/);
  assert.ok(calls.every(c=>c.model===rewrite.model));
  calls.length=0;
  const result=await run('planner');
  assert.match(result.body,/segment-plan[\s\S]*event: assistance[\s\S]*segment-review[\s\S]*event: chunk[\s\S]*event: done/);
  assert.deepEqual(calls.map(c=>c.model),[advisor.model,rewrite.model,rewrite.model,rewrite.model,advisor.model]);
  assert.deepEqual(calls.map(c=>c.thinking?.type),['disabled',undefined,undefined,undefined,'disabled']);
  assert.ok(calls[1].messages.at(-1).content.endsWith('模型，'));
  assert.doesNotMatch(calls[1].messages[0].content,/逐字保留/);
  const version=(await call('/api/docs/'+doc.id)).json().versions.at(-1);
  assert.deepEqual(version.humanize.segmented.assistance.terms,keep);
  assert.deepEqual(version.humanize.retained,[2,3]);
  assert.equal(version.text,sample.replace('青木开源','青木团队开源')+second);
  assert.deepEqual(version.humanize.segmented.assistance.review,{checked:3,changed:2});
  const again=await call('/api/docs/'+doc.id+'/versions/'+version.id+'/paragraph',{action:'suggest',paragraph:2,scope:'pending',segmented:true,segmentAdvisor:'planner',thinkingLevel:'max'});
  assert.match(again.json().reason,/新增了发布动作/);
  assert.equal(calls.length,7);
  assert.equal(calls.at(-1).model,advisor.model);
  assert.equal(calls.at(-1).reasoning_effort,'max');
  assert.match(calls.at(-2).messages[0].content,/跟进了适配/);
  assert.doesNotMatch(calls.at(-1).messages.at(-1).content,/青木|量化/);
  const report=await call('/api/proofread',{channelId:'planner',text:'这是一段校对内容。',thinkingLevel:'low'});
  assert.equal(report.statusCode,200);
  assert.deepEqual(calls.at(-1).thinking,{type:'enabled'});
  assert.equal(calls.at(-1).reasoning_effort,'low');
  for(const segmentChecks of [{free:true},{numbers:false,semantic:false},{numbers:false,semantic:true}]){
    calls.length=0;
    const reply=await call('/api/docs/'+doc.id+'/humanize',{versionId:doc.versions[0].id,segmented:true,segmentAdvisor:'planner',segmentChecks});
    assert.match(reply.body,/event: done/);
    const latest=(await call('/api/docs/'+doc.id)).json().versions.at(-1);
    const info=latest.humanize.segmented;
    assert.equal(info.checks.numbers,false);
    assert.equal(info.assistance.semantic,!!segmentChecks.semantic);
    assert.equal(calls.filter(c=>c.model===advisor.model).length,segmentChecks.semantic?2:1);
    if(segmentChecks.semantic){
      assert.match(calls.at(-1).messages[0].content,/关闭了数值和单位检查/);
      assert.deepEqual(latest.humanize.retained,[2,3]);
    }else{
      assert.doesNotMatch(reply.body,/segment-review/);
      assert.match(latest.text,/发布了模型/);
      assert.equal(info.assistance.review,undefined);
      if(segmentChecks.free)assert.deepEqual(info.assistance.terms,[]);
    }
  }
  calls.length=0;
  const relaxed=await call('/api/docs/'+doc.id+'/versions/'+version.id+'/paragraph',{action:'suggest',paragraph:2,scope:'pending',segmented:true,segmentAdvisor:'planner',segmentChecks:{free:true}});
  assert.match(relaxed.json().text,/发布了模型/);
  assert.deepEqual(calls.map(c=>c.model),[rewrite.model]);
  calls.length=0;
  const repaired=await call('/api/docs/'+doc.id+'/humanize',{
    versionId:doc.versions[0].id,segmented:true,segmentAdvisor:'planner',thinkingLevel:'none',segmentChecks:{clarify:true,semantic:true},
  });
  assert.match(repaired.body,/segment-repair[\s\S]*event: done/);
  const submitted=JSON.parse(calls.at(-1).messages.at(-1).content);
  assert.equal(submitted.repairs.length,2);
  assert.equal(submitted.voice.length,1);
  assert.equal(calls.at(-1).thinking.type,'disabled');
  const saved=(await call('/api/docs/'+doc.id)).json().versions.at(-1);
  assert.deepEqual(saved.humanize.segmented.assistance.review.repair.accepted,[2,3]);
  assert.equal(saved.text,(sample+second).replace('青木开源','青木团队开源').replace('随后也跟进了适配','很快也完成了适配').replace('中并没有','里没有'));
  assert.equal(saved.humanize.retained.length,0);
  const repairedOne=await call('/api/docs/'+doc.id+'/versions/'+version.id+'/paragraph',{action:'suggest',paragraph:2,scope:'pending',segmented:true,segmentAdvisor:'planner',segmentChecks:{clarify:true,semantic:true}});
  assert.deepEqual(repairedOne.json().repaired,[2]);
  assert.match(repairedOne.json().text,/很快也完成了适配/);
  assert.doesNotMatch(calls.at(-1).messages.at(-1).content,/青木|量化/);
});
