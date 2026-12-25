import {router} from './router.js';
import {streamCounter} from './throughput.js';
import { isDeepSeek } from '../../shared/rewrite.js';
import {thinkingPayload} from '../../shared/thinking.js';

// llm.js — OpenAI 兼容客户端（fetch 流式 SSE + 渠道探活）
const base = (ch) => ch.baseUrl.replace(/\/+$/, '');
const auth = (ch) => (ch.apiKey ? { Authorization: `Bearer ${ch.apiKey}` } : {});

// 留空时交给模型服务决定。显式填写的 0 也是有效参数。
export function generationOptions(ch, sampling = null) {
  const result = {};
  if (Number.isFinite(ch.temperature)) result.temperature = ch.temperature;
  if (Number.isFinite(ch.maxTokens)) result.max_tokens = ch.maxTokens;
  if (sampling) {
    for (const key of ['temperature','top_p','top_k','min_p','typical_p','repeat_penalty','repeat_last_n','presence_penalty','frequency_penalty']) {
      if (Number.isFinite(sampling[key])) result[key] = sampling[key];
    }
    if (Number.isFinite(sampling.max_tokens)) result.max_tokens = sampling.max_tokens;
  }
  return result;
}

// 列出模型与测试指定模型分开执行。只返回模型名和诊断结果。
async function probe(ch, method) {
  const start = Date.now();
  const list = method === 'models';
  const finish = result => ({ latencyMs: Date.now() - start, ...result });
  try {
    const response = await fetch(base(ch) + (list ? '/models' : '/chat/completions'), {
      ...(list ? { headers: auth(ch) } : {
        method: 'POST',
        headers: { ...auth(ch), 'content-type': 'application/json' },
        body: JSON.stringify({
          model: ch.model,
          messages: [{ role: 'user', content: 'Reply with only OK.' }],
          ...generationOptions(ch),
          stream: false,
        }),
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(list ? 10000 : 30000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return finish({ ok: false, status: response.status });
    }
    const json = await response.json().catch(() => null);
    if (!json || json.error) return finish({ ok: false, error: '服务没有返回有效的 OpenAI 兼容响应' });
    if (list) {
      const data = Array.isArray(json) ? json : json.data ?? json.models;
      if (!Array.isArray(data)) return finish({ ok: false, error: '服务未返回模型列表，可手动填写模型名称' });
      const ids = data.map(m => typeof m === 'string' ? m : m?.id ?? m?.name ?? m?.model);
      const models = [...new Set(ids.filter(id => typeof id === 'string' && id.trim()).map(id => id.trim()))];
      return finish({ ok: true, models });
    }
    const choice = json.choices?.[0];
    if (typeof choice?.message?.content !== 'string' && typeof choice?.message?.reasoning_content !== 'string') {
      return finish({ ok: false, error: '未收到有效的对话响应，请确认模型支持聊天' });
    }
    return finish({ ok: true, model: ch.model, via: 'chat' });
  } catch (error) {
    return finish({ ok: false, error: error.name === 'TimeoutError' ? '请求超时，请稍后重试' : '无法连接，请检查接口地址和服务状态' });
  }
}

export const listChannelModels = ch => probe(ch, 'models');
export const testChannel = ch => probe(ch, 'chat');

// llama-server 在服务根路径提供 /props。保留反向代理的路径前缀，不转发整份服务配置。
export async function readServerSlots(ch){
  const root=base(ch).replace(/\/v1$/i,'');
  try{
    const res=await fetch(root+'/props',{headers:auth(ch),signal:AbortSignal.timeout(6000),redirect:'error'});
    if(!res.ok){
      await res.body?.cancel();
      return {ok:false,error:'无法读取 /props（HTTP '+res.status+'），可以手动填写并发。'};
    }
    const data=await res.json();
    const slots=data.total_slots,context=data.default_generation_settings?.n_ctx;
    if(!Number.isSafeInteger(slots)||slots<1)return {ok:false,error:'服务没有提供槽位数，请手动填写。'};
    return {ok:true,slots,context:Number.isSafeInteger(context)&&context>0?context:null};
  }catch{return {ok:false,error:'未能读取 llama-server 的 /props，请检查地址或直接填写并发。'};}
}

/** 流式补全：SSE 解析，delta 回调，返回全文 */
export async function chatStream(ch, messages, onDelta, signal, options = {}) {
  if(ch.purpose==='general' && ch.thinkingLevel){
    options={...options,overrides:{...options.overrides,...thinkingPayload(ch,ch.thinkingLevel)}};
  }
  if(!ch.members)return streamNode(ch,messages,onDelta,signal,options);
  return router.run(ch,signal,async(node,mark,output,hints)=>{
    const timeout=AbortSignal.timeout(300000);
    const active=signal?AbortSignal.any([signal,timeout]):timeout;
    const controller=new AbortController();
    try{
      return await streamNode(node,messages,delta=>{mark();onDelta(delta);},AbortSignal.any([active,controller.signal]),options,output,hints);
    }catch(e){
      if(!signal?.aborted && (timeout.aborted || e.message==='fetch failed' || e.message==='terminated'))e.retryable=true;
      throw e;
    }finally{controller.abort();}
  },options.metrics,options.meter);
}

async function streamNode(ch,messages,onDelta,signal,options,output,hints={}){
  const {metrics,disableThinking,sampling,overrides={}} = options;
  const record=(output||options.meter)?streamCounter(output,options.meter):null;
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  options.onStage?.('requesting');
  const request=extra=>fetch(`${base(ch)}/chat/completions`, {
    method: 'POST',
    headers: { ...auth(ch), 'content-type': 'application/json' },
    body: JSON.stringify({
      model: ch.model,
      messages,
      stream: true,
      ...(disableThinking && isDeepSeek(ch.model) ? {thinking:{type:'disabled'}} : {}),
      ...generationOptions(ch,sampling),
      ...overrides,
      ...extra,
    }),
    signal,redirect:'error',
  });
  // 改写渠道优先请求用量。只有已返回过 timings 的上游才启用逐 token 计数。
  const measure=ch.purpose==='rewrite'&&record&&!hints.basic;
  const extra=measure?{stream_options:{include_usage:true},...(hints.timings?{timings_per_token:true}:{})}:{};
  let r=await request(extra);
  if(measure&&(r.status===400||r.status===422)){
    // 某些兼容服务不接受扩展字段。仅在收到参数拒绝且尚无输出时退回原请求。
    const problem=await r.text();
    if(/stream_options|include_usage|timings_per_token/i.test(problem)){
      r=await request({});
      if(r.ok)hints.basic=true;
    }
  }
  if(!r.ok){
    if(!r.bodyUsed)await r.body?.cancel();
    throw Object.assign(new Error('模型服务返回 HTTP '+r.status),{retryable:r.status===429||r.status>=500});
  }
  if (metrics) metrics.headersMs = elapsed();
  options.onStage?.('connected');
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let full = '';
  let complete = false;
  for (;;) {
    const { done, value } = await reader.read();
    buf += done ? dec.decode() + '\n' : dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return full;
      if (!data) continue;
      // 上游错误和损坏的响应中可能包含部署标识或服务器路径。
      let j;
      try{j=JSON.parse(data);}catch{throw new Error('模型服务返回了无效的流式响应。');}
      if (j.error) throw new Error('模型服务生成失败，请检查渠道配置或服务日志。');
      const choice = j.choices?.[0];
      const d = choice?.delta?.content;
      const predicted=j.timings?.predicted_n;
      if(Number.isSafeInteger(predicted)&&predicted>0)hints.timings=true;
      const tokens=j.usage?.completion_tokens||predicted;
      record?.(typeof d==='string'?d:'',tokens);
      if (metrics) {
        // 只记信号和供应商给出的计数，不保存思考内容，也不用字符数冒充 token。
        if (choice?.delta?.reasoning_content || choice?.delta?.reasoning) {
          metrics.reasoning=true;
          if(!full)options.onStage?.('thinking');
        }
        if(Number.isSafeInteger(tokens)&&tokens>0)metrics.outputTokens=tokens;
        if (Number.isFinite(j.usage?.completion_tokens_details?.reasoning_tokens)) {
          metrics.reasoningTokens = j.usage.completion_tokens_details.reasoning_tokens;
        }
        if (d) {
          metrics.firstTextMs ??= elapsed();
          metrics.lastTextMs = elapsed();
        }
      }
      if (d) {
        full += d;
        onDelta(d);
      }
      if (choice?.finish_reason === 'length') {
        const error=new Error('输出达到长度上限，未保存。请检查模型服务的输出上限或渠道参数。');
        error.code='MODEL_LENGTH';
        throw error;
      }
      if (choice?.finish_reason && choice.finish_reason !== 'stop') throw new Error('模型提前结束，未保存。');
      if (choice?.finish_reason === 'stop') complete = true;
    }
    if (done) break;
  }
  if (!complete) throw new Error('连接提前中断，未保存。请重试。');
  return full;
}

/** 非流式（留给 v1.0 自动 loop） */
export async function chat(ch, messages) {
  const r = await fetch(`${base(ch)}/chat/completions`, {
    method: 'POST',
    headers: { ...auth(ch), 'content-type': 'application/json' },
    body: JSON.stringify({ model: ch.model, messages, ...generationOptions(ch) }),
  });
  if (!r.ok) throw new Error('模型服务返回 HTTP '+r.status);
  const j = await r.json();
  return j.choices?.[0]?.message?.content ?? '';
}
