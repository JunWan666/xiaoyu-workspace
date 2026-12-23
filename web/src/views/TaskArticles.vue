<script setup>
import {computed,ref,watch} from 'vue';
import {ChevronDown,Copy,Search} from 'lucide-vue-next';
import {api} from '../api.js';
import {copyText} from '../ui.js';
import OutputSpeed from '../OutputSpeed.vue';

const {task}=defineProps({task:Object});
const q=ref(''),status=ref(''),opened=ref(null),article=ref(null),error=ref('');
const names={waiting:'排队中',running:'执行中',completed:'已完成',failed:'失败',cancelled:'已取消'};
const title=item=>item.filename||item.title||item.id;
const rows=computed(()=>{
  const query=q.value.trim().toLowerCase();
  return task.items.filter(item=>(!status.value||status.value===item.status)&&
    [item.id,item.item_task_id,item.title,item.filename].some(v=>v?.toLowerCase().includes(query)));
});
const current=computed(()=>rows.value.find(item=>item.index===opened.value));
const speed=item=>item.speed?{tokens:item.speed.output_tokens,tokensPerSecond:item.speed.tokens_per_second,estimated:item.speed.estimated}:
  item.progress?.tokensPerSecond!=null?item.progress:null;
function toggle(item){opened.value=opened.value===item.index?null:item.index;}
watch(()=>current.value&&[current.value.item_task_id,current.value.status,current.value.attempts].join('/'),async(key,_,cleanup)=>{
  article.value=null;error.value='';
  if(!key){opened.value=null;return;}
  const controller=new AbortController();
  cleanup(()=>controller.abort());
  try{
    const value=await api.managedItem(task.task_id,current.value.index,controller.signal);
    if(!controller.signal.aborted)article.value=value;
  }catch(e){if(!controller.signal.aborted)error.value=e.message;}
});
</script>

<template>
  <section class="articles" aria-label="批次内文章">
    <header>
      <h2>文章明细 <small>{{rows.length}} 篇</small></h2>
      <label><Search/><input type="search" v-model="q" placeholder="标题、文件名或文章 ID" aria-label="搜索批次内文章"></label>
      <select v-model="status" aria-label="文章状态">
        <option value="">全部状态</option>
        <option v-for="(name,key) in names" :key="key" :value="key">{{name}}</option>
      </select>
    </header>
    <p v-if="!rows.length" class="message-text">没有符合条件的文章</p>
    <article v-for="item in rows" :key="item.item_task_id" class="article-row">
      <div class="summary">
        <small class="index">{{item.index+1}}</small>
        <div class="name">
          <button class="title" :title="title(item)" @click="toggle(item)">{{title(item)}}</button>
          <button class="item-id" :title="item.item_task_id" :aria-label="'复制文章任务 ID '+(item.index+1)" @click="copyText(item.item_task_id,'已复制文章任务 ID')">
            {{item.item_task_id}}<Copy/>
          </button>
        </div>
        <div class="metrics">
          <OutputSpeed v-if="speed(item)" :average="!!item.speed" :speed="speed(item)"/>
          <small v-if="item.attempts">第 {{item.attempts}} 次</small>
          <small v-if="item.status==='running'&&item.progress?.total">{{item.progress.processed}} / {{item.progress.total}} 段 · {{item.progress.percent}}%</small>
          <span :class="item.status">{{names[item.status]}}</span>
        </div>
        <button class="expand" :aria-expanded="item.index===opened" @click="toggle(item)">
          {{item.index===opened?'收起':item.status==='completed'?'查看对照':'查看原文'}}<ChevronDown/>
        </button>
      </div>
      <p class="issue" v-if="item.error">{{item.error.message}}</p>
      <div v-if="item.index===opened" class="preview">
        <p v-if="error" role="alert">{{error}}</p>
        <p v-else-if="!article" class="message-text">正在读取文章…</p>
        <div class="compare" v-else>
          <section>
            <div class="caption"><b>原文</b>
              <button v-if="article.original" @click="copyText(article.original,'已复制原文')"><Copy/>复制原文</button>
            </div>
            <pre v-if="article.original" tabindex="0">{{article.original}}</pre>
            <p v-else class="message-text">{{article.original===null?'原文未保留，或所关联的历史文档已删除。':'这篇文章没有正文。'}}</p>
          </section>
          <section>
            <div class="caption"><b>改写净稿</b>
              <button v-if="article.result" @click="copyText(article.result.text,'已复制改写结果')"><Copy/>复制改写结果</button>
            </div>
            <pre v-if="article.result" tabindex="0">{{article.result.text}}</pre>
            <p v-else class="message-text">{{item.status==='running'||item.status==='waiting'?'改写完成后会自动显示净稿。':'本篇没有可用的改写结果。'}}</p>
          </section>
        </div>
      </div>
    </article>
  </section>
