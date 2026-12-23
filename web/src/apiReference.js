// 文档中的字段、取值和上下限跟随当前工作台实际返回的 OpenAPI 文档。
// 路由只标识操作。任务 ID、文章和密钥不进入地址栏。
const catalog={
  submitRewriteTask:['tasks','提交异步任务','立即返回批次和单篇 ID'],
  getRewriteTask:['tasks/status','查询任务进度','查看已完成、执行中和排队篇数'],
  streamRewriteTask:['tasks/events','订阅实时进度','持续接收整批进度变化'],
  getRewriteItem:['tasks/item','查询单篇任务','凭文章任务 ID 取进度和净稿'],
  getRewriteResults:['tasks/results','获取改写结果','随时取回已完成的文章'],
  listRewriteTasks:['tasks/list','最近任务','查看当前凭证下最近 50 个批次'],
  cancelRewriteTask:['tasks/cancel','取消任务','停止未完成项，保留已有结果'],
  retryRewriteTask:['tasks/retry','重试失败项','仅将失败的文章重新排队'],
  rewriteArticle:['rewrite','单篇改写','设置体裁、格式和改写强度'],
  rewriteArticles:['batch','同步批量改写','整批完成后一次返回'],
  listModels:['models','模型列表','查看当前可用的模型名称'],
  createChatCompletion:['chat','聊天补全','支持普通响应和流式输出'],
};

export function apiOperations(spec){
  if(!spec)return [];
  const methods=new Map();
  for(const [path,entry] of Object.entries(spec.paths)){
    for(const [method,operation] of Object.entries(entry)){
      methods.set(operation.operationId,{path,method:method.toUpperCase(),operation});
    }
  }
  return Object.entries(catalog).flatMap(([id,[slug,title,summary]])=>{
    const item=methods.get(id);
    if(!item)return [];
    const {operation}=item;
    const schema=operation.requestBody?.content?.['application/json']?.schema?.$ref?.split('/').at(-1);
    const limit=spec.components.schemas[schema]?.properties?.items?.maxItems;
    const stream=!!operation.responses[200]?.content?.['text/event-stream'];
    const hint=limit?'1～'+limit+' 篇，'+summary:summary;
    return [{...item,id,title,slug,stream,hint,group:operation.tags[0],href:'/api-docs/'+slug}];
  });
}

