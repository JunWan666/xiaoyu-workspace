<script setup>
import { computed, onUnmounted, ref, watch } from 'vue';
import {useRoute,useRouter} from 'vue-router';
import { Plus, Pencil, Trash2, Radio, Star, Cpu, LoaderCircle, CheckCircle2, CircleAlert, Server } from 'lucide-vue-next';
import { api } from '../api.js';
import { notify } from '../ui.js';
import { normalizeDefaults } from '../../../shared/channels.js';
import WorkspacePage from '../WorkspacePage.vue';
import SwitchSetting from './SwitchSetting.vue';
import ModelPicker from './ModelPicker.vue';
import SecretInput from '../SecretInput.vue';
import OutputSpeed from '../OutputSpeed.vue';

const {workspace:w}=defineProps({workspace:Object});
const route=useRoute(),router=useRouter();
const purpose=computed(()=>route.params.purpose==='general'?'general':'rewrite');
const rewrite=computed(()=>purpose.value==='rewrite');
// 保持渠道的添加顺序。首选只影响请求调度，不能让开关在点击后换到另一张卡片上。
const rows=computed(()=>w.channels.filter(c=>c.purpose===purpose.value));
const priority=computed(()=>rewrite.value?'首选':'默认');
function displayName(channel){
  if(channel.purpose!=='rewrite'||!channel.model)return channel.name;
  const start=channel.name.toLowerCase().indexOf(channel.model.toLowerCase());
  return start<0?channel.name:channel.name.slice(0,start)+'改写服务'+channel.name.slice(start+channel.model.length);
}
const loadOf=c=>w.load?.channels?.find(s=>s.id===c.id);
const enabledCount=computed(()=>rows.value.filter(c=>c.enabled).length);
const capacity=computed(()=>rows.value.reduce((n,c)=>n+(c.enabled?c.maxConcurrency:0),0));
const inUse=computed(()=>rows.value.reduce((n,c)=>n+(c.enabled?(loadOf(c)?.active??0):0),0));
const tabPath=p=>p==='general'?'/channels/general':'/channels';
function switchTab(p){router.push(tabPath(p));}
const form = ref(null), busy = ref(false), tests = ref({}), testing = ref('');
const pending=ref(null);
const switching=c=>pending.value?.id===c.id && pending.value.enabled!==undefined;
const checked=c=>switching(c)?pending.value.enabled:c.enabled;
function powerLabel(c){
  if(switching(c))return checked(c)?'启用中':'停用中';
  return c.enabled?'已启用':'已停用';
}
function activity(c){
  if(switching(c))return '正在保存…';
  const load=loadOf(c);
  if(!c.enabled)return load?.active?'剩余 '+load.active+' 路执行中':'不接收新请求';
  if(!load)return '正在同步';
  if(load.retryInMs)return '暂缓 '+Math.ceil(load.retryInMs/1000)+' 秒';
  return load.active>=c.maxConcurrency?'满载':load.active?'处理中':'空闲';
}
const emit=defineEmits(['close']);
function back(){
  if(!form.value)return emit('close');
  const list=tabPath(purpose.value);
  if(window.history.state?.back===list)router.back();
  else router.replace(list);
}
defineExpose({busy,back});
const models = ref(null), listError = ref(''), result = ref(null);
const optionsOpen = ref(false);
const fetching = ref(false), probing = ref(false);
const normalize = url => (url || '').trim().replace(/\/+$/, '');
const changedAddress = computed(() => {
  const c = form.value;
  const saved = w.channels.find(item => item.id === c?.id);
  return !!saved?.hasKey && normalize(saved.baseUrl) !== normalize(c.baseUrl);
});
let listing, probe, slotRequest;
const slots=ref(null),readingSlots=ref(false);
function clearSlots(){
  slotRequest?.abort();
  readingSlots.value=false;
  slots.value=null;
}
async function readSlots(){
  clearSlots();
  const request=slotRequest=new AbortController();
  readingSlots.value=true;
  try{
    const data=await api.readSlots(draft(),request.signal);
    if(!request.signal.aborted)slots.value=data;
  }catch(e){
    if(!request.signal.aborted)slots.value={ok:false,error:e.message};
  }finally{if(slotRequest===request)readingSlots.value=false;}
}
watch(()=>[form.value?.purpose,form.value?.baseUrl,form.value?.apiKey,form.value?.id],clearSlots);
onUnmounted(clearSlots);
function resetTest() {
  probe?.abort();
  result.value = null;
  probing.value = false;
}
function resetList() {
  listing?.abort();
  models.value = null;
  listError.value = '';
  fetching.value = false;
  resetTest();
}
watch(()=>form.value?.purpose,(to,from)=>{
  if(!to||!from||!form.value)return;
  const x=form.value;
  x.isDefault=!w.channels.some(c=>c.id!==x.id&&c.purpose===to&&c.enabled);
  if(!x.id){
    x.maxConcurrency=to==='rewrite'?4:2;
  }
  resetList();
});
watch([() => form.value?.id, () => form.value?.baseUrl, () => form.value?.apiKey], resetList);
watch([() => form.value?.model, () => form.value?.temperature, () => form.value?.maxTokens], resetTest);
onUnmounted(resetList);

