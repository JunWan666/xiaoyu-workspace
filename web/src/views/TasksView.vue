<script setup>
import {computed,onMounted,onUnmounted,ref,watch} from 'vue';
import {useRoute,useRouter} from 'vue-router';
import {ArrowLeft,CheckCircle2,ChevronLeft,ChevronRight,CircleAlert,CircleSlash,Clock3,Copy,Download,Layers3,ListChecks,LoaderCircle,RefreshCw,Search,Trash2} from 'lucide-vue-next';
import {api} from '../api.js';
import {syncManagedTasks} from '../useBatch.js';
import {copyText,dateText,notify} from '../ui.js';
import WorkspacePage from '../WorkspacePage.vue';
import OutputSpeed from '../OutputSpeed.vue';
import TaskArticles from './TaskArticles.vue';

const {workspace:w}=defineProps({workspace:Object});
const emit=defineEmits(['close']);
const route=useRoute(),router=useRouter();
const id=computed(()=>route.params.id||'');
const statuses={queued:'排队中',running:'执行中',completed:'已完成',partial:'部分失败',failed:'失败',cancelled:'已取消'};
const cards=[['all','全部批次',Layers3],['queued','排队中',Clock3],['running','执行中',LoaderCircle],
  ['completed','已完成',CheckCircle2],['failed','失败批次',CircleAlert],['cancelled','已取消',CircleSlash]];
const q=ref(''),source=ref(''),status=ref('all'),page=ref(1),selected=ref(new Set());
const listing=ref(null),detail=ref(null),error=ref(''),pending=ref(false),action=ref(''),now=ref(Date.now());
const busy=computed(()=>!!action.value);
const rows=computed(()=>listing.value?.tasks||[]);
const pages=computed(()=>Math.max(1,Math.ceil((listing.value?.total||0)/(listing.value?.limit||20))));
const live=t=>!!(t.waiting||t.running);
const selectable=computed(()=>rows.value.filter(t=>!live(t)).map(t=>t.task_id));
const all=computed(()=>!!selectable.value.length&&selectable.value.every(key=>selected.value.has(key)));
const ended=t=>t.completed+t.failed+t.cancelled;
const percent=t=>(100*ended(t)+(t.progress?.percent||0))/t.total;
const badge=t=>t.source==='web'?'网页':'API';
function duration(t){
  const ms=Math.max(0,(live(t)?now.value:Date.parse(t.updated_at))-Date.parse(t.created_at));
  if(ms<1000&&!live(t))return ms+' ms';
  const seconds=Math.floor(ms/1000);
  return seconds<60?seconds+' 秒':seconds<3600?Math.floor(seconds/60)+' 分 '+seconds%60+' 秒':
    Math.floor(seconds/3600)+' 小时 '+Math.floor(seconds%3600/60)+' 分';
}
function back(){
  if(!id.value)return emit('close');
  if(window.history.state?.back==='/tasks')router.back();
  else router.replace('/tasks');
}
defineExpose({busy,back});
function selectAll(){selected.value=new Set(all.value?[]:selectable.value);}
function resetFilters(){q.value='';source.value='';status.value='all';page.value=1;}

let request,timer,disposed=false;
function schedule(delay){
  clearTimeout(timer);
  request?.abort();
  timer=setTimeout(refresh,delay);
}
async function refresh(){
  clearTimeout(timer);
  if(disposed||document.hidden)return;
  request?.abort();
  const controller=request=new AbortController();
  const current=id.value;
  pending.value=true;
  try{
    const result=current?await api.managedTask(current,controller.signal):
      await api.managedTasks({q:q.value.trim(),status:status.value==='all'?'':status.value,source:source.value,page:page.value},controller.signal);
    if(controller.signal.aborted||disposed)return;
    if(current)detail.value=result;
    else{
      listing.value=result;
      page.value=result.page;
      for(const key of selected.value)if(!selectable.value.includes(key))selected.value.delete(key);
    }
    error.value='';now.value=Date.now();
  }catch(e){
    if(controller.signal.aborted)return;
    error.value=e.message;
    if(current&&e.status===404)detail.value=null;
  }finally{
    if(!controller.signal.aborted&&!disposed){
      pending.value=false;
      if(!current||!detail.value||live(detail.value)||error.value)timer=setTimeout(refresh,2000);
    }
  }
}
watch([q,source,status],([term],[old])=>{
  selected.value.clear();page.value=1;schedule(term===old?0:250);
});
watch(page,()=>{selected.value.clear();schedule(0);});
watch(id,()=>{
  selected.value.clear();error.value='';detail.value=null;
  schedule(0);
});
function visibility(){if(!document.hidden)refresh();}
onMounted(()=>{document.addEventListener('visibilitychange',visibility);refresh();});
onUnmounted(()=>{
  disposed=true;request?.abort();clearTimeout(timer);
  document.removeEventListener('visibilitychange',visibility);
});

