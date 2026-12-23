<script setup>
import { computed,ref, watch } from 'vue';
import { Feather, Files, History, GitCompare, SpellCheck, Settings2, Settings,
  PanelLeftClose, PanelLeftOpen, Braces,ListChecks } from 'lucide-vue-next';

const { workspace:w } = defineProps({workspace:Object});
const emit = defineEmits(['home']);
const sections = [
  ['写作', [['','文章创作',Feather], ['proofread','文章校对',SpellCheck], ['batch','批量改写',Files]]],
  ['历史与报告', [['tasks','任务管理',ListChecks],['docs','文档历史',History], ['reports','报告对比',GitCompare]]],
  ['配置', [['channels','渠道管理',Settings2], ['api','API 文档',Braces], ['preferences','设置',Settings]]],
];
const mini=ref(false);
const batchProgress=computed(()=>w.batch.running?(w.batch.completed+w.batch.failed)+'/'+w.batch.total:'');
try{mini.value=localStorage.getItem('xiaoyu:sidebar')==='mini';}catch{}
watch(mini,v=>{try{localStorage.setItem('xiaoyu:sidebar',v?'mini':'full');}catch{}});
async function open(event,id,navigate){
  if(w.busy){event.preventDefault();return;}
  await navigate(event);
  if(!id&&!w.page)emit('home');
}
</script>
<template>
  <aside :class="{mini}" aria-label="工作台菜单">
    <div class="identity"><img src="/mark.svg" alt="" width="34" height="34"><b>小鱼写作台</b></div>
    <nav aria-label="主导航">
      <section v-for="[name,links] in sections" :key="name">
        <small>{{name}}</small>
        <RouterLink v-for="[id,title,icon] in links" :key="id" :to="{name:id||'editor',params:{}}" custom v-slot="{href,navigate}">
          <a v-if="!w.remoteDesk||!['channels','tasks'].includes(id)" :href="href" role="button"
            :title="id==='batch'&&batchProgress?'批量改写已处理 '+batchProgress:id==='reports'?'对比两份检测报告':title" :aria-label="title"
            :aria-current="w.page===id?'page':undefined" :aria-disabled="w.busy"
            @click="open($event,id,navigate)" @keydown.space.prevent="$event.currentTarget.click()">
            <component :is="icon"/>
            <span>{{title}}</span>
            <b v-if="id==='batch'&&batchProgress" class="batch-progress" role="status">{{batchProgress}}</b>
          </a>
        </RouterLink>
      </section>
    </nav>
    <button class="collapse" :title="mini?'展开菜单':'收起菜单'" :aria-label="mini?'展开菜单':'收起菜单'" @click="mini=!mini">
      <component :is="mini?PanelLeftOpen:PanelLeftClose"/><span>收起菜单</span>
    </button>
  </aside>
</template>
<style scoped>
aside{width:178px;display:flex;flex-direction:column;flex:none;background:#fff;border-right:1px solid #e0e8e9;padding:0 12px 12px;height:100dvh;position:sticky;top:0;overflow:auto;scrollbar-width:thin}
.identity{display:flex;align-items:center;gap:9px;padding-left:9px;min-height:var(--bar);white-space:nowrap}
.identity b{font-size:17px;letter-spacing:.3px}
section{display:grid;gap:5px;padding:17px 0}
section+section{border-top:1px solid #edf0f1}
small{padding:0 12px 6px;font-size:12px;color:#82939e}
a,button{display:flex;align-items:center;min-height:43px;gap:12px;justify-content:flex-start;padding:8px 13px;border-radius:10px;color:#485e6b;font-size:14px;text-decoration:none}
a:hover{color:var(--accent);background:#eff6f4}
a:focus-visible{outline:3px solid #80d5c5;outline-offset:2px}
a[aria-disabled=true]{opacity:.49;cursor:default}
a svg,button svg{width:18px;height:18px}
a[aria-current]{background:#e5f6f1;color:#047863;font-weight:650}
.collapse{margin-top:auto;width:100%;color:#647784}
.batch-progress{margin-left:auto;background:#d9f4ec;border-radius:6px;padding:2px 5px;color:#067665;font-size:11px;font-weight:600;font-variant-numeric:tabular-nums}
a:has(.batch-progress){position:relative;gap:7px;flex-wrap:wrap;padding-right:7px}
.mini{width:68px;padding-inline:10px}
.mini a,.mini button,.mini .identity{justify-content:center;padding-inline:0}
.mini span,.mini b,.mini small{display:none}
.mini .batch-progress{display:block;position:absolute;right:4px;top:5px;font-size:0;background:#07957d;padding:4px}
@media(max-width:1190px){aside .batch-progress{position:absolute;right:4px;top:5px;font-size:0;background:#07957d;padding:4px}aside a:has(.batch-progress){padding-right:0}}
@media(max-width:1480px){aside:not(.mini){width:156px;padding-inline:9px}.identity{padding-left:5px}.identity b{font-size:16px}}
@media(max-width:1190px){aside:not(.mini){width:62px;padding-inline:7px}aside a,aside button,aside .identity{justify-content:center;padding-inline:0}aside span,aside b,aside small,.collapse{display:none}}
@media(max-width:760px){aside,aside:not(.mini),aside.mini{position:static;border:0;border-bottom:1px solid var(--line);width:100%;height:50px;padding:4px 8px;overflow:visible;display:flex;align-items:center;flex-direction:row}.identity{min-height:0;margin-right:6px}.identity img{width:28px;height:28px}nav,section{display:flex;align-items:center;justify-content:space-around;flex:1;gap:1px;padding:0}section+section{border:0;flex:2}section:first-child,section:last-child{flex:3}aside a{min-height:36px;min-width:30px;flex:1}.identity b{display:none}}
@media(max-width:760px){section:nth-child(2){flex:3}aside a{min-width:26px;padding-inline:2px}}
</style>
