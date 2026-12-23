import {createRouter,createWebHistory} from 'vue-router';
import ProofreadView from './views/ProofreadView.vue';
import BatchView from './views/BatchView.vue';
import DocsView from './views/DocsView.vue';
import ReportCompare from './views/ReportCompare.vue';
import ChannelsView from './views/ChannelsView.vue';
import ApiDocsView from './views/ApiDocsView.vue';
import SettingsView from './views/SettingsView.vue';
import {remoteDesk} from './api.js';

// 创作区常驻，切换页面时保留编辑位置和正在显示的修订。
const routes=[
  {path:'/',name:'editor',component:{render:()=>null}},
  {path:'/proofread',name:'proofread',component:ProofreadView,meta:{title:'文章校对'}},
  {path:'/batch',name:'batch',component:BatchView,meta:{title:'批量改写'}},
  {path:'/tasks/:id([a-f0-9-]+)?',name:'tasks',component:()=>import('./views/TasksView.vue'),meta:{title:'任务管理'}},
  {path:'/documents/:id([a-zA-Z0-9_-]+)?',name:'docs',component:DocsView,meta:{title:'文档历史'}},
  {path:'/reports',name:'reports',component:ReportCompare,meta:{title:'报告对比'}},
  {path:'/channels/:purpose(rewrite|general)?/:form(new|edit)?/:id([a-zA-Z0-9_-]+)?',
    name:'channels',component:ChannelsView,meta:{title:'渠道管理'}},
  {path:'/api-docs/:endpoint(models|chat|rewrite|batch|tasks)?/:action(list|status|item|events|results|cancel|retry)?',name:'api',component:ApiDocsView,meta:{title:'API 文档'}},
  {path:'/settings/:section(result|network|security)?',name:'preferences',component:SettingsView,meta:{title:'设置'}},
  {path:'/:pathMatch(.*)*',redirect:'/'},
];
export const router=createRouter({history:createWebHistory(),routes,sensitive:true});
export function ownerOnly(route){
  return route.name==='channels'||route.name==='tasks'||route.params.section==='security';
}
router.beforeEach(to=>{
  if(to.name==='api'&&to.params.action&&to.params.endpoint!=='tasks')return '/api-docs';
  if(remoteDesk.value&&ownerOnly(to))return {path:'/',replace:true};
  if(to.name==='channels'&&!!to.params.id!==(to.params.form==='edit'))return '/channels';
});
router.afterEach((to,from,failure)=>{
  if(failure)return;
  const section={result:'改写与报告',network:'局域网访问',security:'登录与安全'}[to.params.section];
  const title=section||to.meta.title;
  document.title=title?title+' · 小鱼写作台':'小鱼写作台';
});