async function manage(kind,task){
  if(busy.value)return;
  const ids=task?[task.task_id]:[...selected.value];
  if(!ids.length)return;
  if(kind==='remove'&&!confirm('确认永久清理所选 '+ids.length+' 个批次及其原文、结果和请求去重记录？清理后调用方无法再取回结果。文档历史不受影响。'))return;
  if(kind==='cancel'&&!confirm('确认取消批次 '+task.task_id+'？正在处理和排队的文章将停止，已完成的结果会保留。'))return;
  action.value='正在处理…';
  try{
    if(kind==='remove'){
      await api.removeTasks(ids);
      selected.value.clear();
      notify('已清理 '+ids.length+' 个批次');
    }else if(kind==='cancel'){
      await api.cancelTask(ids[0]);notify('已停止未完成项');
    }else{
      await api.retryTask(ids[0]);notify('失败项已重新排队');
    }
    syncManagedTasks(w.batch,kind,ids);
  }catch(e){notify(e.message,true);}
  finally{action.value='';await refresh();}
}
async function download(task){
  if(busy.value||!task.completed)return;
  action.value='正在打包…';
  try{
    const {zipSync,strToU8}=await import('fflate');
    const data=await api.managedTask(task.task_id);
    const entries=(await api.managedResults(task.task_id)).results.filter(item=>item.ok);
    if(!entries.length)throw Error('还没有可用的净稿。');
    const files=Object.create(null);
    for(const {result,index} of entries){
      const item=data.items[index];
      const name=(item.filename||item.title||item.id).split(/[\\/]/).pop()
        .replace(/\.(txt|md|markdown|html?|docx)$/i,'').replace(/[<>:"|?*\x00-\x1f]/g,'_').slice(0,90)||'文章';
      const ext=result.format==='html'?'html':result.format==='markdown'||result.genre==='tutorial'?'md':'txt';
      files[String(item.index+1).padStart(3,'0')+'-'+name+'-改写.'+ext]=strToU8(result.text);
    }
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([zipSync(files,{level:0})],{type:'application/zip'}));
    a.download='改写结果-'+task.task_id.slice(0,8)+'.zip';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  }catch(e){notify('下载失败，'+e.message,true);}
  finally{action.value='';}
}
</script>

<template>
  <WorkspacePage class="task-manager" title="任务管理" :busy="busy" @back="emit('close')">
    <template #actions>
      <span class="sync-time" v-if="action" role="status">{{action}}</span>
      <small v-else-if="!id||detail&&live(detail)" class="sync-time">每 2 秒更新</small>
      <button class="refresh" :disabled="pending||busy" @click="refresh"><RefreshCw/>刷新</button>
    </template>
    <div class="manager-content">
      <div class="load-line">
        <b><i/>改写渠道</b>
        <span>并发占用 <strong>{{w.load?.rewrite?.active??'—'}} / {{w.load?.rewrite?.capacity??'—'}}</strong> 路</span>
        <span>排队片段 <strong>{{w.load?.rewrite?.waiting??'—'}}</strong></span>
        <OutputSpeed :speed="w.load?.rewriteSpeed"/>
        <small>含单篇和批量请求</small>
        <RouterLink to="/channels/rewrite">查看渠道<ChevronRight/></RouterLink>
      </div>
      <p v-if="error" class="issue" role="alert">{{error}}</p>
      <template v-if="!id">
        <p v-if="listing?.suspended" role="alert" class="issue">队列已暂停，请检查存储空间并重启服务。</p>
        <div class="stat-cards" aria-label="按批次状态筛选">
          <button v-for="[key,label,icon] in cards" :key="key" :class="key" :aria-pressed="status===key"
            :title="key==='failed'?'包括部分失败和全部失败的批次':undefined"
            :disabled="busy" :aria-label="label" @click="status=key">
            <component :is="icon"/><span>{{label}}</span><strong>{{listing?.counts[key]??'—'}}</strong>
          </button>
        </div>
        <div class="table-panel">
          <div class="filters">
            <label><Search/><input type="search" v-model="q" maxlength="512" placeholder="搜索任务 ID、文章 ID、标题或文件名" aria-label="搜索任务" :disabled="busy"></label>
            <select v-model="source" :disabled="busy" aria-label="任务来源">
              <option value="">全部来源</option><option value="web">网页</option><option value="api">API</option>
            </select>
            <button v-if="q||source||status!=='all'" :disabled="busy" @click="resetFilters">重置筛选</button>
            <span class="grow"></span>
            <small v-if="selected.size">已选 {{selected.size}} 批</small>
            <button class="cleanup" :disabled="busy||!selected.size" @click="manage('remove')"><Trash2/>批量清理</button>
          </div>
          <div class="task-grid headings">
            <input type="checkbox" aria-label="全选本页已结束批次" :indeterminate="!!selected.size&&!all" :checked="all" :disabled="busy||!selectable.length" @change="selectAll">
            <span>批次 / 任务 ID</span><span>来源</span><span>状态</span><span>已结束 / 总篇数</span><span>提交时间 · 耗时</span><span>操作</span>
          </div>
          <article class="task-grid task-row" v-for="task in rows" :key="task.task_id" :class="{chosen:selected.has(task.task_id)}">
            <input type="checkbox" :aria-label="'选择批次 '+task.task_id" v-model="selected" :value="task.task_id" :disabled="busy||live(task)">
            <div class="task-title">
              <RouterLink :to="'/tasks/'+task.task_id" :title="task.title">{{task.title}}</RouterLink>
              <button class="copy-id" :title="task.task_id" :aria-label="'复制批次 ID '+task.task_id" @click="copyText(task.task_id,'已复制批次 ID')"><code>{{task.task_id.slice(0,8)}}…{{task.task_id.slice(-6)}}</code><Copy/></button>
            </div>
            <span class="source" :class="task.source">{{badge(task)}}</span>
            <span class="flag" :class="task.status">{{statuses[task.status]}}</span>
            <div class="progress">
              <div><b>{{ended(task)}} / {{task.total}}</b><small v-if="task.current">第 {{task.current}} 篇 {{task.progress?.percent??0}}%</small><small v-else-if="task.failed" class="failure">{{task.failed}} 失败</small></div>
              <div class="track"><i :style="{width:percent(task)+'%'}" :class="task.status"/></div>
            </div>
            <div class="time">{{dateText(task.created_at)}}<small>{{duration(task)}}</small></div>
            <div class="actions">
              <RouterLink :to="'/tasks/'+task.task_id">详情</RouterLink>
              <button :disabled="!task.completed||busy" title="打包下载已完成的净稿" @click="download(task)"><Download/>下载</button>
              <button v-if="live(task)" class="cancel" :disabled="busy" @click="manage('cancel',task)">取消</button>
              <button v-else-if="task.failed" :disabled="busy" @click="manage('retry',task)">重试失败项</button>
            </div>
          </article>
          <div v-if="!rows.length" class="no-tasks">
            <ListChecks/>
            <b>{{!listing&&pending?'正在加载任务…':error?'无法加载任务':q||source||status!=='all'?'没有符合条件的批次':'暂无异步任务'}}</b>
            <template v-if="!error&&!q&&!source&&status==='all'">
              <span>网页批量改写和 API 异步任务会显示在这里。</span>
              <div class="actions"><RouterLink to="/batch">批量导入文章</RouterLink><RouterLink to="/api-docs/tasks">查看异步接口</RouterLink></div>
            </template>
          </div>
          <div class="pagination">
            <small>共 {{listing?.total??0}} 批 · 结束后保留 7 天</small>
            <span class="grow"></span>
            <button aria-label="上一页" :disabled="page===1||busy" @click="page--"><ChevronLeft/></button>
            <span>{{page}} / {{pages}}</span>
            <button aria-label="下一页" :disabled="page>=pages||busy" @click="page++"><ChevronRight/></button>
          </div>
        </div>
      </template>
      <template v-else>
        <div class="detail-heading">
          <button class="secondary" :disabled="busy" @click="back"><ArrowLeft/>返回列表</button>
          <template v-if="detail">
            <span class="source" :class="detail.source">{{badge(detail)}}</span>
            <button class="copy-id" aria-label="复制批次 ID" @click="copyText(id,'已复制批次 ID')"><code>{{id}}</code><Copy/></button>
            <span class="flag" :class="detail.status">{{statuses[detail.status]}}</span>
            <span class="grow"></span>
            <button class="secondary" :disabled="busy||!detail.completed" @click="download(detail)"><Download/>下载已完成净稿</button>
            <button v-if="live(detail)" class="stop" :disabled="busy" @click="manage('cancel',detail)">取消任务</button>
            <button v-else-if="detail.failed" class="primary" :disabled="busy" @click="manage('retry',detail)">重试失败项</button>
          </template>
        </div>
        <div v-if="detail" class="description">
          <span v-if="detail.request_id">请求 ID {{detail.request_id}}</span>
          <span>提交于 {{dateText(detail.created_at)}}</span><span>耗时 {{duration(detail)}}</span>
          <span v-if="detail.expires_at">保留至 {{dateText(detail.expires_at)}}</span>
          <span>成功 {{detail.completed}} / {{detail.total}} 篇</span><span>执行中 {{detail.running}}</span>
          <span>排队 {{detail.waiting}}</span><span :class="{failure:detail.failed}">失败 {{detail.failed}}</span>
          <span v-if="detail.cancelled">已取消 {{detail.cancelled}}</span>
        </div>
        <TaskArticles v-if="detail" :key="id" :task="detail"/>
        <p v-else-if="!error">正在加载批次…</p>
      </template>
    </div>
  </WorkspacePage>
</template>

<style scoped>
.manager-content{min-width:0;display:flex;flex-direction:column;gap:16px;--quiet:#617883}
.manager-content *{min-width:0}
.load-line,.load-line b,.actions,.progress>div,.filters,.filters label,.pagination,.detail-heading,.description,a{display:flex;align-items:center;gap:10px}
.manager-content button,.refresh{font-size:13px;min-height:32px;padding:5px 9px}
.manager-content a{color:#047563;text-decoration:none;gap:4px}
.manager-content a:hover{text-decoration:underline}
.load-line{flex-wrap:wrap;gap:8px 26px;font-size:13px;color:#496371}
.load-line b{color:#243f4b;gap:8px;font-size:15px}
.load-line i{width:8px;height:8px;border-radius:50%;background:#09947e;box-shadow:0 0 0 4px #e0f4ef}
.load-line a{margin-left:auto}
.load-line strong{color:#203e4b;font-weight:650}
.stat-cards{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:12px}
.stat-cards button{display:grid;grid-template-columns:auto 1fr;justify-items:start;text-align:left;padding:15px 18px;gap:7px 8px;border:1px solid var(--line);background:white;border-radius:12px}
.stat-cards button[aria-pressed=true]{background:#edf9f5;border-color:#62b9ac;color:#067362}
.stat-cards strong{grid-column:1/-1;font-size:25px;line-height:1.15;font-variant-numeric:tabular-nums}
.stat-cards svg{color:#607c8a;width:17px;height:17px}
.stat-cards .completed svg,.stat-cards .all svg{color:#078675}
.stat-cards .running svg{color:#2274ad}
.stat-cards .queued svg{color:#ab741d}
.stat-cards .failed svg,.failure,.manager-content .cancel,.manager-content .cleanup:enabled{color:#b04939}
.issue{background:#fef0ec;color:#a74434;padding:10px 14px;border-radius:8px}
.table-panel{border:1px solid var(--line);border-radius:13px;background:#fff;overflow:hidden}
.filters,.pagination,.detail-heading,.description{flex-wrap:wrap}
.filters{padding:15px 18px}
.filters label,.filters select{border:1px solid #d7e2e6;border-radius:7px;height:37px;padding:0 10px;font-size:13px;background:white;color:#516a78}
.filters label{flex:1 1 260px;max-width:395px;color:#74909c}
.filters input{width:100%;border:0;outline:none;color:#294153}
.filters label:focus-within{border-color:var(--accent)}
.filters .cleanup{border-color:var(--line)}
.task-grid{display:grid;grid-template-columns:18px minmax(158px,1.4fr) 52px 78px minmax(135px,1fr) 110px 184px;align-items:center;gap:15px;padding:12px 18px;border-top:1px solid #eaf0f2}
.headings{background:#f6f9fa;color:#5a707e;font-size:13px;font-weight:550}
.task-grid input{width:16px;height:16px;cursor:pointer;margin:0;accent-color:var(--accent)}
.task-grid input:disabled{cursor:default}
.task-row:hover{background:#fbfdfd}
.task-row.chosen{background:#f1faf7}
.task-title a{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#263f49;font-weight:600}
.manager-content .copy-id{padding:0;gap:6px;font-size:12px;min-height:24px;color:#66808e;white-space:normal;overflow-wrap:anywhere;text-align:left}
.copy-id svg{width:13px;height:13px}
.source,.flag{width:max-content;white-space:nowrap;border-radius:5px;padding:2px 7px;color:#526977;background:#eff3f5;font-size:12px}
.source.api,.flag.running{background:#e8f3ff;color:#1d6499}
.flag.queued{background:#fff6de;color:#996512}
.flag.completed{background:#e5f6ef;color:#087258}
.flag.failed,.flag.partial{background:#fff0ee;color:#af4333}
.progress{max-width:290px}
.progress>div{justify-content:space-between;gap:4px;font-variant-numeric:tabular-nums;font-size:13px}
.progress small,.time small{font-size:12px}
.track{background:#e9eff1;border-radius:8px;overflow:hidden;height:5px;margin-top:7px}
.track i{background:#0d9b83;height:100%}
.track i.cancelled{background:#8da0ac}
.track i.failed,.track i.partial{background:#dc8b53}
.time{font-size:13px}
.time small{display:block}
.actions{gap:12px;font-size:13px}
.actions button{padding:4px 0;gap:4px}
.actions svg{width:14px}
.pagination{padding:9px 15px;border-top:1px solid var(--line);font-size:13px}
.no-tasks{min-height:295px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:11px;color:var(--quiet);padding:18px;text-align:center}
.no-tasks b{color:#314d58;font-size:16px}
.no-tasks>svg{width:37px;height:37px;color:#579c91;stroke-width:1.4}
.description{font-size:13px;color:var(--quiet);gap:6px 18px;overflow-wrap:anywhere}
@media(max-width:1130px){
  .task-grid{gap:9px;padding:11px;grid-template-columns:16px minmax(135px,1fr) 45px 68px minmax(118px,1fr) 93px 158px}
  .actions{gap:7px}
  .stat-cards{gap:7px}
  .stat-cards button{padding:12px}
}
@media(max-width:850px){
  .stat-cards{grid-template-columns:repeat(3,minmax(0,1fr))}
  .headings{display:flex;gap:9px}
  .headings span{display:none}
  .headings:after{content:'全选本页已结束批次'}
  .task-row{grid-template-columns:16px minmax(0,1fr) auto auto;gap:6px 9px}
  .progress,.time,.actions{grid-column:2/-1}
  .progress{max-width:none}
  .time{display:flex;gap:10px;color:var(--quiet);margin-top:4px}
  .actions{gap:15px}
  .filters{padding:12px;gap:6px}
  .filters label{flex:1 1 100%;max-width:none}
  .load-line{gap:7px 14px}
  .load-line small{display:none}
}
@media(max-width:530px){
  .sync-time{display:none}
  .manager-content{gap:12px}
  .manager-content .stat-cards button{padding:9px;gap:4px;font-size:12px}
  .stat-cards strong{font-size:20px}
  .stat-cards svg{width:14px}
  .filters small{display:none}
  .pagination{gap:3px;padding-inline:8px}
  .pagination small{font-size:12px}
  .manager-content .pagination button{padding-inline:4px}
  .manager-content .copy-id{font-size:11px}
  .task-title a{font-size:13px}
  .source,.flag{padding-inline:5px}
  .detail-heading .copy-id{order:3}
  .filters select{height:33px;padding-inline:5px}
}
</style>
