import { writingInstructions } from '../../shared/writing-options.js';
import { htmlIssue } from './html.js';
import { isRewriteChannel, segmentDefault, segmentLevels, segmentParams, segmentChecks } from '../../shared/rewrite.js';
import { segmentMessages } from './segment-rewrite.js';
import { recoverUnitRanges, observeUnit, rewriteMarkdown } from './markdown.js';
import { createEditReview } from './edit-review.js';
import { scan } from './scan.js';
import { reviewVersion } from './review.js';
import { buildMessages } from './humanize.js';
import { chatStream } from './llm.js';
import { paragraphRange } from '../../shared/paragraph-range.js';

export function prepareReview(source, version) {
  const h = version.humanize;
  if (!source || !h || h.mdMode==='strip' || h.unitRanges) return;
  const ranges = recoverUnitRanges(source.text, version.text, h);
  if (ranges && (h.fallbackDetails||[]).every(d => {
    const span = ranges[d.paragraph-1];
    if (!span) return false;
    const original = source.text.slice(...span.source);
    return original.startsWith(d.excerpt) && original === version.text.slice(...span.output);
  })) h.unitRanges = ranges;
}

export function pendingParagraph(source, version, paragraph) {
  const h = version.humanize;
  prepareReview(source,version);
  const detail = h?.fallbackDetails?.find(d => d.paragraph === paragraph);
  if (!detail) throw new Error('这条提示已处理或不存在，请刷新后查看。');
  const span = h.unitRanges?.[paragraph-1];
  if (!span) throw new Error('旧版本没有足够的定位信息，无法确认段落位置。');
  const original = source.text.slice(...span.source);
  if (!original || original !== version.text.slice(...span.output) || !original.startsWith(detail.excerpt)) {
    throw new Error('段落位置与原文不一致，请刷新后重试。');
  }
  return { detail, span, original };
}

// 只有用户点击单段重写时才请求当前渠道。预览不写入文档，也不自动补改。
function selectedParagraph(source,version,paragraph,scope,last=paragraph) {
  if(scope!=='body'){
    if(last!==paragraph)throw Error('待复核段落请单独处理。');
    return pendingParagraph(source,version,paragraph);
  }
  prepareReview(source,version);
  const span=paragraphRange(version.humanize?.unitRanges||[],paragraph,last,source.text,version.text);
  if(!span || version.humanize.mdMode==='strip') throw Error('这一段缺少对应的原文位置。');
  return {span,original:source.text.slice(...span.source)};
}
export async function suggestParagraph(source,version,request,channel,signal,onPreview,meter,reviewSegments,repairSegments) {
  const {paragraph,lastParagraph=paragraph,scope,segmented:enabled,segmentStrength:strength,segmentFixedPrompt:fixedPrompt,segmentSafeFallback:safeFallback}=request;
  const {span} = selectedParagraph(source,version,paragraph,scope,lastParagraph);
  const h = version.humanize;
  const selection = {start:span.source[0], end:span.source[1]};
  const ranges=lastParagraph===paragraph?null:h.unitRanges.slice(paragraph-1,lastParagraph).map(({source:[start,end]})=>({start,end}));
  if (enabled && !isRewriteChannel(channel)) throw new Error('请选择改写渠道。');
  const extra=writingInstructions(h.genre,h.writing,h.extra);
  const segmented = isRewriteChannel(channel) && enabled!==false
    ? {
      strength:Number.isInteger(strength) && segmentLevels[strength-1] ? strength : h.segmented?.strength ?? segmentDefault,
      extra, fixedPrompt:fixedPrompt ?? h.segmented?.fixedPrompt !== false,
      safeFallback:safeFallback ?? h.segmented?.safeFallback === true,
      checks:segmentChecks(request.segmentChecks,reviewSegments),
    } : null;
  const [system] = segmented ? [] : buildMessages({ ...h, extra, text:'', selection });
  // 重写本段复用边界。开启辅助分段时只核对选中的改写片段，不再通读全文。
  const planned=segmented && h.segmented?.assistance && h.unitRanges.slice(paragraph-1,lastParagraph);
  if(planned && request.segmentChecks?.clarify===true && !segmented.checks.free)segmented.checks.clarify=true;
  const result = await rewriteMarkdown(source.text, {
    reviewSegments,repairSegments,
    html:h.genre==='html',format:h.format,rules:h.rules, segmented, selection, reportRanges:ranges, signal, intensity:h.intensity, compact:h.compact, tutorial:h.template?.id === 'tutorial',
    planSegments:planned ? bodies=>{
      if(bodies.length!==planned.length)throw Error('无法还原 AI 辅助分段的原文位置。');
      return {pieces:bodies.map((text,i)=>{
        const {keep,preserve,clarifications}=planned[i];
        if(preserve || text.length>80)throw Error('本段超过 80 个字符且没有安全切点，请手动编辑。');
        if(keep?.some(term=>!text.includes(term)))throw Error('无法定位本段标记的原文表述，请手动编辑。');
        return [{text,keep,clarifications}];
      })};
    } : undefined,
    emit(){}, progress(){}, previewFromStart:!!onPreview,
    // 复用全文的标记还原和流式校验，只把本段的增量预览送到编辑器。
    previewInterval:20,
    preview:onPreview ? ({partial,tailStart})=>{
      const segment=partial.slice(selection.start);
      const rest=source.text.slice(tailStart??selection.end,selection.end);
      if(segment && !signal?.aborted)onPreview(segment+rest);
    } : undefined,
    generate:(content,instruction,onDelta,stage,batch,partSignal) => chatStream(channel,segmented ? segmentMessages(content,instruction) : [
      {role:'system',content:system.content+'\n\n'+instruction},{role:'user',content},
    ],onDelta,partSignal ? AbortSignal.any([signal,partSignal]) : signal,{
      meter,sampling:segmented ? segmentParams(segmented.strength,stage) : null,
    }),
  });
  signal?.throwIfAborted();
  const fallback = result.fallbackDetails[0];
  if(onPreview){
    if(fallback)throw Error(fallback.reason);
    if(result.localStats?.limited.length)throw Error('本段改动超过当前强度上限');
    if(result.localStats?.labels && !result.unitRanges.length)throw Error('本地模型跳过了短标签或非中文段落');
    const before=source.text.slice(0,selection.start),after=source.text.slice(selection.end);
    if(!result.unitRanges.length || !result.full.startsWith(before) || !result.full.endsWith(after)){
      throw Error('无法确认重写范围');
    }
  }
  const text = fallback?.candidates[0]?.text ?? result.full.slice(selection.start, result.full.length - (source.text.length-selection.end));
  let parts;
  if(ranges){
    // 每个选中的旧片段可能再次分句，按原文坐标合回原边界，避免改变后续段号。
    let i=0;
    parts=ranges.map(({start,end})=>{
      const first=result.unitRanges[i];
      while(i<result.unitRanges.length&&result.unitRanges[i].source[1]<=end)i++;
      const last=result.unitRanges[i-1];
      if(first?.source[0]!==start||last?.source[1]!==end)throw Error('无法确认片段边界，请分别重写。');
      return result.full.slice(first.output[0],last.output[1]);
    });
  }
  const repaired=result.unitRanges.flatMap((u,i)=>u.repaired?[paragraph+i]:[]);
  return {text,parts,reason:fallback?.reason || '', round:'重新生成', model:channel.routeName,
    ...(repaired.length?{repaired}:{})};
}

