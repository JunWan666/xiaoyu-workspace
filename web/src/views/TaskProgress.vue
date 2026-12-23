<script setup>
import {computed,onMounted,onUnmounted,ref} from 'vue';
import {Copy,RefreshCw} from 'lucide-vue-next';
import {copyText} from '../ui.js';

const props=defineProps({data:Object,apiKey:String});
const emit=defineEmits(['inspect']);
const current=ref(props.data),error=ref(''),filter=ref(''),pending=ref(false);
const labels={queued:'排队中',waiting:'等待中',running:'处理中',completed:'已完成',partial:'部分失败',failed:'失败',cancelled:'已取消'};
const active=computed(()=>!!(current.value.waiting||current.value.running));
const done=computed(()=>current.value.completed+current.value.failed+current.value.cancelled);
const rows=computed(()=>(current.value.items||current.value.results||[]).filter(item=>!filter.value||item.status===filter.value));
const inspect=(action,id)=>emit('inspect',action,current.value.task_id,id);
const controller=new AbortController();
let timer;
async function poll(){
  clearTimeout(timer);
  if(pending.value||controller.signal.aborted)return;
  pending.value=true;
  error.value='';
  try{
    const headers=props.apiKey.trim()?{Authorization:'Bearer '+props.apiKey.trim()}:{};
    const response=await fetch('/api/v1/rewrite/tasks/'+encodeURIComponent(props.data.task_id),{
      headers,signal:controller.signal,cache:'no-store',
    });
    const value=await response.json();
    if(controller.signal.aborted)return;
    if(!response.ok)throw Error(value.error?.message||'查询任务失败');
    current.value=value;
    if(active.value)timer=setTimeout(poll,2000);
  }catch(e){if(!controller.signal.aborted)error.value=e.message;}
  finally{pending.value=false;}
}
onMounted(()=>{
  if(!props.data.tasks&&!props.data.results&&(active.value||!props.data.items))poll();
});
onUnmounted(()=>{clearTimeout(timer);controller.abort();});
</script>

<template>
  <div class="tasks">
    <template v-if="current.tasks">
      <p v-if="!current.tasks.length">暂无任务，请先提交一批文章。</p>
      <button v-for="task in current.tasks" :key="task.task_id" class="history-row"
        @click="emit('inspect','getRewriteTask',task.task_id)">
        <code>{{task.task_id}}</code>
        <span>{{labels[task.status]}} · 成功 {{task.completed}} / {{task.total}}</span>
      </button>
    </template>
    <template v-else>
      <div class="id-row">
        <code>{{current.task_id}}</code>
        <button class="icon" title="复制任务 ID" aria-label="复制任务 ID" @click="copyText(current.task_id,'已复制任务 ID')"><Copy/></button>
      </div>
      <div class="summary">
        <strong>{{labels[current.status]}}</strong>
        <span>成功 {{current.completed}} / {{current.total}}</span>
        <span>执行 {{current.running}}</span><span>等待 {{current.waiting}}</span>
        <span :class="{failure:current.failed}">失败 {{current.failed}}</span>
        <span v-if="current.cancelled">取消 {{current.cancelled}}</span>
      </div>
      <progress :max="current.total" :value="done" aria-label="任务进度"/>
      <div class="controls-row">
        <button v-if="current.results" @click="inspect('getRewriteTask')">查看进度</button>
        <button v-else @click="inspect('getRewriteResults')">取已完成结果</button>
        <button v-if="active" @click="inspect('streamRewriteTask')">订阅实时进度</button>
        <button v-if="active" class="failure" @click="inspect('cancelRewriteTask')">取消此任务</button>
        <button v-else-if="current.failed" @click="inspect('retryRewriteTask')">重试失败项</button>
        <select v-model="filter" aria-label="筛选文章状态">
          <option value="">全部文章</option>
          <option v-for="key in ['completed','running','waiting','failed','cancelled']" :key="key" :value="key">{{labels[key]}}</option>
        </select>
      </div>
      <div v-if="error" role="alert" class="failure">{{error}} <button :disabled="pending" @click="poll"><RefreshCw/>重新查询</button></div>
      <small v-else-if="active&&!current.results">每 2 秒刷新进度，离开本页后任务仍会继续。</small>
      <small v-else-if="current.results&&active">当前结果为查询时的快照，再次查询可获取新结果。</small>
      <div v-for="item in rows" :key="item.index" class="item-row">
        <div class="summary">
          <code>{{item.id}}</code>
          <button v-if="item.item_task_id" :title="item.item_task_id" :aria-label="'复制文章任务 ID '+item.id" @click="copyText(item.item_task_id,'已复制文章任务 ID')"><Copy/>文章任务 ID</button>
          <span :class="{failure:item.status==='failed'}">{{labels[item.status]}}</span>
          <span v-if="item.status==='running'&&item.progress?.total">{{item.progress.processed}} / {{item.progress.total}} 段 · {{item.progress.percent}}%</span>
          <button v-if="item.result" @click="copyText(item.result.text,'已复制本篇结果')">复制正文</button>
          <button v-else-if="item.status==='completed'" @click="inspect('getRewriteResults',item.id)">查看正文</button>
        </div>
        <p v-if="item.result||item.error">{{item.result?.text||item.error?.message}}</p>
      </div>
      <p v-if="!rows.length&&!pending&&!error">暂无匹配的文章。</p>
    </template>
  </div>
</template>

<style scoped>
.tasks{flex:1 1 0;overflow:auto;min-height:0;font-size:13px;line-height:1.6;padding:10px 14px;scrollbar-width:thin;color:#4c6572;overflow-wrap:anywhere}
.summary,.id-row,.controls-row{display:flex;gap:4px 11px;align-items:center;flex-wrap:wrap;font-variant-numeric:tabular-nums}
strong,button{color:#027564}
code{font:12px/1.5 ui-monospace,Consolas,monospace;color:#244452}
.id-row{flex-wrap:nowrap;justify-content:space-between;margin-bottom:5px}
button{font-size:12px;min-height:26px;padding:2px 5px}
button.icon{min-width:25px}
button svg{width:14px;height:14px}
progress{accent-color:var(--accent);display:block;height:7px;width:100%;margin:5px 0 7px}
.controls-row{margin-bottom:5px;gap:6px}
.controls-row button{background:#ecf8f5;padding-inline:8px}
.controls-row button.failure{background:#fff1ef}
.failure{color:#ac4035}
select{margin-left:auto;border:1px solid var(--line);border-radius:7px;padding:4px;color:var(--text);font-size:12px}
small{font-size:12px}
.item-row,.history-row{border-top:1px solid #e8eff0;padding:7px 0}
.item-row{margin-top:4px}
.item-row code{margin-right:auto;overflow-wrap:anywhere;min-width:0}
.item-row p{white-space:pre-wrap;margin:6px 0}
.history-row{width:100%;text-align:left;justify-content:space-between;flex-wrap:wrap;white-space:normal;gap:6px}
.history-row:first-child{border:0}
</style>
