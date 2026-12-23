import {computed,onUnmounted,reactive,ref,watch} from 'vue';
import {api} from './api.js';
import {notify} from './ui.js';

const storageKey='xiaoyu.batch.tasks';
export function syncManagedTasks(batch,action,ids){
  if(action==='remove'){
    try{
      const current=JSON.parse(localStorage.getItem(storageKey)||'[]');
      localStorage.setItem(storageKey,JSON.stringify(current.filter(id=>!ids.includes(id))));
    }catch{}
  }
  batch.change={action,ids};
}
const maxBytes=20*1024**2;
const size=value=>new TextEncoder().encode(JSON.stringify(value)).length;
const requestId=()=>Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join('');

async function article(row){
  const file=row.file;
  const word=/\.docx$/i.test(file.name)?await (await import('./docx.js')).readWord(file):null;
  const text=word?.text??(await file.text()).replace(/\r\n?/g,'\n');
  if(!text.trim())throw Error('正文为空');
  const genre=word?'article':/\.html?$/i.test(file.name)?'html':/\.m(?:d|arkdown)$/i.test(file.name)?'tutorial':'auto';
  const format=word?'text':genre==='tutorial'?'markdown':genre==='html'?'html':'auto';
  return {id:row.key,title:file.name.replace(/\.[^.]+$/,''),filename:row.name,text,genre,format};
}

// 只在预览或导出时读取正文。Word 的原始压缩包不上传，重新打开页面后可以重新指定原文件。
export async function readResult(row){
  if(row.text===undefined){
    const item=await api.batchItem(row.itemId);
    if(!item.result)throw Error('这篇文章还没有可用的结果。');
    row.text=item.result.text;
  }
  return row.text;
}
export async function fillWord(row,file){
  const {readWord}=await import('./docx.js');
  const word=await readWord(file);
  if(file!==row.file){
    const doc=await api.doc(row.id);
    if(doc.versions[0].text!==word.text)throw Error('所选文件的正文和原稿不一致，请重新选择。');
  }
  row.bytes=word.exportBytes(await readResult(row));
  row.file=file;
  row.status='已回填 '+word.count+' 段';
}

