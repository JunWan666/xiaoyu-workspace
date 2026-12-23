<script setup>
import {computed,nextTick,ref,watch} from 'vue';
import {ChevronDown,Folder,FolderOpen,House,Search,X} from 'lucide-vue-next';
const props=defineProps({operations:Array,active:Object});
const emit=defineEmits(['select']);
const query=ref(''),collapsed=ref(new Set()),tree=ref(null);
const matches=computed(()=>{
  const terms=query.value.trim().toLowerCase().split(/\s+/);
  return props.operations.filter(op=>{
    const text=[op.method,op.path,op.group,op.title,op.hint,op.stream?'SSE':'',op.operation.summary,op.id,
      op.id==='submitRewriteTask'?'批量改写':''].join(' ').toLowerCase();
    return terms.every(term=>text.includes(term));
  });
});
const groups=computed(()=>{
  const map=new Map();
  for(const item of matches.value){
    if(!map.has(item.group))map.set(item.group,[]);
    map.get(item.group).push(item);
  }
  return [...map];
});
function toggle(name){
  if(collapsed.value.has(name))collapsed.value.delete(name);
  else collapsed.value.add(name);
}
watch(query,()=>collapsed.value.clear());
watch(()=>props.active,async op=>{
  if(op){
    if(!matches.value.includes(op))query.value='';
    collapsed.value.delete(op.group);
  }
  await nextTick();
  tree.value?.querySelector('[aria-current="page"]')?.scrollIntoView({block:'nearest'});
},{immediate:true});
</script>

<template>
  <nav class="catalog" aria-label="接口目录">
    <div class="catalog-search">
      <Search/>
      <input type="search" v-model="query" placeholder="搜索名称、路径或方法" aria-label="搜索接口"
        @keydown.enter.prevent="matches.length===1&&emit('select',matches[0])" @keydown.esc.stop.prevent="query=''">
      <button v-if="query" aria-label="清空搜索" @click="query=''"><X/></button>
    </div>
    <div class="branches" ref="tree">
      <button class="home" :aria-current="!active?'page':undefined" @click="emit('select',null)"><House/>首页</button>
      <section v-for="[name,items] in groups" :key="name" class="api-group" :aria-label="name">
        <h2><button class="group-toggle" :aria-expanded="!collapsed.has(name)" @click="toggle(name)">
          <Folder v-if="collapsed.has(name)"/><FolderOpen v-else/>{{name}}<small>{{items.length}}</small><ChevronDown/>
        </button></h2>
        <template v-if="!collapsed.has(name)">
          <a v-for="op in items" :key="op.id" :href="op.href" class="endpoint-link" :aria-current="active?.id===op.id?'page':undefined"
            :title="op.method+' '+op.path+' · '+op.hint" :aria-label="op.method+' '+op.title+' '+op.path"
            @click.exact.prevent="emit('select',op)" @keydown.space.prevent="emit('select',op)">
            <span class="method" :class="op.method">{{op.method}}</span>
            <span>{{op.title}}</span><small v-if="op.stream">SSE</small>
          </a>
        </template>
      </section>
      <div v-if="!groups.length" class="no-operations">没有匹配的接口<button @click="query=''">查看全部接口</button></div>
    </div>
  </nav>
</template>

<style scoped>
.catalog{display:flex;flex-direction:column;background:#f8fafb;border-right:1px solid var(--line);min-height:0;min-width:0}
.catalog-search{display:flex;align-items:center;gap:8px;margin:12px;padding:0 10px;height:36px;border:1px solid #d5e0e4;background:white;border-radius:6px;color:#778e99;flex:none}
.catalog-search:focus-within{border-color:var(--accent)}
.catalog-search input{border:0;outline:0;background:none;color:#314755;min-width:0;width:100%;font-size:13px}
.catalog-search input::-webkit-search-cancel-button{display:none}
.catalog-search button{padding:1px;margin-right:-5px;min-height:24px}
.branches{flex:1;overflow:auto;scrollbar-width:thin;padding-bottom:12px}
h2{margin:0}
.home,.group-toggle,.endpoint-link{display:flex;align-items:center;justify-content:flex-start;width:100%;padding:0 14px;min-height:39px;gap:9px;font-size:14px;color:#304957;text-decoration:none;border:0;border-radius:0;font-weight:600}
.home svg,.group-toggle svg{color:#68828d}
.group-toggle svg:last-child{width:15px;margin-left:auto}
.group-toggle[aria-expanded=false] svg:last-child{transform:rotate(-90deg)}
.group-toggle small{font-size:11px;font-weight:500;line-height:18px;border-radius:5px;min-width:20px;background:#e8eef0;color:#586e77}
.endpoint-link{min-height:36px;font-weight:400;font-size:13px;padding-left:23px;gap:10px;color:#465c69}
.endpoint-link:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.endpoint-link:hover,.group-toggle:hover:enabled,.home:hover:enabled{color:#066c5e;background:#eaf4f2}
[aria-current=page]{box-shadow:inset -3px 0 var(--accent);background:#dcf4ed;color:#036b5c;font-weight:600}
.endpoint-link small{margin-left:auto;font-size:10px;font-weight:600;color:#527286}
.method{font:700 11px/20px Arial,sans-serif;min-width:40px;border-radius:4px;text-align:center;color:#037561;background:#dcf3ea}
.GET{color:#206796;background:#e1f0fc}
[aria-current=page] .method{background:#ffffffb8}
.no-operations{padding:18px;text-align:center;color:#657b88}
.no-operations button{margin:auto;color:var(--accent)}
@media(max-height:820px) and (min-width:901px){
  .catalog-search{margin:9px 11px;height:33px}
  .home,.group-toggle{min-height:34px}
  .endpoint-link{min-height:32px}
}
</style>
