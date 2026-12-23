import {maxTaskItems} from './rewrite-tasks.js';

const reference=name=>({$ref:'#/components/schemas/'+name});
const text=description=>({type:'string',description});
const number=description=>({type:'integer',minimum:0,description});
const time=description=>({type:'string',format:'date-time',description});
const itemFields={
  item_task_id:text('文章任务 ID，由服务器生成，可直接查询单篇。'),
  id:text('对应输入的文章 id，未传时按 1 开始编号。'),index:number('文章在原数组中的位置，从 0 开始。'),
  status:{type:'string',enum:['waiting','running','completed','failed','cancelled']},
  error:reference('ApiError'),
};
const itemStatus={
  ...itemFields,attempts:number('该篇已开始的次数。'),title:text('提交时的标题。'),filename:text('网页导入的文件名。'),
  progress:{type:'object',description:'当前文章进度，尚未开始时省略。',properties:{
    processed:number('已处理的片段数。'),total:number('总片段数，整篇模式按一段计算。'),
    percent:{...number('完成百分比，保存成功才到 100。'),maximum:100},
    tokensPerSecond:{type:'number',description:'最近两秒的输出速度，单位为 token/s。'},
    estimated:{type:'boolean',description:'实时输出量是否包含估算值。'},
    active:number('正在执行的模型请求数。'),waiting:number('等待渠道的模型请求数。'),
  }},
  speed:reference('RewriteSpeed'),document_id:text('文档历史 ID。'),version_id:text('改写后的版本 ID。'),
};
const fields={
  task_id:text('服务端生成的任务 ID。'),
  status:{type:'string',enum:['queued','running','completed','partial','failed','cancelled'],description:'partial 表示成功和失败并存。'},
  total:number('文章总数。'),waiting:number('等待开始的文章数。'),running:number('正在处理的文章数。'),
  completed:number('已成功的文章数。'),failed:number('已失败的文章数。'),cancelled:number('已取消的文章数。'),
  created_at:time('提交时间。'),updated_at:time('最后一次状态变更时间。'),
  expires_at:{...time('结束 7 天后清理，执行中为空。'),type:['string','null']},
};
const summary={type:'object',required:Object.keys(fields),properties:fields};
const taskId={in:'path',name:'task_id',required:true,description:'提交时返回的 task_id。',schema:{type:'string',format:'uuid'}};
const itemId={in:'query',name:'id',required:false,description:'仅获取这一篇，值为输入时的文章 id。',schema:{type:'string'}};
const queued={
  task_id:'0bcfc578-aa10-415e-860a-b622ae27007d',status:'queued',total:2,waiting:2,running:0,completed:0,failed:0,cancelled:0,
  created_at:'2026-01-01T00:00:00.000Z',updated_at:'2026-01-01T00:00:00.000Z',expires_at:null,
};
const running={...queued,status:'running',completed:1,running:1,waiting:0,updated_at:'2026-01-01T00:00:04.000Z'};
const submitted={...queued,items:['article-1','tutorial-1'].map((id,index)=>({
  id,index,item_task_id:queued.task_id+'.'+(index+1),status:'waiting',attempts:0,
}))};
const first={...submitted.items[0],status:'completed',attempts:1,progress:{processed:1,total:1,percent:100}};
const progress={...running,items:[first,{...submitted.items[1],status:'running',attempts:1,progress:{processed:2,total:5,percent:40,active:2,waiting:1,tokensPerSecond:36.4,estimated:false}}]};
const sampleResult={...first,ok:true,result:{id:'article-1',object:'rewrite.result',model:'rewrite',text:'散会后，我把大家推荐的书名记了下来。',genre:'article',format:'auto',duration_ms:980}};
const cancelled={...running,status:'cancelled',running:0,cancelled:1,expires_at:'2026-01-08T00:00:04.000Z'};
const prefix='/api/v1/rewrite/tasks';
const itemPath=prefix+'/{task_id}';

