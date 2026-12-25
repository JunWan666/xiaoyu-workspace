import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readIssues,rephraseIssue,proofread} from '../server/core/proofread.js';
import {proofBatches} from '../server/core/proof-paragraphs.js';
import {applyEdits,planEdits,rebaseIssues} from '../web/src/proofreadEdits.js';
import {migrateWorkspace} from '../web/src/migrateWorkspace.js';

function find(text,entries,source=''){
  const issues=entries.map(([quote,suggestion,originalQuote])=>({quote,suggestion,originalQuote,reason:'校对建议'}));
  return readIssues(JSON.stringify({issues}),text,source).issues;
}

test('手动编辑后保留未触及的建议，更新行号和 UTF-16 位置',()=>{
  const before='我门出发。\n要去校队。\n还有一处，，';
  const issues=find(before,[['我门','我们'],['校队','校对'],['，，','，']]);
  const after=before.replace('校队','学校🙂\n排队');
  const moved=rebaseIssues(before,after,issues);
  assert.deepEqual(moved.map(i=>[i.quote,i.line]),[['我门',1],['，，',4]]);
  assert.equal(moved[1].start,after.indexOf('，，'));
  const next=after.slice('我门出发。\n'.length);
  const remaining=rebaseIssues(after,next,moved);
  assert.equal(remaining.length,1);
  assert.equal(remaining[0].line,3);
  assert.equal(applyEdits(next,remaining,[0]).draft,next.replace('，，','，'));
  assert.equal(issues[2].line,3);
});

test('长文按完整自然段成批，Markdown 软换行、表格、列表和围栏代码不拆分',()=>{
  const parts=['  # 标题\n\n','这是很长的一段文字，\n这里是段内换行。\n\n','|名称|内容|\n|---|---|\n|甲|乙|\n\n',
    '- 第一项\n- 第二项\n\n','~~~js\nlet a = 1;\n\nlet b = 2;\n~~~\n\n','最后一段。'];
  const batches=proofBatches(parts.join(''),'',true,8);
  assert.deepEqual(batches.map(p=>p.text),parts);
  for(const [index,batch] of batches.entries()){
    const prefix=parts.slice(0,index).join('');
    assert.equal(batch.offset,prefix.length);
    assert.equal(batch.lineOffset,prefix.split('\n').length-1);
  }
  const text=' \n  开头\n中间一整段超过本批上限\n\n结尾。\n';
  const original='开篇\n\n原文第二段\n末段。\n';
  const pairs=proofBatches(text,original,false,10);
  assert.deepEqual(pairs.map(p=>p.text),[' \n  开头\n','中间一整段超过本批上限\n\n','结尾。\n']);
  assert.deepEqual(pairs.map(p=>p.original),['开篇\n\n','原文第二段\n','末段。\n']);
  assert.deepEqual(proofBatches(text,'对不齐',false,10),[{text,original:'对不齐',offset:0,lineOffset:0}]);
});

test('逐批对照校对只提交两稿，通过每批的思考开关并把流式和最终建议定位到全文',async t=>{
  const channel={baseUrl:'http://general',model:'deepseek-flash',purpose:'general',thinkingLevel:'none'};
  const parts=['🙂'+'说明'.repeat(1200)+'配音。\n\n','第二段也有配音。'];
  const text=parts.join(''),original=text.replaceAll('配音','字幕');
  const calls=[],events=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const body=JSON.parse(options.body);
    assert.deepEqual(body.thinking,{type:'disabled'});
    assert.match(body.messages[0].content,/完整自然段/);
    calls.push(JSON.parse(body.messages.at(-1).content));
    const content=JSON.stringify({issues:[{quote:'配音',originalQuote:'字幕',kind:'术语',reason:'术语改变',suggestion:'字幕'}]});
    return new Response('data: '+JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n');
  });
  const result=await proofread(channel,{mode:'compare',text,original,markdown:true,report:{id:'pdf'}},undefined,
    (event,data)=>events.push({event,data}));
  assert.deepEqual(calls,parts.map(text=>({text,original:text.replace('配音','字幕')})));
  assert.equal(result.batches,2);
  assert.deepEqual(result.issues.map(i=>[i.start,i.line]),[[text.indexOf('配音'),1],[text.lastIndexOf('配音'),3]]);
  assert.deepEqual(events.filter(e=>e.event==='issue').map(e=>e.data),result.issues);
  assert.deepEqual(events.filter(e=>e.data.stage==='checking').map(e=>e.data.batch),[1,2]);
  assert.equal(events.at(-1).data.received,result.received);
  assert.equal(applyEdits(text,result.issues,[0,1]).draft,original);
});

