import { reactive, ref, watch } from 'vue';

export const editorDefaults = Object.freeze({
  minimap:true, lineNumbers:true, fontSize:16,
  linked:true, autoFollow:true,
  creationMode:'sequential', creationLimit:4,
  markChanges:true, showDeletions:true, compact:true,
  reportColors:true, estimateMode:'strict',
});
const key='xiaoyu:preferences:1';

export function useEditorPreferences(cache){
  // 旧版把部分偏好和当前文档保存在一起。只迁移已知选项，避免带入正文和渠道信息。
  let saved={};
  try {
    saved={
      lineNumbers:localStorage.getItem('xiaoyu:lineNumbers')!=='off',
      minimap:localStorage.getItem('xiaoyu:minimap')!=='off',
      linked:localStorage.getItem('xiaoyu:linked')!=='off',
      fontSize:Number(localStorage.getItem('xiaoyu:font'))||16,
      markChanges:cache.markChanges, compact:cache.compact, estimateMode:cache.estimateMode,
      ...JSON.parse(localStorage.getItem(key)||'{}'),
    };
  } catch {}
  const preferences=reactive({...editorDefaults});
  for(const [name,value] of Object.entries(editorDefaults)){
    if(typeof value==='boolean' && typeof saved[name]==='boolean')preferences[name]=saved[name];
  }
  if(Number.isFinite(saved.fontSize))preferences.fontSize=Math.max(12,Math.min(24,Math.round(saved.fontSize)));
  if(['sequential','auto','custom'].includes(saved.creationMode))preferences.creationMode=saved.creationMode;
  if(Number.isSafeInteger(saved.creationLimit)&&saved.creationLimit>0)preferences.creationLimit=saved.creationLimit;
  if(saved.estimateMode==='original')preferences.estimateMode='original';
  const preferencesSaved=ref(false);
  watch(preferences,()=>{
    try{
      localStorage.setItem(key,JSON.stringify(preferences));
      preferencesSaved.value=true;
    }catch{preferencesSaved.value=false;}
  },{immediate:true});
  return {preferences,preferencesSaved};
}
