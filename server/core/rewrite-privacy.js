import {rewriteAlias} from '../../shared/channels.js';

// 旧记录用部署标识作为逐段参数的键。通过记录结构读取，不把旧标识写入程序。
export function publicRewriteRecord(record){
  if(!record)return record;
  const result={...record,model:rewriteAlias,channelId:rewriteAlias,channelName:'改写渠道'};
  const key=record.template?.id;
  if(key && key!=='segmented' && Number.isInteger(record[key]?.strength)){
    result.segmented=record[key];
    delete result[key];
  }
  if(result.segmented){
    result.template={id:'segmented',name:'逐段改写'};
    if(record.editReview)result.editReview={...record.editReview,unit:'逐段改写'};
  }
  // 保留单篇文章内各节点的耗时和排队统计，节点编号不包含服务名称或部署 ID。
  if(record.timing?.requests){
    const nodes=new Map();
    result.timing={...record.timing,requests:record.timing.requests.map(row=>{
      const id=row.channelId||row.channelName;
      if(!id)return row;
      if(!nodes.has(id))nodes.set(id,nodes.size+1);
      const n=nodes.get(id);
      return {...row,channelId:'node-'+n,channelName:'节点 '+n};
    })};
  }
  return result;
}

export function sharedChannels(channels){
  let index=0;
  return channels.filter(c=>c.enabled).map(({id,name,model,purpose,maxConcurrency,enabled,isDefault})=>{
    if(purpose==='rewrite'){
      index++;
      id='node-'+index;
      name='改写节点 '+index;
      model=rewriteAlias;
    }
    return {id,name,model,purpose,maxConcurrency,enabled,isDefault};
  });
}
