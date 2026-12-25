import {isDeepSeek} from './rewrite.js';

export const thinkingLabels={
  default:'跟随模型默认',none:'关闭思考',enabled:'开启思考',
  low:'低',medium:'中',high:'高',max:'最高',
};

function provider(model){
  if(isDeepSeek(model)||/(?:^|\/)deepseek-(?:pro|reasoner)(?:$|[-:])/i.test(model))return 'deepseek';
  if(/qwen/i.test(model))return 'qwen';
  return 'compatible';
}

export function thinkingLevels(model){
  switch(provider(model)){
    case 'deepseek':return ['default','none','low','high','max'];
    case 'qwen':return ['default','none','enabled'];
    default:return ['default','none','low','medium','high'];
  }
}

export function selectedThinking(channel,preferences){
  const value=preferences?.[channel?.id];
  return thinkingLevels(channel?.model).includes(value) ? value : 'default';
}

// 只由工作台通用渠道的显式选择触发。默认不改上游参数。
export function thinkingPayload(channel,value){
  if(!value||value==='default')return {};
  if(!thinkingLevels(channel.model).includes(value))throw Error('该渠道不支持所选思考级别，请重新选择。');
  switch(provider(channel.model)){
    case 'deepseek':
      return value==='none' ? {thinking:{type:'disabled'}} : {thinking:{type:'enabled'},reasoning_effort:value};
    case 'qwen':{
      const enable_thinking=value==='enabled';
      if(/^https?:\/\/dashscope[^/]*\.aliyuncs\.com(?:\/|$)/i.test(channel.baseUrl))return {enable_thinking};
      return {chat_template_kwargs:{enable_thinking}};
    }
    default:return {reasoning_effort:value};
  }
}