</template>

<style scoped>
.articles{background:#fff;border:1px solid var(--line);border-radius:12px;overflow:hidden}
.articles *{min-width:0}
header,.summary,.metrics,.caption,label{display:flex;align-items:center;gap:12px}
header{padding:14px 18px;flex-wrap:wrap}
h2{font-size:16px;margin-right:auto}
h2 small{font-weight:400;margin-left:5px}
label,select{border:1px solid #d5e1e4;border-radius:7px;height:35px;font-size:13px;padding:0 9px;background:white;color:#607886}
label{gap:7px}
label:focus-within{border-color:var(--accent)}
input{border:0;outline:0;color:#254350}
article{border-top:1px solid var(--line);padding:13px 18px}
.index{flex:none;width:26px;text-align:center}
.name{flex:1}
.name button{padding:0;justify-content:flex-start}
.title{display:block;max-width:100%;min-height:25px;overflow:hidden;text-overflow:ellipsis;font-weight:550;text-align:left;color:#294451}
.item-id{min-height:21px;white-space:normal;text-align:left;overflow-wrap:anywhere;font:12px/1.5 ui-monospace,Consolas,monospace;color:#677e8d}
.item-id svg,.caption svg{width:13px}
.metrics{gap:15px;font-size:13px;flex-wrap:wrap;justify-content:flex-end}
.running{color:#1b6ea7}
.completed{color:#037561}
.waiting{color:#916424}
.cancelled,.message-text{color:#728592}
.failed,.issue,[role=alert]{color:#b74736}
.expand,.caption button{min-height:31px;font-size:13px;color:#047462;background:#ebf8f4;gap:4px;padding:4px 8px}
.expand{flex:none}
.expand[aria-expanded=true] svg{transform:rotate(180deg)}
.issue{font-size:13px;overflow-wrap:anywhere;margin:6px 0 0 38px}
.preview{margin:14px 0 2px 38px}
.compare{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.compare section{border:1px solid var(--line);border-radius:10px;background:#fcfdfd}
.caption{justify-content:space-between;background:#f4f8f9;min-height:43px;padding:5px 12px}
pre{font:inherit;line-height:1.9;white-space:pre-wrap;overflow-wrap:anywhere;padding:14px;margin:0;max-height:55dvh;overflow:auto;scrollbar-width:thin}
.message-text{padding:18px;font-size:13px}
@media(max-width:900px){
  .summary{flex-wrap:wrap;gap:7px}.name{flex-basis:80%}
  .metrics{margin-left:32px;gap:8px;flex:1 1 45%;justify-content:flex-start}
}
@media(max-width:650px){
  header,article{padding:12px 10px}
  header{gap:6px}
  h2{width:100%}
  label{flex:1}
  input{width:100%}
  .index{width:15px}
  .metrics,.issue{margin-left:22px}
  .preview{margin-left:0}
  .compare{grid-template-columns:minmax(0,1fr)}
  .item-id{font-size:11px}
}
</style>
