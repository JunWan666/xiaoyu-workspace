import {createHash,randomUUID} from 'node:crypto';
import {closeSync,existsSync,mkdirSync,openSync} from 'node:fs';
import {join} from 'node:path';

export const maxTaskItems=100;
const retention=7*24*60*60*1000;
const problem=(statusCode,message)=>Object.assign(new Error(message),{statusCode});
const digest=value=>createHash('sha256').update(value).digest('hex');
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const date=ms=>new Date(ms).toISOString();
const itemTaskId=(taskId,index)=>taskId+'.'+(index+1);

function validate(body){
  if(!Array.isArray(body?.items)||body.items.length<1||body.items.length>maxTaskItems){
    throw problem(400,'items 必须包含 1 至 '+maxTaskItems+' 篇文章。');
  }
  const validId=id=>typeof id==='string'&&id.trim()&&id.length<=128;
  if(body.request_id!==undefined&&!validId(body.request_id))throw problem(400,'request_id 必须是 1 至 128 个字符的字符串。');
  if(body.settings!==undefined&&!object(body.settings))throw problem(400,'settings 必须是对象。');
  if(body.model!==undefined&&!validId(body.model))throw problem(400,'model 不能为空。');
  if(body.saveToHistory!==undefined&&typeof body.saveToHistory!=='boolean')throw problem(400,'saveToHistory 必须是布尔值。');
  const ids=new Set();
  for(const [index,item] of body.items.entries()){
    if(!object(item))throw problem(400,'第 '+(index+1)+' 项必须是文章对象。');
    if(item.settings!==undefined&&!object(item.settings))throw problem(400,'文章的 settings 必须是对象。');
    const id=item.id===undefined?String(index+1):item.id;
    if(!validId(id)||ids.has(id))throw problem(400,'文章 id 须为非空字符串，最多 128 个字符，同一任务中不能重复。');
    ids.add(id);
  }
  return [...ids];
}

function summary(row){
  const {task_id,created,updated,total,waiting,running,completed,failed,cancelled}=row;
  const status=running?'running':waiting?'queued':cancelled?'cancelled':
    failed===total?'failed':failed?'partial':'completed';
  return {task_id,status,total,waiting,running,completed,failed,cancelled,
    created_at:date(created),updated_at:date(updated),expires_at:waiting||running?null:date(updated+retention)};
}

// 任务表只存公共设置和状态。正文分篇读写，查询进度不会加载整批原文或结果。
const tables=`
  PRAGMA foreign_keys=ON;
  PRAGMA journal_mode=WAL;
  PRAGMA secure_delete=ON;
  CREATE TABLE IF NOT EXISTS tasks(
    task_id TEXT PRIMARY KEY, owner TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL,
    defaults TEXT NOT NULL, request_id TEXT, fingerprint TEXT, UNIQUE(owner,request_id)
  );
  CREATE TABLE IF NOT EXISTS task_items(
    task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
    idx INTEGER NOT NULL, id TEXT NOT NULL, state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
    input TEXT, output TEXT, error TEXT, PRIMARY KEY(task_id,idx)
  );
  CREATE INDEX IF NOT EXISTS task_state ON task_items(state,task_id,idx);
  CREATE INDEX IF NOT EXISTS task_summary ON task_items(task_id,state);
  CREATE TABLE IF NOT EXISTS task_sources(
    task_id TEXT NOT NULL, idx INTEGER NOT NULL, original TEXT NOT NULL,
    PRIMARY KEY(task_id,idx), FOREIGN KEY(task_id,idx) REFERENCES task_items(task_id,idx) ON DELETE CASCADE
  );
  CREATE VIEW IF NOT EXISTS task_counts AS
    SELECT t.task_id,t.owner,t.created,t.updated,count(*) AS total,
      sum(state='waiting') AS waiting,sum(state='running') AS running,
      sum(state='completed') AS completed,sum(state='failed') AS failed,sum(state='cancelled') AS cancelled
    FROM tasks t JOIN task_items i ON i.task_id=t.task_id GROUP BY t.task_id;
`;