function edit(c) {
  router.push({name:'channels',params:{purpose:purpose.value,form:c?'edit':'new',id:c?.id||''}});
}
watch(()=>route.path,()=>{
  if(route.name!=='channels')return;
  if(!route.params.form){form.value=null;return;}
  const c=route.params.form==='edit'?w.channels.find(item=>item.id===route.params.id):null;
  if(route.params.form==='edit'&&(!c||c.purpose!==purpose.value)){
    notify('渠道已变更，请重新选择',true);
    router.replace(tabPath(purpose.value));
    return;
  }
  resetList();
  optionsOpen.value = c?.temperature != null || c?.maxTokens != null;
  form.value = c ? { ...c, apiKey: '' } : {
    name:'',model:'',baseUrl:rewrite.value?'':'http://localhost:11434/v1',apiKey:'',
    isDefault:!enabledCount.value,purpose:purpose.value,enabled:true,maxConcurrency:rewrite.value?4:2,
  };
},{immediate:true});
function draft() {
  const { id, baseUrl, apiKey, model, temperature, maxTokens } = form.value;
  return { id, baseUrl: normalize(baseUrl), apiKey: apiKey.trim(), model: model.trim(),
    temperature: temperature === '' ? null : temperature ?? null,
    maxTokens: maxTokens === '' ? null : maxTokens ?? null };
}
function failure(response, fallback) {
  if (response.error) return response.error;
  if (response.status === 404) return fallback === '获取模型失败'
    ? '模型服务的 /models 返回 404，请确认接口地址是否包含 /v1'
    : '模型服务的 /chat/completions 返回 404，请检查接口地址和模型名';
  if ([401,403].includes(response.status)) return '认证失败，请检查 API Key 和模型权限';
  if (response.status === 429) return '请求过于频繁或额度不足，请稍后再试';
  return fallback + ' ' + response.status;
}
async function loadModels() {
  resetList();
  const request = listing = new AbortController();
  fetching.value = true;
  try {
    const data = await api.listModels(draft(), request.signal);
    if (request.signal.aborted) return;
    if (data.ok) models.value = data.models;
    else listError.value = failure(data, '获取模型失败') + '，也可以手动输入';
  } catch (e) {
    if (!request.signal.aborted) listError.value = e.message;
  } finally {
    if (listing === request) fetching.value = false;
  }
}
async function testDraft() {
  resetTest();
  const request = probe = new AbortController();
  probing.value = true;
  try {
    const data = await api.testDraft(draft(), request.signal);
    if (!request.signal.aborted) result.value = data;
  } catch (e) {
    if (!request.signal.aborted) result.value = { ok: false, error: e.message };
  } finally {
    if (probe === request) probing.value = false;
  }
}
async function save() {
  if(busy.value)return;
  busy.value = true;
  try {
    const data = { ...form.value, ...draft() };
    if (data.id && !data.apiKey) delete data.apiKey;
    const updated = await api.saveChannel(data);
    await w.loadChannels();
    delete tests.value[updated.id];
    busy.value=false;
    if(updated.purpose===purpose.value)back();
    else router.replace(tabPath(updated.purpose));
    notify('已保存渠道');
  } catch(e){notify(e.message,true);} finally { busy.value = false; }
}
async function changeState(channel,patch){
  if(busy.value)return;
  const {id,isDefault}=channel;
  const name=displayName(channel);
  const action=patch.isDefault?'设为'+priority.value:patch.enabled?'启用':'停用';
  busy.value=true;
  pending.value={id,...patch};
  try{
    const saved=await api.saveChannel({id,...patch});
    // 写入成功就以服务端确认的状态为准。后续刷新失败也不把开关拨回旧位置。
    const list=w.channels.map(c=>c.id===id?saved:{...c});
    w.channels=normalizeDefaults(list,saved.isDefault?id:null);
    pending.value=null;
    let message=patch.isDefault?'已将「'+name+'」设为'+priority.value:'已'+action+'「'+name+'」';
    const next=rows.value.find(c=>c.isDefault);
    if(!next)message+=rewrite.value?'，当前没有可用的改写渠道':'，当前没有可用的通用渠道';
    else if(!patch.isDefault && isDefault && !saved.enabled)message+='，已切换到「'+displayName(next)+'」';
    else if(!patch.isDefault && saved.isDefault)message+='，已设为'+priority.value;
    notify(message);
    w.loadChannels().catch(()=>notify('「'+name+'」已保存，列表刷新失败，请稍后刷新页面。',true));
  }catch(e){
    notify('「'+name+'」'+action+'失败，'+(e.message==='Failed to fetch'?'请检查与工作台的连接。':e.message),true);
  }finally{pending.value=null;busy.value=false;}
}
async function remove(c) {
  if (!confirm('删除渠道「' + displayName(c) + '」？')) return;
  busy.value = true;
  try { await api.delChannel(c.id); await w.loadChannels(); }
  finally { busy.value = false; }
}
async function test(id) {
  testing.value = id;
  try { tests.value[id] = await api.testChannel(id); }
  finally { testing.value = ''; }
}
</script>
<template>
  <WorkspacePage :title="form ? (form.id ? '编辑渠道' : '新增渠道') : '渠道管理'" :busy="busy" @back="emit('close')">
    <template #actions>
      <button v-if="!form" class="primary" :disabled="busy" @click="edit()"><Plus />新增渠道</button>
    </template>
    <form v-if="form" @submit.prevent="save">
      <div class="fields channel-fields">
        <div class="pair">
          <label>渠道用途<select v-model="form.purpose"><option value="rewrite">改写渠道</option><option value="general">通用渠道</option></select></label>
          <div class="capacity-field">
            <label for="channel-concurrency">并发上限</label>
            <div class="inline"><input id="channel-concurrency" type="number" required min="1" step="1" v-model.number="form.maxConcurrency" />
              <button v-if="form.purpose==='rewrite'" type="button" class="secondary" :disabled="busy||readingSlots||!form.baseUrl.trim()" title="读取当前 llama-server 的 /props，不会自动改动并发上限" @click="readSlots">
                <LoaderCircle v-if="readingSlots" class="rotating"/><Server v-else/>读取槽位
              </button>
            </div>
          </div>
        </div>
        <div class="help" v-if="form.purpose==='rewrite'">
          <p>添加兼容 OpenAI 的改写服务。按实测填写能稳定处理的并发数，满载后自动分给下一台。</p>
          <div v-if="slots?.ok" role="status" class="slot-result inline">
            <b>服务报告 {{slots.slots}} 个槽位</b><span v-if="slots.context">每槽上下文 {{slots.context.toLocaleString()}} tokens</span>
            <button type="button" class="secondary" :disabled="slots.slots===form.maxConcurrency" @click="form.maxConcurrency=slots.slots">{{slots.slots===form.maxConcurrency?'已填入':'填入 '+slots.slots+' 路'}}</button>
          </div>
          <small v-else-if="slots" role="alert" class="key-note">{{slots.error}}</small>
        </div>
        <p class="help" v-else>用于文章校对、原文对照等业务。改写时不会调用这个渠道。</p>
        <label>渠道名称<input v-model.trim="form.name" :placeholder="form.purpose==='rewrite'?'例如 本机改写服务':'例如 DeepSeek 官方'" required></label>
        <label>接口地址<input v-model.trim="form.baseUrl" type="url" required placeholder="http://127.0.0.1:8080/v1"></label>
        <div class="channel-secret">
          <label for="channel-api-key">API Key</label>
          <SecretInput id="channel-api-key" label="API Key" v-model.trim="form.apiKey" autocomplete="new-password" :disabled="busy"
            :placeholder="form.hasKey && !changedAddress ? '已配置，留空沿用原密钥' : '本地模型可留空'"/>
        </div>
        <small v-if="changedAddress && !form.apiKey" class="key-note">接口地址已更改，保存时会移除旧密钥。如需认证，请填写新密钥。</small>
        <ModelPicker v-model="form.model" :models="models" :loading="fetching" :disabled="busy"
          :error="listError" @refresh="loadModels" />
        <small v-if="form.purpose==='rewrite'">填写推理服务接受的模型名称。对外接口统一使用 rewrite。</small>
        <details v-if="form.purpose==='general'" class="optional" :open="optionsOpen" @toggle="optionsOpen = $event.target.open">
          <summary>可选参数 <small>留空使用模型服务默认值</small></summary>
          <div class="pair">
            <label>温度<input type="number" v-model.number="form.temperature" step="any" placeholder="服务默认"></label>
            <label>最大输出长度<input type="number" v-model.number="form.maxTokens" step="1" placeholder="服务默认"></label>
          </div>
        </details>
        <div class="pair">
          <SwitchSetting v-model="form.enabled" label="启用渠道" description="关闭后暂停接收新请求。"/>
          <SwitchSetting v-model="form.isDefault" :disabled="!form.enabled" :label="form.purpose==='rewrite'?'设为首选':'设为默认'" :description="form.purpose==='rewrite'?'优先使用这台服务器。':'校对时优先选中这个模型。'"/>
        </div>
        <div v-if="result" class="probe-result" :class="result.ok ? 'green' : 'red'" role="status">
          <component :is="result.ok ? CheckCircle2 : CircleAlert" />
          <span>{{ result.ok ? '模型响应正常 · ' + result.latencyMs + ' ms' : failure(result,'测试失败') }}</span>
        </div>
      </div>
      <footer class="channel-footer">
        <button type="button" class="secondary test" :disabled="busy || probing || fetching || !form.model.trim() || !form.baseUrl"
          title="向选中的模型发送一条简短的测试消息" @click="testDraft">
          <LoaderCircle v-if="probing" class="rotating" /><Radio v-else />{{ probing ? '测试中…' : '测试模型' }}
        </button>
        <button class="secondary" type="button" :disabled="busy" @click="back">返回</button>
        <button class="primary" :disabled="busy || probing || fetching || !form.model.trim() || !form.name">保存渠道</button>
      </footer>
    </form>
    <template v-else>
      <div class="category" role="group" aria-label="按用途查看">
        <button v-for="[id,label] of [['rewrite','改写渠道'],['general','通用渠道']]" :key="id" :aria-label="label" :aria-pressed="purpose===id" :disabled="busy" @click="switchTab(id)">
          {{label}} <span>{{ w.channels.filter(c=>c.purpose===id).length }}</span>
        </button>
      </div>
      <div class="group-info">
        <div><b>{{rewrite?'改写渠道自动分配':'通用模型'}}</b>
          <p>{{rewrite?'优先使用首选服务器，满载后自动分配到其他服务器。全部繁忙时按顺序等待。':'供文章校对等业务单独选择。选择某个模型后，只向该渠道发送内容。'}}</p>
        </div>
        <div class="figures">
          <OutputSpeed v-if="rewrite" :speed="w.load?.rewriteSpeed"/>
          <span v-if="rewrite">处理中 <strong>{{w.load?.articles?.total??'—'}}</strong> 篇</span>
          <span v-if="rewrite">其中 API <strong>{{w.load?.articles?.api??'—'}}</strong> 篇</span>
          <span v-if="rewrite&&w.load?.batches?.active">API 批次 <strong>{{w.load.batches.active}}</strong> · 待开始 <strong>{{w.load.batches.pending}}</strong> 篇</span>
          <span>已启用 <strong>{{enabledCount}}</strong> / {{rows.length}}</span>
          <span>并发占用 <strong>{{w.load?inUse:'—'}} / {{capacity}}</strong></span>
          <span v-if="rewrite">排队片段 <strong>{{w.load?.rewrite?.waiting??'—'}}</strong></span>
        </div>
      </div>
      <div v-if="!rows.length" class="empty-list">
        <Cpu/><b>{{rewrite?'添加第一台改写服务器':'添加第一个通用渠道'}}</b>
        <p>{{rewrite?'使用兼容 OpenAI 的模型服务地址，例如 http://127.0.0.1:8080/v1。':'可接入 DeepSeek、Qwen 等支持对话的模型。'}}</p>
        <button class="primary" @click="edit()">添加{{rewrite?'改写':'通用'}}渠道</button>
      </div>
      <div class="fields channel-list">
        <article v-for="c in rows" :key="c.id" class="item" :class="{offline:!checked(c)}" :aria-label="displayName(c)">
          <div class="channel-head">
            <Cpu class="device"/>
            <b :title="displayName(c)">{{ displayName(c) }}</b>
            <span v-if="c.isDefault&&checked(c)" class="preferred"><Star/>{{priority}}</span>
            <button type="button" class="power" role="switch" :aria-label="'启用 '+displayName(c)"
              :aria-checked="checked(c)" :aria-busy="switching(c)" :aria-disabled="busy"
              :title="c.enabled?'停用后不再分配新请求，正在执行的请求会继续完成':'启用后可以接收新请求'"
              @click="changeState(c,{enabled:!c.enabled})">
              <span>{{powerLabel(c)}}</span>
              <span class="track" aria-hidden="true"><i><LoaderCircle v-if="switching(c)" class="rotating"/></i></span>
            </button>
          </div>
          <div><p>{{rewrite?'对外别名 · rewrite':c.model}}</p><small>{{c.baseUrl}}</small></div>
          <div class="load-info">
            <small :class="{red:c.enabled&&loadOf(c)?.retryInMs}">{{activity(c)}}</small>
            <OutputSpeed v-if="c.enabled||loadOf(c)?.active" :speed="loadOf(c)?.speed"/>
            <small>{{c.enabled?'并发 '+(loadOf(c)?.active??'—')+' / '+c.maxConcurrency:'并发上限 '+c.maxConcurrency+' 路'}}</small>
          </div>
          <div class="meter"><i :style="{width:Math.min(100,(loadOf(c)?.active||0)*100/c.maxConcurrency)+'%'}"/></div>
          <div class="inline actions">
            <button :disabled="busy || !!testing" @click="test(c.id)"><Radio/>{{testing===c.id?'测试中…':'测试连接'}}</button>
            <button v-if="c.enabled&&!c.isDefault" :disabled="busy" @click="changeState(c,{isDefault:true})"><Star/>设为{{priority}}</button>
            <span class="grow"/>
            <button :disabled="busy" @click="edit(c)"><Pencil/>编辑</button>
            <button aria-label="删除渠道" class="icon danger" :disabled="busy" @click="remove(c)"><Trash2/></button>
          </div>
          <small v-if="tests[c.id]" :class="tests[c.id].ok?'green':'red'">{{tests[c.id].ok?'连接正常 · '+tests[c.id].latencyMs+' ms':tests[c.id].error || '连接失败 '+tests[c.id].status}}</small>
        </article>
      </div>
      <p v-if="rows.length" class="caption">每 2 秒更新一次，仅统计经此写作台发出的模型请求。每个片段占用一路，不含连接测试。速度为并发输出合计，标注「约」表示含估算值。</p>
    </template>
  </WorkspacePage>