export const statusNotes={
  400:'请求内容或参数不符合要求，检查 JSON、必填项和数量限制。',
  401:'缺少有效的 API Key。请核对访问凭证。',
  403:'当前来源无访问权限，检查服务监听地址与局域网设置。',
  404:'找不到指定模型，请检查模型列表和渠道状态。',
  409:'请求标识冲突，或者当前任务状态不允许此操作。',
  413:'请求体过大，请缩短正文或减少本批篇数。',
  429:'请求队列已满或等待超时，请稍后重试。',
  502:'模型服务返回异常，请检查改写渠道。',
  503:'服务或渠道暂不可用，请检查部署与密钥配置。',
};
const fieldNotes={
  id:'自定义标识，建议每篇使用唯一值以便核对结果。',title:'文档标题，保存到历史时使用。',
  model:'模型名称。改写接口可省略，默认使用 rewrite。',
  text:'要改写的非空正文。',genre:'文章体裁。',format:'正文格式。',settings:'强度、保护规则等改写选项。',
  items:'每项是一篇文章，单项设置可覆盖本批默认值。',saveToHistory:'成功后保存原文和结果，默认关闭。',
  request_id:'相同内容使用同一请求标识可避免重复提交。',
  segmented:'默认开启逐段改写。',segmentFixedPrompt:'使用固定改写提示词。',segmentSafeFallback:'改动过大时保留原文。',
  mdMode:'保留或移除 Markdown 标记。',compact:'清理中英文间多余空格。',retryLight:'改动不足时尝试补改。',
  outlineFirst:'先提取提纲再改写。',presetId:'改写模板 ID。',messages:'按对话顺序排列的纯文本消息。',
  role:'消息角色。',content:'消息正文。',stream:'设为 true 时使用 SSE 逐步返回内容。',temperature:'采样温度。',
  top_p:'累积采样概率。',max_tokens:'输出 token 上限。',max_completion_tokens:'输出 token 上限，优先于 max_tokens。',
  frequency_penalty:'重复频率惩罚。',presence_penalty:'已出现内容的惩罚。',seed:'随机种子。',stop:'停止词或停止词列表。',
};
const responseNotes={
  id:'本次调用或文章的标识。',index:'从 0 开始的位置。',object:'响应对象类型。',created:'创建时间戳。',data:'可用模型列表。',
  title:'文章标题。',attempts:'该篇已开始执行的次数。',status:'当前任务状态。',
  owned_by:'模型服务归属。',model:'本次使用的模型。',choices:'模型生成的候选消息。',message:'返回的消息或错误说明。',
  role:'消息角色。',content:'模型生成的正文。',finish_reason:'模型停止生成的原因。',
  genre:'实际使用的体裁。',format:'实际使用的格式。',text:'改写后的净稿。',duration_ms:'改写耗时，单位为毫秒。',
  document_id:'写入历史后返回的文档 ID。',version_id:'写入历史后返回的版本 ID。',output_tokens:'本篇合计输出量。',
  tokens_per_second:'每秒输出 token 数，包含等待和补改时间。',results:'按输入顺序排列的逐篇处理结果。',
  ok:'true 表示成功，false 表示本篇失败。',result:'成功时返回的改写结果。',error:'本篇失败时的错误详情。',
  code:'错误代码，可能为空。',type:'错误类别。',
};
export function schemaFields(spec,schema,response=false){
  const fields=[];
  const resolve=node=>node?.$ref?spec.components.schemas[node.$ref.split('/').at(-1)]:node;
  function visit(node,prefix='',parents=[]){
    const depth=parents.length;
    if(!node?.properties||depth>4)return;
    const entries=Object.entries(node.properties);
    if(!response)entries.sort(([a],[b])=>Number(!!node.required?.includes(b))-Number(!!node.required?.includes(a)));
    for(const [key,raw] of entries){
      const prop=resolve(raw);
      if(!prop)continue;
      const type=prop.oneOf?.map(p=>p.type).join(' | ')||[prop.type].flat().join(' | ')||typeof prop.const;
      const name=prefix+key;
      const hints=[prop.description||(response?responseNotes:fieldNotes)[key]];
      if(prop.enum)hints.push(prop.enum.join(' / '));
      if(prop.minimum!=null)hints.push(prop.maximum!=null?prop.minimum+' ～ '+prop.maximum:'最小值 '+prop.minimum);
      if(prop.minItems)hints.push(prop.maxItems?prop.minItems+' ～ '+prop.maxItems+' 项':'至少 '+prop.minItems+' 项');
      if(prop.default!=null&&key!=='saveToHistory')hints.push('默认 '+prop.default);
      if(prop.const!=null)hints.push('固定值 '+prop.const);
      const child=prop.type==='array'?prop.items:raw;
      fields.push({name,type,parents,location:'body',schema:child?.$ref?.split('/').at(-1),
        branch:depth<4&&!!resolve(child)?.properties,required:!!node.required?.includes(key),description:hints.filter(Boolean).join(' ')});
      if(prop.type==='array')visit(resolve(prop.items),name+'[].',[...parents,name]);
      else if(prop.properties)visit(prop,name+'.',[...parents,name]);
    }
  }
  visit(resolve(schema));
  return fields;
}

// 示例代码不嵌入调试框里的密钥。
export function codeExample(language,{url,method,body,auth,stream}){
  const key='Bearer YOUR_API_KEY';
  const headers={...(auth?{Authorization:key}:{}),...(body?{'Content-Type':'application/json'}:{})};
  if(language==='curl'){
    const parts=['curl '+(stream?'-N ':'')+'-X '+method+" '"+url+"'"];
    for(const [k,v] of Object.entries(headers))parts.push("-H '"+k+': '+v+"'");
    if(body)parts.push("-d '"+body.replaceAll("'","'\\''")+"'");
    return parts.join(' \\\n  ');
  }
  if(language==='python'){
    return [body?'import json':'','import requests','\nresponse = requests.'+method.toLowerCase()+'(',
      '    '+JSON.stringify(url)+',',auth?'    headers={"Authorization": "'+key+'"},':'',
      body?'    json=json.loads('+JSON.stringify(body)+'),':'',stream?'    stream=True,':'',')',
      stream?'for line in response.iter_lines():\n    if line:\n        print(line.decode("utf-8"))':'print(response.json())',
    ].filter(Boolean).join('\n');
  }
  return ['const response = await fetch('+JSON.stringify(url)+', {',
    '  method: "'+method+'",',
    Object.keys(headers).length?'  headers: '+JSON.stringify(headers,null,2).replaceAll('\n','\n  ')+',':'',
    body?'  body: JSON.stringify('+body.replaceAll('\n','\n  ')+'),':'','});',
    stream?'for await (const chunk of response.body) {\n  process.stdout.write(chunk);\n}':'console.log(await response.json());',
  ].filter(Boolean).join('\n');
}