test('批量采纳按初始位置替换，跳过所有重叠、已忽略、空建议和未变化片段',()=>{
  const text='🙂开头第一句。\n第二句。后面。\n忽略我。空。保留。';
  const issues=find(text,[['后面','结尾'],['开头','开头\n再起一行'],['第一句','首句'],['一句','1 句'],['句。后','点'],
    ['忽略我','别采纳'],['空',' '],['保留','保留']]);
  issues.find(i=>i.quote==='忽略我').done='已忽略';
  const before=structuredClone(issues);
  const plan=planEdits(text,issues,false);
  assert.deepEqual(plan.indices,[0]);
  assert.equal(plan.reasons.size,6);
  const after=applyEdits(text,issues,plan.indices);
  assert.equal(after.draft,text.replace('开头','开头\n再起一行'));
  assert.deepEqual(issues,before);
  const next=after.issues.find(i=>i.quote==='后面');
  assert.equal(next.line,3);
  assert.equal(after.draft.slice(next.start,next.end),next.quote);
  const choose=applyEdits(after.draft,after.issues,[1]);
  assert.equal(choose.issues[2].done,'需重新校对');
  assert.throws(()=>applyEdits(text,issues,[1,2]),/重叠/);
  assert.throws(()=>applyEdits('文'+text,issues,[0]),/变动/);
});

test('多处增删、跨行、相邻和同一行的修改不会错位，原样整句留给用户确认',()=>{
  const source='备份文件保留 7 天，不能把它上传到云端。字幕';
  const draft='先试试。\n\n备份要上传。配音搞错了。';
  const issues=find(draft,[['先试试。\n','试一下。',''],['备份要上传。',source.slice(0,-2),source.slice(0,-2)],['配音','字幕','字幕'],['搞错了','有误',''] ],source);
  const plan=planEdits(draft,issues,true);
  assert.deepEqual(plan.indices,[2]);
  assert.match(plan.reasons.get(1),/与原文相同/);
  const updated=applyEdits(draft,issues,[3,2,0]);
  assert.equal(updated.draft,'试一下。\n备份要上传。字幕有误。');
  assert.equal(updated.issues[1].line,2);
  assert.equal(updated.draft.slice(updated.issues[1].start,updated.issues[1].end),'备份要上传。');
});

test('一键采纳跳过多删的文字和有疑问的技术条件，单条仍可复核',()=>{
  const text='我门今天在家校队稿件。\n打开文件。。\n不能上传。\n保留 7 天。';
  const issues=find(text,[['我门今天在家校队稿件。','我们今天在校对稿件。'],['打开文件。。','关闭文件。'],['不能上传。','可以上传。'],['保留 7 天。','保留 7 个月。']]);
  issues[0].kind='错别字';issues[1].kind='标点';
  assert.deepEqual(planEdits(text,issues,false).indices,[]);
  assert.equal(applyEdits(text,issues,[0]).draft.startsWith('我们今天在校对稿件。'),true);
});

test('换个说法仅提交当前问题和有限上下文，拒绝整句照搬、数字或条件改变以及格式错误',async t=>{
  const channel={baseUrl:'http://general',model:'fixture'};
  const args={originalQuote:'备份文件保留 7 天，不能上传。',quote:'可以上传，备份保留 3 天。',
    reason:'保留时长和上传条件发生改变',suggestion:'不能上传，备份要保留 7 天。',before:'甲'.repeat(150),after:'乙'.repeat(150)};
  let answer='备份只留 7 天，不能上传。';
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const body=JSON.parse(options.body);
    const input=JSON.parse(body.messages.at(-1).content);
    assert.equal(input.before.length,80);
    assert.equal(input.after.length,80);
    assert.equal(input.quote,args.quote);
    const content=answer==='bad'?answer:JSON.stringify({suggestion:answer});
    return new Response('data: '+JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n');
  });
  assert.deepEqual(await rephraseIssue(channel,args),{suggestion:answer});
  for(answer of ['bad',args.suggestion,args.quote,args.originalQuote,'备份文件保留7天，不能上传！',
    '备份只留 8 天，不能上传。','备份只留 7 个月，不能上传。','备份只留 7 天，可以上传。','请检查。\n备份只留 7 天，不能上传。']){
    await assert.rejects(rephraseIssue(channel,args),/保留当前建议/);
  }
  await assert.rejects(rephraseIssue(channel,{...args,originalQuote:''}),{statusCode:400});
});

test('更新品牌后复制同站旧版编辑器草稿和设置，不覆盖新草稿或读取不匹配的工作区',()=>{
  const prior=JSON.stringify({draft:'旧稿',segmentEnabled:true,segmentStrength:5,segmentFixedPrompt:true});
  const values=new Map([['legacy:workspace:1',prior],['legacy:preferences:1','{"lineNumbers":false}'],
    ['legacy:sidebar','mini'],['different:workspace:1','{"draft":"其他应用"}'],['different:sidebar','full']]);
  const storage={get length(){return values.size;},key:i=>[...values.keys()][i],getItem:key=>values.get(key)??null,setItem:(k,v)=>values.set(k,v)};
  migrateWorkspace(storage);
  assert.equal(values.get('xiaoyu:workspace:1'),prior);
  assert.equal(values.get('xiaoyu:sidebar'),'mini');
  assert.equal(values.get('xiaoyu:preferences:1'),'{"lineNumbers":false}');
  values.set('xiaoyu:workspace:1','新稿');
  migrateWorkspace(storage);
  assert.equal(values.get('xiaoyu:workspace:1'),'新稿');
  assert.equal(values.get('legacy:workspace:1'),prior);
});
