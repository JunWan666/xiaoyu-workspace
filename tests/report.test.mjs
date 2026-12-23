import {test} from 'node:test';
import assert from 'node:assert/strict';
import { matchReport, reportRanges, validateReport, reportBand } from '../shared/detection-report.js';
import { compareReports } from '../shared/report-compare.js';
import { rewriteMarkdown } from '../server/core/markdown.js';

const fixture=['AI生成检测报告单','1 片段1 50.00% 4 0.1000','2 片段2 50.00% 4 0.9900',
  'NO. 1 片段1 AIGC值 0.1000','甲乙','丙丁','NO.2片段2AIGC值 0.9900','我爱','中文'];

test('逐段核对 PDF，不能只看长度，允许空格、换行和非 BMP 字符',()=>{
  const match=matchReport(fixture,'甲乙丙丁我爱中文');
  assert.deepEqual(match.shares,{human:50,suspect:0,ai:50});
  assert.deepEqual(reportRanges(match.segments),[{start:4,end:8}]);
  assert.deepEqual(reportRanges(matchReport(fixture,'甲 乙\r\n丙丁我爱中文').segments),[{start:6,end:10}]);
  assert.deepEqual(reportRanges(matchReport(fixture.map(s=>s.replace('甲乙','😀乙')),'😀乙丙丁我爱中文').segments),[{start:5,end:9}]);
  assert.throws(()=>matchReport(fixture,'甲乙丙丁我爱汉字'),/不一致/);
  assert.throws(()=>matchReport(fixture.slice(0,6),'甲乙丙丁'),/完整/);
  assert.throws(()=>matchReport(fixture.map(s=>s.replace('NO.2片段2AIGC值 0.9900','NO.2片段2AIGC值 0.9500')),'甲乙丙丁我爱中文'),/完整/);
  assert.throws(()=>matchReport(['扫描件'],'甲'),/文字版/);
  assert.throws(()=>validateReport([{...match.segments[0],start:1}],'甲乙丙丁'),/完整/);
});

test('按 0.5 和 0.99 分档，手动选区和黄红区取交集，人工片段永不扩大',()=>{
  assert.deepEqual([0,.4999,.5,.9899,.99,1].map(reportBand),['human','human','suspect','suspect','ai','ai']);
  const segments=[.1,.5,.99,.1,.8].map((score,i)=>({score,start:i*10,end:i*10+10}));
  assert.deepEqual(reportRanges(segments,{start:19,end:45}),[{ start:19,end:30 },{ start:40,end:45 }]);
  assert.deepEqual(reportRanges(segments,{start:1,end:10}),[]);
});

test('一行多个黄红范围，保护未命中的正文、引用、链接、标题、换行和代码块',async()=>{
  const text=['## 绿色标题','绿色开场。要改甲。保留 API 内容。要改乙。绿色结尾。','![图片](path.png)',
    '```sh','echo 要改代码','```','> 要改引用','要改丙。','绿色尾段。'].join('\r\n');
  const pos=s=>text.indexOf(s);
  const ranges=[{start:pos('要改甲'),end:pos('保留')},{start:pos('要改乙'),end:pos('绿色结尾')},
    {start:pos('echo'),end:pos('绿色尾段')}];
  const streamed=[];
  const r=await rewriteMarkdown(text,{reportRanges:ranges,compact:true,generate:async(s,p)=>{
    assert.equal(s,'要改甲。\n\n要改乙。\n\n要改丙。');
    assert.doesNotMatch(s+p,/绿色|path.png|API|echo|要改引用/);
    return s.replaceAll('要改','已改');
  },emit:(s,n)=>streamed.push([s,n]),progress(){}});
  assert.equal(r.full,text.replace(/要改(?=[甲乙丙])/g,'已改'));
  assert.equal(streamed.map(a=>a[0]).join(''),r.full);
  assert.equal(streamed.at(-1)[1],text.length);
});