// 一次只从同一任务取一篇。并行任务、同步接口和网页都通过同一个渠道调度器申请片段。
export class RewriteTasks {
  constructor(directory,rewrite,{workers=2,now=Date.now}={}){
    this.directory=directory;
    this.file=join(directory,'rewrite-tasks.sqlite');
    this.rewrite=rewrite;
    this.workers=workers;
    this.now=now;
    this.active=new Map();
    this.closed=false;
  }
  start(){
    if(existsSync(this.file))this.open();
  }
  open(){
    if(this.db)return;
    const {DatabaseSync}=process.getBuiltinModule('node:sqlite');
    mkdirSync(this.directory,{recursive:true,mode:0o700});
    if(!existsSync(this.file))closeSync(openSync(this.file,'wx',0o600));
    const db=new DatabaseSync(this.file);
    try{
      db.exec(tables);
      if(!db.prepare('PRAGMA table_info(task_items)').all().some(col=>col.name==='meta')){
        db.exec("ALTER TABLE task_items ADD COLUMN meta TEXT NOT NULL DEFAULT '{}'");
      }
      if(!db.prepare('PRAGMA table_info(tasks)').all().some(col=>col.name==='reader')){
        db.exec('ALTER TABLE tasks ADD COLUMN reader TEXT');
      }
      db.exec("UPDATE task_items SET state='waiting' WHERE state='running'");
      this.db=db;
      this.prune();
      this.cleanup=setInterval(()=>{
        try{this.prune();}catch{console.error('清理过期改写任务失败，请检查存储空间。');}
      },60*60*1000);
      this.cleanup.unref();
      this.schedule();
    }catch(error){
      db.close();
      this.db=null;
      throw error;
    }
  }
  transaction(fn){
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const value=fn();
      this.db.exec('COMMIT');
      return value;
    }catch(error){
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  prune(){
    this.db.prepare('DELETE FROM tasks WHERE task_id IN (SELECT task_id FROM task_counts WHERE running=0 AND waiting=0 AND updated<=?)')
      .run(this.now()-retention);
  }
  create(owner,body,reader=null){
    const ids=validate(body);
    if(this.closed||this.suspended)throw problem(503,'任务队列已暂停，请检查存储空间并重启服务。');
    this.open();
    const requestId=body.request_id??null;
    const fingerprint=requestId?digest(JSON.stringify(body)):null;
    if(requestId){
      this.prune();
      const previous=this.db.prepare('SELECT task_id,fingerprint FROM tasks WHERE owner=? AND request_id=?').get(owner,requestId);
      if(previous){
        if(previous.fingerprint!==fingerprint)throw problem(409,'此 request_id 已用于其他请求，请使用新值。');
        return this.status(owner,previous.task_id);
      }
    }
    const taskId=randomUUID(),now=this.now();
    const {model,genre,format,settings,saveToHistory}=body;
    const defaults=JSON.stringify({model,genre,format,settings,saveToHistory});
    this.transaction(()=>{
      this.db.prepare('INSERT INTO tasks(task_id,owner,created,updated,defaults,request_id,fingerprint,reader) VALUES (?,?,?,?,?,?,?,?)')
        .run(taskId,owner,now,now,defaults,requestId,fingerprint,reader);
      const insert=this.db.prepare("INSERT INTO task_items(task_id,idx,id,state,input,meta) VALUES (?,?,?,'waiting',?,?)");
      body.items.forEach((item,index)=>{
        const {model,title,text,genre,format,settings,saveToHistory}=item;
        const meta={};
        if(typeof title==='string')meta.title=title.slice(0,256);
        if(owner.startsWith('web:')&&typeof item.filename==='string')meta.filename=item.filename.slice(0,512);
        insert.run(taskId,index,ids[index],JSON.stringify({model,title,text,genre,format,settings,saveToHistory}),JSON.stringify(meta));
      });
    });
    this.schedule();
    return this.status(owner,taskId);
  }
  // 网页创建的任务只能凭同一工作台的 API 凭证和已知任务 ID 读取，不能跨入口枚举或控制。
  readOwner(owner,id,reader){
    if(!reader||!this.db)return owner;
    return this.db.prepare('SELECT owner FROM tasks WHERE task_id=? AND reader=?').get(id,reader)?.owner??owner;
  }
  get(owner,id){
    const row=this.db?.prepare('SELECT * FROM task_counts WHERE owner=? AND task_id=?').get(owner,id);
    if(!row||(!row.running&&!row.waiting&&row.updated<=this.now()-retention))throw problem(404,'未找到任务，或任务已过期。');
    return summary(row);
  }
  list(owner){
    const rows=this.db?.prepare('SELECT * FROM task_counts WHERE owner=? AND (waiting+running>0 OR updated>?) ORDER BY created DESC LIMIT 50')
      .all(owner,this.now()-retention)||[];
    return {tasks:rows.map(summary)};
  }
  // 仅供工作台管理路由使用。查询不加载原文、结果、渠道配置或认证摘要。
  managementList({q='',source='',status='',page='1'}={}){
    const states=['queued','running','completed','partial','failed','cancelled'];
    if(typeof q!=='string'||q.length>512||!['','web','api'].includes(source)||
      (status!==''&&!states.includes(status))||!/^\d{1,8}$/.test(String(page))||Number(page)<1)
      throw problem(400,'任务筛选条件无效。');
    const limit=20;
    const counts={all:0,queued:0,running:0,completed:0,failed:0,cancelled:0,waitingItems:0};
    const query=q.trim();
    const args=[this.now()-retention];
    let where='(c.running+c.waiting>0 OR c.updated>?)';
    if(source)where+=" AND (c.owner LIKE 'web:%')="+(source==='web'?'1':'0');
    if(query){
      where+=` AND (instr(lower(c.task_id),lower(?)) OR instr(lower(t.request_id),lower(?))
        OR EXISTS (SELECT 1 FROM task_items a WHERE a.task_id=c.task_id AND (
          instr(lower(a.id),lower(?)) OR instr(lower(a.task_id||'.'||(a.idx+1)),lower(?))
          OR instr(lower(json_extract(a.meta,'$.title')),lower(?))
          OR instr(lower(json_extract(a.meta,'$.filename')),lower(?)))))`;
      args.push(...Array(6).fill(query));
    }
    const rows=this.db?.prepare(`SELECT c.*,t.request_id FROM task_counts c JOIN tasks t USING(task_id)
      WHERE ${where} ORDER BY c.running DESC, (c.waiting>0) DESC, c.created DESC, t.rowid DESC`).all(...args)||[];
    const filtered=[];
    for(const row of rows){
      const task=summary(row);
      const group=task.status==='partial'?'failed':task.status;
      counts.all++;counts[group]++;counts.waitingItems+=task.waiting;
      if(!status||status===group||status===task.status)filtered.push(row);
    }
    const current=Math.min(Number(page),Math.max(1,Math.ceil(filtered.length/limit)));
    const first=this.db?.prepare('SELECT id,meta FROM task_items WHERE task_id=? AND idx=0');
    const tasks=filtered.slice((current-1)*limit,current*limit).map(row=>{
      const item=first.get(row.task_id);
      const meta=JSON.parse(item.meta);
      const live=this.active.get(row.task_id);
      const web=row.owner.startsWith('web:');
      return {...summary(row),source:web?'web':'api',title:meta.filename||meta.title||(!web&&row.request_id)||item.id,
        ...(row.running&&live?{progress:{...live.progress},current:live.idx+1}:{})};
    });
    return {counts,tasks,total:filtered.length,page:current,limit};
  }
  managementOwner(id){
    const row=this.db?.prepare('SELECT owner FROM tasks WHERE task_id=?').get(id);
    if(!row)throw problem(404,'未找到任务，或任务已过期。');
    return row.owner;
  }
  managementDetail(id){
    const owner=this.managementOwner(id);
    const task=this.status(owner,id);
    const web=owner.startsWith('web:');
    const requestId=!web&&this.db.prepare('SELECT request_id FROM tasks WHERE task_id=?').get(id).request_id;
    return {...task,source:web?'web':'api',...(requestId?{request_id:requestId}:{})};
  }
  managementItem(id,index){
    const owner=this.managementOwner(id);
    if(!Number.isInteger(index)||index<0||index>=maxTaskItems)throw problem(400,'文章序号无效。');
    const item=this.item(owner,itemTaskId(id,index));
    const row=this.db.prepare(`SELECT i.input,s.original FROM task_items i LEFT JOIN task_sources s USING(task_id,idx)
      WHERE i.task_id=? AND i.idx=?`).get(id,index);
    const text=row.original??JSON.parse(row.input)?.text;
    return {...item,original:typeof text==='string'?text:null};
  }
  removeFinished(ids){
    if(!Array.isArray(ids)||!ids.length||ids.length>100||!ids.every(id=>typeof id==='string'&&id.length===36))
      throw problem(400,'请选择 1 至 100 个已结束的批次。');
    if(!this.db)throw problem(404,'未找到任务。');
    const unique=[...new Set(ids)];
    return this.transaction(()=>{
      const remove=this.db.prepare('DELETE FROM tasks WHERE task_id=?');
      for(const id of unique){
        const task=this.get(this.managementOwner(id),id);
        if(task.waiting||task.running||this.active.has(id))throw problem(409,'所选任务仍在执行，本次未清理任何记录。');
        remove.run(id);
      }
      return {removed:unique};
    });
  }
  status(owner,id){
    const task=this.get(owner,id);
    const items=this.db.prepare('SELECT idx,id,state,attempts,error,meta FROM task_items WHERE task_id=? ORDER BY idx').all(id);
    const live=this.active.get(id);
    return {...task,items:items.map(row=>{
      const meta=JSON.parse(row.meta);
      const progress=row.state==='running'&&live?.idx===row.idx?live.progress:meta.progress;
      return {...meta,id:row.id,index:row.idx,item_task_id:itemTaskId(id,row.idx),status:row.state,
        attempts:row.attempts,...(progress?{progress:{...progress}}:{}),...(row.error?{error:JSON.parse(row.error)}:{})};
    })};
  }
  results(owner,id,itemId){
    const task=this.get(owner,id);
    const columns='SELECT idx,id,state,output,error FROM task_items WHERE task_id=?';
    const rows=itemId===undefined?
      this.db.prepare(columns+" AND state IN ('completed','failed','cancelled') ORDER BY idx").all(id):
      this.db.prepare(columns+' AND id=?').all(id,itemId);
    if(itemId!==undefined&&!rows.length)throw problem(404,'找不到这篇文章。');
    const results=rows.map(row=>({
      id:row.id,index:row.idx,item_task_id:itemTaskId(id,row.idx),status:row.state,
      ...(row.output?{ok:true,result:JSON.parse(row.output)}:{}),
      ...(row.error?{ok:false,error:JSON.parse(row.error)}:{}),
      ...(row.state==='cancelled'?{ok:false}:{}),
    }));
    return {...task,results};
  }
  item(owner,itemId,reader){
    const match=/^([\da-f-]{36})\.([1-9]\d{0,2})$/.exec(itemId);
    if(!match)throw problem(404,'文章任务不存在。');
    const [,id,n]=match;
    owner=this.readOwner(owner,id,reader);
    const item=this.status(owner,id).items[Number(n)-1];
    if(!item)throw problem(404,'文章任务不存在。');
    const row=this.results(owner,id,item.id).results[0];
    return {task_id:id,...item,...row};
  }
  cancel(owner,id){
    const task=this.get(owner,id);
    if(!task.waiting&&!task.running)return task;
    this.transaction(()=>{
      // 网页可以继续未完成项。API 取消后只保留管理页对照所需的原文。
      if(!owner.startsWith('web:')){
        this.db.prepare(`INSERT INTO task_sources(task_id,idx,original)
          SELECT task_id,idx,json_extract(input,'$.text') FROM task_items
          WHERE task_id=? AND state IN ('waiting','running') AND json_type(input,'$.text')='text'`).run(id);
      }
      this.db.prepare("UPDATE task_items SET state='cancelled',input=CASE WHEN ? THEN input END WHERE task_id=? AND state IN ('waiting','running')")
        .run(owner.startsWith('web:')?1:0,id);
      this.touch(id);
    });
    this.active.get(id)?.controller.abort();
    return this.get(owner,id);
  }
  retry(owner,id,{resume=owner.startsWith('web:')}={}){
    if(this.closed||this.suspended)throw problem(503,'任务队列已暂停，请检查存储空间并重启服务。');
    const task=this.get(owner,id);
    if(task.running||task.waiting||this.active.has(id))throw problem(409,'任务仍在执行，请结束后再重试失败项。');
    if(!task.failed&&!(resume&&task.cancelled))throw problem(409,'没有可重试的失败项。');
    this.transaction(()=>{
      this.db.prepare("UPDATE task_items SET state='waiting',error=NULL WHERE task_id=? AND (state='failed' OR (? AND state='cancelled'))")
        .run(id,resume?1:0);
      this.touch(id);
    });
    this.schedule();
    return this.get(owner,id);
  }
  counts(){
    if(!this.db)return {active:0,pending:0};
    const row=this.db.prepare("SELECT count(DISTINCT task_id) AS active,count(*) FILTER(WHERE state='waiting') AS pending FROM task_items JOIN tasks USING(task_id) WHERE state IN ('waiting','running') AND owner NOT LIKE 'web:%'").get();
    return {active:row.active,pending:row.pending};
  }
  touch(id){
    this.db.prepare('UPDATE tasks SET updated=? WHERE task_id=?').run(this.now(),id);
  }
  schedule(){
    if(this.closed||this.suspended||this.timer)return;
    this.timer=setImmediate(()=>{
      this.timer=null;
      try{this.drain();}catch{this.suspend();}
    });
  }
  suspend(){
    // 存储不可用时停止派发，避免在未记录结果的情况下继续消耗模型额度。
    this.suspended=true;
    console.error('改写任务无法持久化，队列已暂停。请检查存储空间并重启服务。');
  }
  drain(){
    if(this.closed||this.suspended)return;
    while(this.active.size<this.workers){
      const row=this.db.prepare(`SELECT i.task_id,idx,id,input,defaults,meta,owner FROM task_items i JOIN tasks t ON t.task_id=i.task_id
        WHERE i.rowid=(SELECT w.rowid FROM task_items w JOIN tasks q ON q.task_id=w.task_id
        WHERE w.state='waiting' AND NOT EXISTS (SELECT 1 FROM task_items busy WHERE busy.task_id=w.task_id AND busy.state='running')
        ORDER BY q.updated,q.created,w.idx LIMIT 1)`).get();
      if(!row)return;
      this.transaction(()=>{
        this.db.prepare("UPDATE task_items SET state='running',attempts=attempts+1 WHERE task_id=? AND idx=?").run(row.task_id,row.idx);
        this.touch(row.task_id);
      });
      const job={controller:new AbortController(),idx:row.idx,progress:{processed:0,total:0,percent:0}};
      this.active.set(row.task_id,job);
      job.work=this.run(row,job).catch(()=>this.suspend()).finally(()=>{
        this.active.delete(row.task_id);
        this.schedule();
      });
    }
  }
  async run(row,{controller,progress}){
    const {signal}=controller;
    const meta=JSON.parse(row.meta);
    const worker={
      web:row.owner.startsWith('web:'),progress,documentId:meta.document_id,
      setDocument:id=>{
        meta.document_id=id;
        this.db.prepare('UPDATE task_items SET meta=? WHERE task_id=? AND idx=?').run(JSON.stringify(meta),row.task_id,row.idx);
      },
    };
    let output,error;
    try{
      const defaults=JSON.parse(row.defaults),item=JSON.parse(row.input);
      const result=await this.rewrite({...defaults,...item,id:row.id},defaults,signal,worker);
      output=JSON.stringify(result.output);
      meta.document_id=result.output.document_id;
      meta.version_id=result.output.version_id;
      meta.speed=result.output.speed;
    }catch(e){
      if(!signal.aborted)error=JSON.stringify({
        type:e.statusCode===400?'invalid_request_error':'server_error',
        message:e.code?.startsWith?.('E')?'处理文章时发生错误。':String(e.message||'改写失败'),
        code:e.statusCode===429?'rate_limit_exceeded':null,
      });
    }
    if(this.closed||signal.aborted)return;
    meta.progress={processed:progress.processed,total:progress.total,percent:error?progress.percent:100};
    this.transaction(()=>{
      // 已写入历史的文档从原始版本读取，避免额外保留一份副本。
      if(!error&&!meta.document_id){
        const text=JSON.parse(row.input).text;
        if(typeof text==='string')this.db.prepare('INSERT INTO task_sources(task_id,idx,original) VALUES(?,?,?)')
          .run(row.task_id,row.idx,text);
      }
      this.db.prepare(`UPDATE task_items SET state=?,input=CASE WHEN ? THEN input END,output=?,error=?,meta=?
        WHERE task_id=? AND idx=? AND state='running'`).run(error?'failed':'completed',error?1:0,output??null,error??null,JSON.stringify(meta),row.task_id,row.idx);
      this.touch(row.task_id);
    });
  }
  async close(){
    this.closed=true;
    clearImmediate(this.timer);
    clearInterval(this.cleanup);
    const active=[...this.active.values()];
    for(const {controller} of active)controller.abort();
    await Promise.allSettled(active.map(job=>job.work));
    this.db?.close();
  }
}