export function taskReference(batchSchema,example,security,error){
  const response=(code,schema,sample,description)=>({
    [code]:{description,content:{'application/json':{schema:reference(schema),example:sample}}},
    400:error,401:error,403:error,404:error,409:error,503:error,
  });
  const endpoint=(operationId,summary,description,responses,params=[taskId])=>({
    operationId,summary,description,responses,security,tags:['异步改写'],parameters:params,
  });
  return {
    schemas:{
      RewriteTaskRequest:{...batchSchema,properties:{
        ...batchSchema.properties,
        items:{...batchSchema.properties.items,maxItems:maxTaskItems},
        request_id:{...text('可选的防重复标识。原样重发同一请求可复用已有任务，不同内容返回 409。'),maxLength:128},
      }},
      RewriteTask:summary,
      RewriteTaskList:{type:'object',properties:{tasks:{type:'array',items:reference('RewriteTask'),description:'最近提交的 50 个任务。'}}},
      RewriteTaskStatus:{...summary,required:[...summary.required,'items'],properties:{...fields,items:{type:'array',description:'逐篇状态，不包含原文或改写后的正文。',items:{
        type:'object',required:['item_task_id','id','index','status','attempts'],properties:itemStatus,
      }}}},
      RewriteTaskItem:{type:'object',required:['task_id','item_task_id','id','index','status','attempts'],properties:{
        task_id:fields.task_id,...itemStatus,ok:{type:'boolean'},result:reference('RewriteResult'),
      }},
      RewriteTaskResults:{...summary,properties:{...fields,results:{type:'array',description:'默认只返回已有结论的文章，按输入顺序排列。',items:{
        type:'object',properties:{...itemFields,ok:{type:'boolean'},result:reference('RewriteResult')},
      }}}},
    },
    paths:{
      [prefix]:{
        post:{...endpoint('submitRewriteTask','提交异步任务','一次 1 至 '+maxTaskItems+' 篇，JSON 不超过 20 MiB。入队后立即返回任务 ID。关闭页面不会中断处理，结果在任务结束后保留 7 天。',
          {...response(202,'RewriteTaskStatus',submitted,'任务已受理或已存在。请保存 task_id 和 items 中每篇的 item_task_id。'),413:error},[]),
          requestBody:{required:true,content:{'application/json':{schema:reference('RewriteTaskRequest'),example}}}},
        get:endpoint('listRewriteTasks','最近任务','按提交时间倒序返回当前调用凭证下最近 50 个任务，不包含正文。',response(200,'RewriteTaskList',{tasks:[running]},'任务列表。'),[]),
      },
      [itemPath]:{get:endpoint('getRewriteTask','查询任务进度','返回总数和逐篇状态。建议每 2 秒查询一次，waiting 和 running 均为 0 时本轮结束。',response(200,'RewriteTaskStatus',progress,'任务状态。'))},
      [prefix+'/items/{item_task_id}']:{get:endpoint('getRewriteItem','查询单篇任务','输入文章任务 ID，立即返回该篇的进度。完成后可直接读取 result.text，不必等待整批。',
        response(200,'RewriteTaskItem',{task_id:queued.task_id,...sampleResult},'单篇状态与可用结果。'),
        [{in:'path',name:'item_task_id',required:true,description:'提交响应中 items[].item_task_id 的完整值。',schema:{type:'string'}}])},
      [itemPath+'/events']:{get:endpoint('streamRewriteTask','订阅实时进度','通过 SSE 推送整批状态快照。progress 表示处理进度，done 表示本轮结束。断线后用同一地址重连，任务继续执行。',{
        200:{description:'事件 data 的结构与查询任务进度相同。',content:{'text/event-stream':{
          schema:{type:'string'},example:'event: progress\ndata: '+JSON.stringify(progress)+'\n\n',
        }}},401:error,403:error,404:error,503:error,
      })},
      [itemPath+'/results']:{get:endpoint('getRewriteResults','获取改写结果','随时取回已结束的文章，无需等待整批。可通过 id 单独查询某篇，尚未完成时只有状态。',response(200,'RewriteTaskResults',{...running,results:[sampleResult]},'当前可用的结果。'),[taskId,itemId])},
      [itemPath+'/cancel']:{post:endpoint('cancelRewriteTask','取消任务','停止当前文章并取消未开始的文章，已完成的结果保留。已结束的任务不会改变。',response(200,'RewriteTask',cancelled,'取消后的状态。'))},
      [itemPath+'/retry']:{post:endpoint('retryRewriteTask','重试失败项','仅将失败文章重新排队，沿用原任务 ID。成功项和取消项不会重复处理。',response(202,'RewriteTask',{...running,status:'queued',waiting:1,running:0},'失败文章已重新排队。'))},
    },
  };
}