test('片段边界切入 Markdown 标记时向内收缩，全绿或无正文不会调用模型',async()=>{
  const text='开头 [查看](https://example.com) 请改这里。尾段。';
  const options={emit(){},progress(){},generate:async s=>{assert.equal(s,'请改这里。');return '只改这一句。';}};
  const result=await rewriteMarkdown(text,{...options,reportRanges:[{start:text.indexOf('example'),end:text.indexOf('尾段')}]});
  assert.equal(result.full,text.replace('请改这里','只改这一句'));
  await assert.rejects(()=>rewriteMarkdown(text,{...options,reportRanges:[]}),/没有可改写/);
});

test('报告分项舍入后合计 100.01% 时按各片段原始字符数还原三档占比',()=>{
  const groups=[[1112,.9969],[1178,.8171],[2571,.187],[651,.7999],[684,.1572],[3026,.7369],
    [257,.3929],[1989,.8516],[1099,.3409],[806,.9279],[667,.9978],[1127,.748],[3078,.0698],[867,.7915]];
  let offset=0;
  const segments=groups.map(([chars,score])=>{
    const start=offset;
    offset+=chars;
    return {start,end:offset,score,chars,percent:+(100*chars/19112).toFixed(2)};
  });
  assert.equal(offset,19112);
  assert.deepEqual(validateReport(segments,'文'.repeat(offset)).shares,{human:40.23,suspect:50.46,ai:9.31});
});

test('引用空行和表格分隔线重排后仍能对齐，区分正文、技术参数及代码变化',()=>{
  const fixture=['AI生成检测报告单','1 片段1 50.00% 60 0.6020','2 片段2 50.00% 60 0.1040',
    'NO. 1 片段1 AIGC值 0.6020','> 说明','>','> - 运行 --mode','| 表头 | 数据 |','| :',
    'NO. 2 片段2 AIGC值 0.1040','-----|-----|','| 参数 | 值 |','最后一段'];
  const text='> 说明\n> - 运行 --mode\n| 表头 | 数据 |\n| :--------|---|\n| 参数 | 值 |\n最后一段';
  const report=matchReport(fixture,text);
  assert.equal(report.alignedMarkdown,true);
  assert.equal(report.segments[0].end,text.indexOf(':')+1);
  assert.equal(text.slice(report.segments[1].start).trimStart().slice(0,8),'--------');
  for (const bad of [text.replace('说明','简述'),text.replace('--mode','---mode'),text.replace('参数','修改'),text.replace('最后一段','最后一行')]) {
    assert.throws(()=>matchReport(fixture,bad),/不一致/);
  }
  const fenced=['AI生成检测报告单','1 片段1 100% 50 0.9100','NO. 1 片段1 AIGC值 0.9100','~~~','|:---|---|','~~~'];
  assert.throws(()=>matchReport(fenced,'~~~\n|:------|---|\n~~~'),/不一致/);
});

test('分段与总量均有舍入误差时按最大余数校正回百分之百',()=>{
  const parts=[[1222,.7443],[3757,.2078],[686,.6351],[950,.26],[554,.8289],[1098,.2973],[543,.6417],[318,.9922],[258,.596],[297,.4112],[1985,.6782],[1661,.2056],[1178,.6696],[4875,.1697]];
  let offset=0;
  const segments=parts.map(([chars,score])=>{
    const start=offset;
    offset+=chars;
    return {start,end:offset,score,chars,percent:+(100*chars/19382).toFixed(2)};
  });
  assert.deepEqual(validateReport(segments,'文'.repeat(offset)).shares,{human:65.21,suspect:33.15,ai:1.64});
});

function version(parts) {
  let text = '';
  const segments = parts.map(([body,score])=>{
    const start = text.length;
    text += body;
    return {start,end:text.length,score};
  });
  return {text,report:{segments}};
}