</template>

<style scoped>
.category,.group-info,.figures,.load-info,.empty-list{display:flex;align-items:center;gap:12px}
.category{gap:4px;display:inline-flex;background:#e6edee;border-radius:11px;padding:4px}
.category button{padding:6px 16px;color:#596972}
.category button[aria-pressed=true]{background:white;color:#007c6a;box-shadow:0 1px 3px #22383919;font-weight:600}
.category span{font-size:12px;color:inherit;opacity:.8}
.group-info{margin:20px 0;justify-content:space-between;flex-wrap:wrap}
.group-info b{font-size:17px}
.group-info p,.empty-list p,.caption{font-size:13px;color:#627582;margin:5px 0;overflow-wrap:anywhere}
.figures{gap:18px;flex-wrap:wrap;font-size:13px;color:#61727c;font-variant-numeric:tabular-nums}.figures strong{color:var(--accent);font-size:17px;margin-left:4px}
.load-info{justify-content:space-between;flex-wrap:wrap;gap:5px;margin-top:8px}.item:not(.offline) .load-info small:first-child:not(.red){color:#007b68}
.meter{border-radius:5px;height:5px;background:#edf1f2;overflow:hidden}.meter i{display:block;height:100%;background:#0a917d}
.caption{margin-top:14px}.empty-list{padding:48px 18px;flex-direction:column;text-align:center;background:white;border:1px dashed #c9d9d9;border-radius:14px}
.empty-list svg{color:var(--accent);width:28px;height:28px}
.channel-head,.preferred{display:flex;align-items:center;gap:8px}
.channel-head b{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.channel-head .device{color:var(--accent);width:19px;height:19px}
.preferred{gap:3px;flex:none;color:#077663;background:#e6f6f1;padding:2px 7px;border-radius:6px;font-size:12px;font-weight:550}
.preferred svg{width:12px;height:12px;fill:currentColor}
.power{flex:none;margin-left:auto;padding:6px 5px;gap:8px;border:0;min-height:36px;color:#61717e;font-size:13px}
.power[aria-checked=true]{color:#067560}
.power[aria-checked=false]:hover:enabled{color:#4b606b;background:#eaf0f2}
.power[aria-disabled=true]{cursor:wait}
.power .track{position:relative;background:#a2b1bb;width:39px;height:22px;border-radius:22px}
.power[aria-checked=true] .track{background:var(--accent)}
.power i{display:grid;place-items:center;width:16px;height:16px;background:white;position:absolute;top:3px;left:3px;border-radius:50%;box-shadow:0 1px 3px #1d35433d}
.power i svg{width:13px;height:13px;stroke-width:2.5}
.power[aria-checked=true] i{transform:translateX(17px)}
.channel-list .item.offline{background:#f8fafb;border-color:#dce5e8}
.offline .channel-head b,.offline .channel-head .device,.offline p,.offline .load-info small{color:#687985}
.offline .meter i{background:#94a5ae}
@media(prefers-reduced-motion:no-preference){
  .channel-list button:not(.power),.category button{transition:opacity .15s,background-color .16s,color .16s}
  .power i{transition:transform .22s cubic-bezier(.2,.8,.2,1)}
  .power .track,.meter i{transition:background-color .2s}
  .power,.channel-head b,.device,.item p{transition:color .2s,background-color .2s}
  .channel-list .item{transition:background-color .28s,border-color .28s}
  .preferred{animation:reveal-badge .24s ease-out}
  @keyframes reveal-badge{from{opacity:0;transform:translateY(3px)}}
}
@media(prefers-reduced-motion:reduce){.power,.power .rotating{transition:none;animation:none}}
.help{padding:10px 14px;background:var(--faint);border-radius:9px;line-height:1.7}
.capacity-field{display:grid;gap:5px;min-width:0}.capacity-field input{min-width:0;flex:1}
.capacity-field .secondary,.slot-result .secondary{padding:6px 10px;font-size:13px;color:var(--accent);gap:5px}
.slot-result{flex-wrap:wrap;margin-top:7px;color:#086958;font-size:13px}.slot-result .secondary{margin-left:auto;min-height:28px;padding-block:3px}
.channel-fields small{display:block}.channel-list .item button:not(.power){font-size:13px;padding-inline:6px}
@media(max-width:560px){.pair{grid-template-columns:minmax(0,1fr)}.category button{padding:5px 9px}.figures{gap:10px}.group-info{margin:14px 0}.figures strong{font-size:14px}}

.channel-list {grid-template-columns:repeat(auto-fill,minmax(min(100%,388px),1fr));gap:16px}
.channel-list .item {container-type:inline-size;align-content:start;gap:8px;padding:14px 18px}
.item .inline { flex-wrap:wrap }
.item .inline b { min-width:0;flex-shrink:1 }
.item .inline.actions { border-top:1px solid var(--line);padding-top:10px }
@container(max-width:320px){
  .channel-head{gap:5px}.channel-head .device,.preferred svg,.actions button:not(.icon) svg{display:none}
  .power{font-size:12px;padding-inline:2px;gap:5px}.preferred{padding-inline:4px}
  .channel-list .item .actions button{padding-inline:4px;font-size:12px}
}
.item>button {justify-self:start;color:var(--accent)}
form{max-width:800px;border:1px solid var(--line);border-radius:14px;padding:22px;background:white}
.channel-fields { gap:16px; }
.channel-secret{display:grid;grid-template-columns:minmax(0,1fr);gap:7px}
.key-note { color:#895907; }
.optional { border-block:1px solid var(--line); padding:12px 0; }
.optional small { margin-left:8px; }
.optional .pair { margin-top:12px; }
.probe-result { display:flex; align-items:center; gap:8px; border-radius:8px; padding:8px 11px; }
.channel-footer .test { margin-right:auto; color:var(--accent); }
.rotating { animation:spin 1s linear infinite; }
@media(max-width:450px) {
  form{padding:12px}form .channel-footer { padding:0; gap:5px;flex-wrap:wrap; }
  .channel-footer button { font-size:13px; padding:8px 9px; }
}
</style>
