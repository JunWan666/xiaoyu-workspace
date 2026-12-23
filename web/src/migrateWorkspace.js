// 旧浏览器把强度和开关保存在同一前缀下。只迁移参数，不用旧名称推断渠道。
export function migrateSegmentPreferences(state){
  if(!state||typeof state!=='object')return {};
  if(state.segmentEnabled!==undefined)return state;
  const suffix='Strength';
  const entry=Object.keys(state).find(k=>k.endsWith(suffix)&&Number.isInteger(state[k])&&
    typeof state[k.slice(0,-suffix.length)+'Enabled']==='boolean'&&
    typeof state[k.slice(0,-suffix.length)+'FixedPrompt']==='boolean');
  if(!entry)return state;
  const prefix=entry.slice(0,-suffix.length);
  const next={...state};
  for(const name of ['Enabled','Strength','FixedPrompt','SafeFallback']){
    if(Object.hasOwn(state,prefix+name))next['segment'+name]=state[prefix+name];
    delete next[prefix+name];
  }
  delete next.channelId;
  delete next.managedName;
  return next;
}

// 同一站点升级时，通过旧稿特有的改写参数识别可迁移的一组键。
// 已有新版数据时不回填，也不删除旧数据，便于回退。
export function migrateWorkspace(storage){
  if(storage.getItem('xiaoyu:workspace:1')!==null)return;
  const suffix=':workspace:1';
  const candidates=[];
  for(let i=0;i<storage.length;i++){
    const key=storage.key(i);
    if(!key?.endsWith(suffix))continue;
    const prefix=key.slice(0,-suffix.length);
    try{
      const state=migrateSegmentPreferences(JSON.parse(storage.getItem(key)));
      if(typeof state?.draft==='string' && typeof state.segmentEnabled==='boolean'
        && Number.isInteger(state.segmentStrength) && typeof state.segmentFixedPrompt==='boolean'){
        candidates.push(prefix);
      }
    }catch{ /* 无法识别的缓存不导入 */ }
  }
  if(candidates.length!==1)return;
  for(const name of ['preferences:1','sidebar','lineNumbers','minimap','linked','font','workspace:1']){
    const value=storage.getItem(candidates[0]+':'+name);
    if(value!==null && storage.getItem('xiaoyu:'+name)===null)storage.setItem('xiaoyu:'+name,value);
  }
}