test('报告变更切片后按完整原文交集算变色字符，支持 CRLF 和非 BMP 字符',()=>{
  const a=version([['甲\n😀乙',.32],['丙丁',.63],['戊己',.995]]);
  const b=version([['开头甲\n',.21],['😀乙丙',.66],['丁戊',.22],['己',.997]]);
  a.text=a.text.replace('\n','\r\n');
  const diff=compareReports(a,b);
  assert.equal(diff.matched,3);
  assert.equal(diff.stableGreen,2);
  assert.equal(diff.lostGreen,2);
  assert.equal(diff.gainedGreen,2);
  assert.deepEqual(diff.changes.map(c=>[c.source,c.target,c.count]),[[1,2,2],[2,3,1],[3,3,1]]);
  assert.equal(diff.changes[0].excerpt,'😀乙');
});

test('重复、重叠、改过的片段不按序号套用，整篇相同时可按位置对照',()=>{
  const a=version([['重复',.2],['重复',.8],['旧文',.15]]);
  const b=version([['重复新版',.99]]);
  assert.deepEqual(compareReports(a,b).unaligned,[1,2,3]);
  assert.equal(compareReports(b,a).matched,0);
  assert.equal(compareReports(a,version([[a.text,.99]])).lostGreen,4);
  const c=version([['甲乙',.3],['乙丙',.1]]);
  assert.equal(compareReports(c,version([['甲乙丙',.6]])).matched,0);
});

test('同一行仅作对照，换序、跨片段、行数不同时不会认定修改效果',()=>{
  const same='这是保留不变的第一行文字，足够长。';
  const a=version([[same+'\n',.4],['原文\n其他',.6]]);
  assert.deepEqual(compareReports(a,version([[same+'\n新版\n其他',.2]])).edited.map(r=>r.line),[2]);
  for(const b of [version([[same+'\n其他\n原文',.25]]),version([[same+'\n新',.2],['版\n其他',.3]]),version([[same+'\n新版',.2]])]) {
    assert.deepEqual(compareReports(a,b).edited,[]);
  }
  const lines=compareReports(version([[same+'\n旧的第二行',.8]]),version([['新第一行\n'+same+'\n新结尾',.3]]));
  assert.equal(lines.matched,0);
  assert.deepEqual(lines.unchangedLines.map(r=>[r.line,r.target]),[[1,2]]);
  assert.equal(lines.gainedGreen,0);
});

test('跨题材教程区分表前说明、实测、排障和安装验证，表格内容始终保留在本地',async()=>{
  const source=[
    '## 音频转码',
    '输出格式要看接收端能播放哪一类文件，请按下表对照设备参数选择。',
    '|编码|内部格式名|','|---|---|','|本机|勿发给模型|',
    '我拿同一段访谈测试了两次，第二次导出耗时只有12秒，平均速度更快了。',
    '导出提示失败，检查日志发现输出目录不能写入，换到下载目录以后再试就成功了。',
    '安装完成以后，先打开终端查看服务状态，等日志显示启动成功以后再继续。',
    '订阅价格目前每年只需要99元，平均每个月不到9块钱，用起来也比较省心。',
    '我自己玩了一把，拿到160分，最高分已经保存在本地，随时还能暂停。',
  ].join('\n\n');
  const invoke=async (intensity,tutorial) => {
    const prompts=[];
    const {full}=await rewriteMarkdown(source,{tutorial,intensity,emit(){},progress(){},generate:async(body,prompt)=>{
      assert.doesNotMatch(body+prompt,/勿发给模型|内部格式名/);
      prompts.push(prompt);
      return body;
    }});
    assert.equal(full,source);
    return prompts.join('\n');
  };
  for (const level of [4,5]) {
    const prompt=await invoke(level,true);
    assert.match(prompt,/第1段，.*表格/);
    assert.doesNotMatch(prompt,/表格、表格/);
    assert.match(prompt,/第2段，.*瞬时值/);
    assert.match(prompt,/第3段，.*核对依据/);
    assert.match(prompt,/第4段，.*完成标志/);
    assert.doesNotMatch(prompt,/第[^\n段]*[56][^\n段]*段，.*瞬时值/);
  }
  for (const prompt of [await invoke(3,true),await invoke(5,false)])
    assert.doesNotMatch(prompt,/瞬时值|核对依据|完成标志|这段后面是表格/);
});