export function useBatch(w){
  const rows=ref([]),groups=ref([]),error=ref(''),stopping=ref(false);
  const ready=computed(()=>rows.value.filter(r=>r.done));
  const pending=computed(()=>rows.value.filter(r=>!r.taskId));
  const retryable=computed(()=>groups.value.filter(g=>!g.live&&g.rows.some(r=>r.failed)));
  const current=computed(()=>rows.value.find(r=>r.state==='running'));
  const submitting=computed(()=>w.batch.submitting);
  let disposed=false,streams=0;
  function saveIds(){
    try{
      const ids=groups.value.map(g=>g.id);
      if(ids.length)localStorage.setItem(storageKey,JSON.stringify(ids));
      else localStorage.removeItem(storageKey);
    }catch{error.value='浏览器无法记住任务，请复制批次 ID。';}
  }
  function update(){
    if(disposed)return;
    const running=submitting.value||groups.value.some(g=>g.live);
    const currentIds=rows.value.filter(r=>r.state==='running'&&r.id).map(r=>r.id);
    const completed=ready.value.length,failed=rows.value.filter(r=>r.failed).length;
    if(currentIds.join()!==w.batch.currentIds.join()||completed!==w.batch.completed||failed!==w.batch.failed)w.batch.revision++;
    if(w.batch.running&&!running&&!stopping.value&&w.page!=='batch'){
      notify('批量改写完成 '+completed+' / '+rows.value.length+(failed?'，有未完成的文章，可回到批量页继续':'，可回到批量页下载'),!!failed);
    }
    Object.assign(w.batch,{running,total:rows.value.length,completed,failed,currentIds});
  }
  function add(files){
    if(submitting.value||stopping.value)return;
    error.value='';
    for(const file of files){
      const name=file.webkitRelativePath||file.name;
      if(!/\.(txt|md|markdown|html?|docx)$/i.test(name)||file.size>(/\.docx$/i.test(name)?24:4)*1024**2||!file.size||file.name.startsWith('~$')){
        error.value='已跳过空文件、临时文件、格式不支持或过大的文件。';continue;
      }
      if(rows.value.some(r=>r.name===name&&r.file?.size===file.size&&r.file.lastModified===file.lastModified))continue;
      rows.value.push({key:requestId(),name,file,status:'等待提交'});
    }
  }
  function apply(group,state){
    if(!group.rows.length){
      group.rows=state.items.map(item=>({key:item.item_task_id,name:item.filename||item.title||item.id}));
      rows.value.push(...group.rows);
    }
    for(const item of state.items){
      const r=group.rows[item.index];
      if(r.done)continue;
      const p=item.progress;
      Object.assign(r,{taskId:state.task_id,itemId:item.item_task_id,state:item.status,id:item.document_id,version:item.version_id,
        failed:['failed','cancelled'].includes(item.status),done:item.status==='completed',
        speed:item.speed?{tokens:item.speed.output_tokens,tokensPerSecond:item.speed.tokens_per_second,estimated:item.speed.estimated}:
          item.status==='running'&&p?.tokensPerSecond!=null?p:null});
      if(r.done){
        r.status='已保存';
        if(/\.docx$/i.test(r.name)){
          if(r.file)fillWord(r,r.file).catch(e=>{r.status=e.message;});
          else r.status='待补原文件';
        }
      }else if(item.status==='running'){
        r.status=p?.total?'已处理 '+p.processed+' / '+p.total+' 段 · '+p.percent+'%':'生成中…';
      }else r.status=item.error?.message||(item.status==='cancelled'?'已停止':'等待改写');
    }
    group.live=!!(state.waiting||state.running);
    group.reconnecting=false;
    update();
  }
  function groupFor(id,members=[]){
    const group=reactive({id,rows:members,live:true});
    groups.value.push(group);
    return group;
  }
  // 浏览器同源长连接数有限。至多两条实时订阅，其他批次用状态查询，断线后也先补一次快照。
  async function follow(group,initial){
    group.controller?.abort();
    const controller=group.controller=new AbortController();
    const {signal}=controller;
    let snapshot=initial;
    while(!signal.aborted&&!disposed){
      try{
        const state=snapshot||await api.batchStatus(group.id,signal);
        if(signal.aborted)return;
        apply(group,state);
        if(!group.live)return;
        if(streams<2){
          streams++;
          try{
            const last=await api.batchEvents(group.id,(_,data)=>{if(!signal.aborted)apply(group,data);},signal);
            if(!signal.aborted)apply(group,last);
            return;
          }finally{streams--;}
        }
      }catch(e){
        if(signal.aborted||disposed)return;
        if([401,403,404].includes(e.status)){
          group.live=false;
          error.value=e.message;
          groups.value=groups.value.filter(g=>g!==group);
          rows.value=rows.value.filter(r=>r.taskId!==group.id);
          saveIds();update();return;
        }
        group.reconnecting=true;
      }
      snapshot=null;
      await new Promise(resolve=>setTimeout(resolve,1500));
    }
  }
  async function start(){
    if(!w.channel||submitting.value||stopping.value)return;
    const settings=JSON.parse(JSON.stringify({...w.rewriteSettings(),mdMode:'keep',creationConcurrency:0}));
    const queue=pending.value;
    error.value='';
    w.batch.submitting=true;
    update();
    try{
      await w.checkModel();
      const base={settings,saveToHistory:true};
      const overhead=size({...base,request_id:requestId(),items:[]});
      let items=[],members=[],bytes=overhead;
      async function flush(){
        if(!items.length||disposed)return;
        const body={...base,request_id:requestId(),items};
        // 响应在传输途中丢失时原样重发，服务端按 request_id 去重。
        let task;
        try{task=await api.submitBatch(body);}
        catch(e){if(e.status||disposed)throw e;task=await api.submitBatch(body);}
        const group=groupFor(task.task_id,members);
        saveIds();
        follow(group,task);
        items=[];members=[];bytes=overhead;
      }
      for(const row of queue){
        if(disposed)return;
        row.status='读取中…';
        row.failed=false;
        let item;
        try{item=await article(row);}
        catch(e){row.failed=true;row.status=e.message;continue;}
        const n=size(item)+1;
        if(n+overhead>maxBytes){row.status='单篇内容超过 20 MiB';row.failed=true;continue;}
        if(bytes+n>maxBytes||items.length===100)await flush();
        items.push(item);members.push(row);bytes+=n;row.status='等待提交';
      }
      await flush();
    }catch(e){error.value=e.message;}
    finally{w.batch.submitting=false;update();}
  }
  async function change(stop){
    error.value='';
    const targets=stop?groups.value.filter(g=>g.live):retryable.value;
    if(stop)stopping.value=true;
    else w.batch.submitting=true;
    update();
    try{
      await Promise.all(targets.map(async g=>{
        try{
          await (stop?api.cancelBatch(g.id):api.retryBatch(g.id));
          g.live=true;
          follow(g);
        }catch(e){error.value=e.message;}
      }));
    }finally{stopping.value=false;w.batch.submitting=false;update();}
  }
  function clear(){
    rows.value=[];groups.value=[];error.value='';
    saveIds();update();
  }
  // 管理员可能在另一个页面重试或清理了当前标签页中的批次。
  watch(()=>w.batch.change,({action,ids})=>{
    for(const group of groups.value.filter(g=>ids.includes(g.id))){
      if(action==='remove'){
        group.controller?.abort();
        rows.value=rows.value.filter(r=>r.taskId!==group.id);
        groups.value=groups.value.filter(g=>g!==group);
      }else follow(group);
    }
    update();
  });
  onUnmounted(()=>{
    disposed=true;
    for(const g of groups.value)g.controller?.abort();
  });
  let ids=[];
  try{ids=JSON.parse(localStorage.getItem(storageKey)||'[]');}catch{}
  if(Array.isArray(ids)){
    for(const id of new Set(ids)){
      if(typeof id==='string'&&/^[\da-f-]{36}$/.test(id))follow(groupFor(id));
    }
    update();
  }
  return {rows,groups,ready,pending,current,retryable,error,submitting,stopping,add,start,change,clear};
}
