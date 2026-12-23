const json={ 'application/json':{schema:{type:'object'}} };
const errorResponse={description:'错误信息',content:json};
const bearer=[{}, {bearerApiKey:[]}];

export const openApiDocument={
  openapi:'3.1.0',
  info:{title:'小鱼写作台 API',version:'1.0.0',description:'通过 OpenAI 兼容的 Chat Completions 接口调用模型，并使用文章改写接口选择体裁、格式、强度和保护规则。'},
  servers:[{url:'http://127.0.0.1:5678',description:'本机默认地址。局域网调用请替换为运行服务设备的 IP。'}],
  tags:[
    {name:'OpenAI 兼容接口',description:'标准模型列表和聊天补全。支持流式与普通 JSON 响应。'},
    {name:'文章改写',description:'统一由 改写渠道自动分配服务器。复用写作台当前的体裁、格式保护、改写强度和段落校验。批量请求顺序执行。'},
  ],
  paths:{
    '/v1/models':{
      get:{tags:['OpenAI 兼容接口'],summary:'列出可调用模型',operationId:'listModels',security:bearer,
        responses:{200:{description:'可用模型',content:{'application/json':{schema:{$ref:'#/components/schemas/ModelList'}}}},401:errorResponse,503:errorResponse}},
    },
    '/v1/chat/completions':{
      post:{tags:['OpenAI 兼容接口'],summary:'创建聊天补全',operationId:'createChatCompletion',security:bearer,
        description:'兼容常见 OpenAI Chat Completions 客户端。messages 使用纯文本内容。设置 stream=true 时返回 OpenAI SSE 事件。',
        requestBody:{required:true,content:{'application/json':{schema:{$ref:'#/components/schemas/ChatCompletionRequest'},example:{model:'rewrite',messages:[{role:'user',content:'请用一句话介绍本地 Markdown 教程改写接口。'}],stream:false,temperature:0.7,max_tokens:512}}}},
        responses:{200:{description:'聊天补全结果或 SSE 流',content:{'application/json':{schema:{$ref:'#/components/schemas/ChatCompletionResponse'}},'text/event-stream':{schema:{type:'string'}}}},400:errorResponse,401:errorResponse,404:errorResponse,502:errorResponse,503:errorResponse}},
    },
    '/api/v1/rewrite':{
      post:{tags:['文章改写'],summary:'改写单篇文章',operationId:'rewriteArticle',security:bearer,
        description:'使用已启用的改写渠道，按各台服务器的并发上限调度片段，全部繁忙时排队。默认不写入文档历史，saveToHistory=true 时会保存文档和改写版本。',
        requestBody:{required:true,content:{'application/json':{schema:{$ref:'#/components/schemas/RewriteRequest'},example:{model:'rewrite',title:'教程改写',genre:'tutorial',format:'markdown',text:'## 安装服务\n\n先运行 `npm install`，完成后检查 5678 端口。',settings:{segmentStrength:5,extra:'保留所有命令和端口'},saveToHistory:false}}}},
        responses:{200:{description:'改写后的文章',content:{'application/json':{schema:{$ref:'#/components/schemas/RewriteResult'}}}},400:errorResponse,401:errorResponse,404:errorResponse,502:errorResponse,503:errorResponse}},
    },
    '/api/v1/rewrite/batch':{
      post:{tags:['文章改写'],summary:'批量改写文章',operationId:'rewriteArticles',security:bearer,
        description:'一次最多提交 50 篇文章。每篇可覆盖默认体裁、格式和设置，服务端按数组顺序逐篇处理并返回逐项结果。单项失败不会丢弃其他结果。',
        requestBody:{required:true,content:{'application/json':{schema:{$ref:'#/components/schemas/RewriteBatchRequest'},example:{model:'rewrite',settings:{segmentStrength:5},items:[{id:'article-1',genre:'article',text:'第一篇文章正文。'},{id:'tutorial-1',genre:'tutorial',format:'markdown',text:'## 第二篇\n\n教程正文。'}]}}}},
        responses:{200:{description:'批量改写结果',content:{'application/json':{schema:{$ref:'#/components/schemas/RewriteBatchResponse'}}}},400:errorResponse,401:errorResponse,503:errorResponse}},
    },
  },
  components:{
    securitySchemes:{bearerApiKey:{type:'http',scheme:'bearer',bearerFormat:'API Key',description:'开启登录鉴权后，所有设备都需独立 API Key。显式配置 XIAOYU_API_KEY 时使用该密钥。未启用登录时，本机默认免密，可信局域网模式允许私有 IPv4 免密调用。'}},
    schemas:{
      Model:{type:'object',required:['id','object','owned_by'],properties:{id:{type:'string'},object:{const:'model'},created:{type:'integer'},owned_by:{type:'string'}}},
      ModelList:{type:'object',required:['object','data'],properties:{object:{const:'list'},data:{type:'array',items:{$ref:'#/components/schemas/Model'}}}},
      ChatMessage:{type:'object',required:['role','content'],properties:{role:{type:'string',enum:['system','developer','user','assistant']},content:{type:'string'}}},
      ChatCompletionRequest:{type:'object',required:['model','messages'],properties:{model:{type:'string',description:'GET /v1/models 返回的模型名称或渠道 ID。'},messages:{type:'array',minItems:1,items:{$ref:'#/components/schemas/ChatMessage'}},stream:{type:'boolean',default:false},temperature:{type:'number',minimum:0,maximum:2},top_p:{type:'number',minimum:0,maximum:1},max_tokens:{type:'integer',minimum:1},max_completion_tokens:{type:'integer',minimum:1},presence_penalty:{type:'number',minimum:-2,maximum:2},frequency_penalty:{type:'number',minimum:-2,maximum:2},stop:{oneOf:[{type:'string'},{type:'array',items:{type:'string'}}]},seed:{type:'integer'}}},
      ChatCompletionResponse:{type:'object',required:['id','object','model','choices'],properties:{id:{type:'string'},object:{const:'chat.completion'},created:{type:'integer'},model:{type:'string'},choices:{type:'array',items:{type:'object',properties:{index:{type:'integer'},message:{$ref:'#/components/schemas/ChatMessage'},finish_reason:{type:['string','null']}}}}}},
      RewriteSettings:{type:'object',properties:{intensity:{type:'integer',minimum:1,maximum:5,description:'关闭逐段模式时使用的五档强度。'},segmentStrength:{type:'integer',minimum:1,maximum:10,description:'逐段改写强度。'},extra:{type:'string'},rules:{type:'object',additionalProperties:{type:'boolean'},description:'格式保护项。支持 h1-h6、code、links、images、autolinks、tables、quotes、lists、tasks、breaks、footnotes、htmlBlocks、yaml、formula、inline、bold、captions，以及 html* 项。'},writing:{type:'object',description:'文章或小说的行文选项。'},presetId:{type:'string'},mdMode:{type:'string',enum:['keep','strip']},compact:{type:'boolean'},segmented:{type:'boolean'},segmentFixedPrompt:{type:'boolean'},segmentSafeFallback:{type:'boolean'},outlineFirst:{type:'boolean'},retryLight:{type:'boolean'},concurrency:{type:'integer',minimum:1,maximum:4,description:'仅五档模式的批次并发。默认逐段模式自动使用改写渠道容量。'}}},
      RewriteRequest:{type:'object',required:['text'],properties:{model:{type:'string',default:'rewrite',description:'改写接口使用统一别名 rewrite，可省略。'},id:{type:'string'},title:{type:'string'},text:{type:'string',minLength:1},genre:{type:'string',enum:['auto','article','tutorial','novel','essay'],default:'auto'},format:{type:'string',enum:['auto','text','markdown','html'],default:'auto'},settings:{$ref:'#/components/schemas/RewriteSettings'},saveToHistory:{type:'boolean',default:false}}},
      RewriteResult:{type:'object',required:['id','object','model','text','genre','format'],properties:{id:{type:'string'},object:{const:'rewrite.result'},model:{type:'string'},text:{type:'string'},genre:{type:'string'},format:{type:'string'},duration_ms:{type:'integer'},document_id:{type:'string'},version_id:{type:'string'}}},
      RewriteBatchItem:{type:'object',required:['text'],properties:{id:{type:'string'},model:{type:'string'},title:{type:'string'},text:{type:'string',minLength:1},genre:{type:'string',enum:['auto','article','tutorial','novel','essay']},format:{type:'string',enum:['auto','text','markdown','html']},settings:{$ref:'#/components/schemas/RewriteSettings'},saveToHistory:{type:'boolean'}}},
      RewriteBatchRequest:{type:'object',required:['items'],properties:{model:{type:'string',default:'rewrite',description:'改写接口使用统一别名 rewrite，可省略。'},genre:{type:'string',enum:['auto','article','tutorial','novel','essay']},format:{type:'string',enum:['auto','text','markdown','html']},settings:{$ref:'#/components/schemas/RewriteSettings'},saveToHistory:{type:'boolean',default:false},items:{type:'array',minItems:1,maxItems:50,items:{$ref:'#/components/schemas/RewriteBatchItem'}}}},
      RewriteBatchResponse:{type:'object',required:['object','model','results'],properties:{object:{const:'rewrite.batch'},model:{type:'string'},results:{type:'array',items:{type:'object',required:['id','index','ok'],properties:{id:{type:'string'},index:{type:'integer'},ok:{type:'boolean'},result:{$ref:'#/components/schemas/RewriteResult'},error:{$ref:'#/components/schemas/ApiError'}}}}}},
      ApiError:{type:'object',properties:{message:{type:'string'},type:{type:'string'},code:{type:['string','null']}}},
    },
  },
};
