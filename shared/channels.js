// 对外统一使用服务别名，实际部署标识只用于向选中的上游发起请求。
export const rewriteAlias='rewrite';

export function normalizeChannel(c) {
  const model=String(c.model||'').trim();
  const rewrite=c.purpose==='rewrite';
  const limit=Number.isSafeInteger(c.maxConcurrency)?c.maxConcurrency:rewrite?4:/deepseek/i.test(model)?2:1;
  return {...c,model,purpose:rewrite?'rewrite':'general',profile:rewrite?'segmented':'general',
    maxConcurrency:Math.max(1,limit),enabled:c.enabled!==false};
}

export function normalizeDefaults(channels,preferred){
  for(const purpose of ['rewrite','general']){
    const all=channels.filter(c=>c.purpose===purpose);
    const candidates=all.filter(c=>c.enabled);
    const first=candidates.find(c=>c.id===preferred)||candidates.find(c=>c.isDefault)||candidates[0];
    for(const c of all)c.isDefault=c===first;
  }
  return channels;
}

export function groupChannels(channels,purpose='rewrite'){
  const groups=new Map();
  for(const c of channels.map(normalizeChannel)){
    if(!c.enabled||c.purpose!==purpose)continue;
    // 通用渠道可能来自不同提供商，始终按用户选择的渠道单独调用。
    const key=purpose==='rewrite'?rewriteAlias:c.id;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(c);
  }
  return Array.from(groups.values(),members=>{
    const first=members.find(c=>c.isDefault)||members[0];
    const ordered=[first,...members.filter(c=>c!==first)];
    const rewrite=purpose==='rewrite';
    return {...first,routeName:rewrite?rewriteAlias:first.model,members:ordered,
      slots:members.reduce((n,c)=>n+c.maxConcurrency,0)};
  });
}

export function selectGroup(channels,purpose,id){
  const groups=groupChannels(channels,purpose);
  if(purpose==='rewrite'&&(!id||id===rewriteAlias))return groups[0];
  return id?groups.find(g=>g.members.some(c=>c.id===id)):groups.find(g=>g.isDefault)||groups[0];
}

// 0 表示由渠道池自动分配。创作页没有设置时，按原文顺序一次只请求一个片段。
export function creationConcurrency(limit,capacity){
  if(limit===0)return capacity;
  return Number.isSafeInteger(limit)&&limit>0?Math.min(limit,capacity):1;
}