// 提交时只读服务端保存的范围。前端不能传入全文或修改别的段落。
export function decideParagraph(source, version, request) {
  const {paragraph,lastParagraph=paragraph,action,index} = request;
  const {detail,span} = selectedParagraph(source,version,paragraph,request.scope,lastParagraph);
  const multi=lastParagraph!==paragraph;
  if(multi&&action!=='keep'&&(action!=='edit'||!Array.isArray(request.parts)||request.parts.length!==lastParagraph-paragraph+1)){
    throw Error('所选片段数量不一致。');
  }
  const newline = source.text.includes('\r\n') ? '\r\n' : '\n';
  const h = structuredClone(version.humanize);
  const outside=n=>n<paragraph||n>lastParagraph;
  h.retained = (h.retained||[]).filter(outside);
  h.fallbackDetails = (h.fallbackDetails||[]).filter(item => outside(item.paragraph));
  h.decisions ??= [];
  let text='',cursor=0;
  for(let n=paragraph;n<=lastParagraph;n++){
    const unit=h.unitRanges[n-1];
    const original=source.text.slice(...unit.source);
    const [start,end]=unit.output;
    let replacement;
    if(action==='keep')replacement=original;
    else if(detail&&action==='accept'&&Number.isInteger(index))replacement=detail.candidates?.[index]?.text;
    else if(action==='edit')replacement=multi?request.parts[n-paragraph]:request.text;
    if(typeof replacement!=='string'||!replacement.trim())throw Error('请填写要保存的段落。');
    if(/\[\[MD_+\d+\]\]/.test(replacement))throw Error('请先手动修复未还原的 Markdown 标记。');
    if(h.genre==='html'&&replacement!==original&&htmlIssue(original,replacement,unit.htmlKind))throw Error('只可修改 HTML 正文，请保留原有实体。');
    if(action==='edit' && Array.isArray(request.repaired) && request.repaired.includes(n))unit.repaired=true;
    else delete unit.repaired;
    if(action!=='keep')replacement=replacement.replace(/\r\n?|\n/g,newline);
    text+=version.text.slice(cursor,start);
    unit.output=[text.length,text.length+replacement.length];
    text+=replacement;
    cursor=end;
    h.decisions.push({paragraph:n,action:replacement===version.text.slice(start,end)?'keep':action,versionId:version.id,at:new Date().toISOString()});
  }
  const range=[span.output[0],text.length];
  const delta=text.length-cursor;
  text+=version.text.slice(cursor);
  for(let i=lastParagraph;i<h.unitRanges.length;i++)h.unitRanges[i].output=h.unitRanges[i].output.map(n=>n+delta);
  if (h.focus) {
    h.focus.minor = h.focus.minor.filter(m=>outside(m.paragraph));
    for (const m of h.focus.minor) m.range = [...h.unitRanges[m.paragraph-1].output];
  }
  if (text===version.text) return {changed:false,humanize:h,range:span.output};
  const review = createEditReview(h.intensity,h.segmented?.strength);
  for (const unit of h.unitRanges) observeUnit(review,source.text.slice(...unit.source),text.slice(...unit.output));
  h.editReview = review.summarize();
  h.revisedFrom = version.id;
  const report = scan(text);
  h.checks = reviewVersion(source.text,text,report,h.template?.id,h.mode);
  return {changed:true,humanize:h,text,scan:report,range};
}
