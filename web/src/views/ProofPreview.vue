<script setup>
import {defineComponent,h,ref,shallowRef,watch,onUnmounted,nextTick} from 'vue';
import {markdownTree} from '../../../shared/markdown-tree.js';
import {layout} from '../linkedScroll.js';

const props=defineProps({text:String,editor:HTMLElement,linked:Boolean,showImages:Boolean});
const article=ref(),tree=shallowRef(null);
let timer,observer,positions=null;
const external=url=>/^https?:\/\/[^\s\\]+$/iu.test(url||'');
const tags={paragraph:'p',strong:'strong',emphasis:'em',delete:'del',blockquote:'blockquote',listItem:'li',break:'br',thematicBreak:'hr'};
const definitions=new Map();
const PreviewImage=defineComponent({
  props:{src:String,alt:String,title:String},
  setup(image){
    const failed=ref(false);
    watch(()=>image.src,()=>{failed.value=false;});
    function retry(event){
      event.preventDefault();
      failed.value=false;
      invalidate();
    }
    return ()=>failed.value
      ? h('span',{class:'image-label',title:image.src},[
          '图片加载失败 · '+image.alt,
          h('button',{type:'button',onClick:retry},'重试'),
        ])
      : h('img',{key:image.src,loading:'lazy',decoding:'async',referrerpolicy:'no-referrer',alt:image.alt,title:image.title,
          onLoad:invalidate,onError:()=>{failed.value=true;invalidate();},src:image.src});
  },
});
function nodeView(n){
  const children=()=>n.children?.map(nodeView);
  switch(n.type){
    case 'text':return n.value;
    case 'heading':return h('h'+n.depth,children());
    case 'list':return h(n.ordered?'ol':'ul',{start:n.ordered?n.start:null},children());
    case 'listItem':return h('li',{},[...(typeof n.checked==='boolean'?[h('input',{type:'checkbox',disabled:true,checked:n.checked})]:[]),...children()]);
    case 'code':return h('pre',{'data-language':n.lang||''},h('code',n.value));
    case 'inlineCode':case 'inlineMath':return h('code',n.value);
    case 'math':case 'yaml':return h('pre',n.value);
    case 'html':return h('code',n.value);
    case 'link':case 'linkReference':{
      const url=n.url||definitions.get(n.identifier);
      return external(url)||/^mailto:/i.test(url||'') ? h('a',{href:url,target:'_blank',rel:'noopener noreferrer',title:n.title},children()) : h('span',children());
    }
    case 'image':case 'imageReference':{
      const src=n.url||definitions.get(n.identifier);
      if(props.showImages && external(src))return h(PreviewImage,{src,alt:n.alt||'图片',title:n.title});
      return h('span',{class:'image-label',title:src},'图片 · '+(n.alt||'未命名'));
    }
    case 'table':{
      const row=(r,tag)=>h('tr',r.children.map((cell,i)=>h(tag,{style:{textAlign:n.align?.[i]}},cell.children.map(nodeView))));
      return h('div',{class:'table-wrap'},h('table',[h('thead',[row(n.children[0],'th')]),h('tbody',n.children.slice(1).map(r=>row(r,'td')))]));
    }
    case 'footnoteReference':return h('sup',n.label);
    case 'footnoteDefinition':return h('aside',[n.label+' · ',...children()]);
    default:return tags[n.type]?h(tags[n.type],children()):n.value||'';
  }
}
// 仅创建允许的 DOM 节点。原始 HTML 按普通文字处理，链接不允许脚本协议。
const Content=()=>{
  const nodes=tree.value?.children||[];
  definitions.clear();
  for(const n of nodes)if(n.type==='definition')definitions.set(n.identifier,n.url);
  return nodes.filter(n=>n.type!=='definition').map(n=>h('div',{'data-offset':n.position.start.offset},[nodeView(n)]));
};
function invalidate(){positions=null;}
function sync(){
  const box=article.value,ed=props.editor;
  if(!box||!ed?.clientWidth||!props.linked||ed.value!==props.text||!tree.value)return;
  const max=ed.scrollHeight-ed.clientHeight,other=box.scrollHeight-box.clientHeight;
  if(max<1||other<1){box.scrollTop=0;return;}
  if(!positions){
    const {box:mirror,node,range}=layout(ed,props.text);
    const points=[[0,0]];
    try{
      const origin=mirror.getBoundingClientRect().top;
      for(const child of box.querySelectorAll('[data-offset]')){
        const pos=Number(child.dataset.offset);
        if(pos>=props.text.length)continue;
        range.setStart(node,pos);range.setEnd(node,pos+1);
        const y=range.getBoundingClientRect().top-origin-18,z=child.offsetTop-18;
        if(y>points.at(-1)[0]&&z>points.at(-1)[1]&&y<max&&z<other)points.push([y,z]);
      }
    }finally{mirror.remove();}
    positions=[...points,[max,other]];
  }
  const y=ed.scrollTop;
  for(let i=1;i<positions.length;i++){
    const [a,b]=positions[i-1],[c,d]=positions[i];
    if(y<=c+1){box.scrollTop=b+(d-b)*(y-a)/(c-a);break;}
  }
}
function refresh(){invalidate();nextTick(sync);}
watch(()=>props.text,(value,old)=>{
  clearTimeout(timer);
  const parse=()=>{
    try{tree.value=markdownTree(value);}
    catch{tree.value={children:[{type:'text',value,position:{start:{offset:0}}}]};}
    refresh();
  };
  if(old===undefined)parse();else timer=setTimeout(parse,90);
},{immediate:true});
watch([()=>props.editor,article],([editor,box],_,cleanup)=>{
  if(!box||!editor)return;
  observer=new ResizeObserver(refresh);
  observer.observe(editor);observer.observe(box);
  editor.addEventListener('scroll',sync,{passive:true});
  cleanup(()=>{observer.disconnect();editor.removeEventListener('scroll',sync);});
},{immediate:true,flush:'post'});
watch(()=>props.showImages,invalidate,{flush:'post'});
watch(()=>props.linked,refresh,{flush:'post'});
onUnmounted(()=>{clearTimeout(timer);observer?.disconnect();});
</script>

<template>
  <div class="md-preview" ref="article" role="region" aria-label="Markdown 预览正文" tabindex="0">
    <Content v-if="text.trim()"/>
    <p class="empty-note" v-else>编辑待校对稿，预览会在这里同步更新。</p>
  </div>
</template>

<style scoped>
.md-preview{position:relative;overflow:auto;flex:1;min-height:0;min-width:0;padding:18px 22px 48px;line-height:1.9;font-size:var(--proof-font);color:#293b42;overflow-wrap:anywhere;scrollbar-width:thin}
.md-preview :deep([data-offset]){display:flow-root;margin-bottom:1em}
.md-preview :deep(:is(h1,h2,h3,h4,h5,h6)){display:block;line-height:1.45;margin:.25em 0;color:#173539;font-weight:700}
.md-preview :deep(h1){font-size:1.65em}.md-preview :deep(h2){font-size:1.34em;border-bottom:1px solid #e0ebe9;padding-bottom:8px}.md-preview :deep(h3){font-size:1.16em}
.md-preview :deep(blockquote){margin:0;padding:10px 15px;background:#f2f8f6;border-left:3px solid #43ad97;color:#4b6967}
.md-preview :deep(a){color:#057c6c;text-underline-offset:3px}
.md-preview :deep(:is(ul,ol)){padding-left:1.55em;margin:0}
.md-preview :deep(li>p){display:inline}
.md-preview :deep(input){accent-color:#087766;margin-right:6px}
.md-preview :deep(:is(code,pre)){font: .9em/1.7 Consolas,monospace;border-radius:5px}
.md-preview :deep(code){background:#eef3f4;padding:.12em .28em}
.md-preview :deep(pre){background:#203338;color:#e0f1ee;overflow-x:auto;padding:13px 16px}
.md-preview :deep(pre code){font:inherit;color:inherit;background:none;padding:0}
.md-preview :deep(hr){border:0;border-top:1px solid #d5e4e3}
.md-preview :deep(img){max-width:100%;height:auto;vertical-align:middle;border-radius:6px}
.md-preview :deep(.image-label){display:block;text-align:center;background:#f6f9f9;border:1px dashed #c9dbda;border-radius:8px;padding:12px;font-size:13px;color:#647d80}
.md-preview :deep(.image-label button){display:inline-flex;margin-left:8px;padding:2px 8px;min-height:26px;font-size:12px;background:var(--faint);color:var(--accent)}
.md-preview :deep(.table-wrap){max-width:100%;overflow:auto}
.md-preview :deep(table){border-collapse:collapse;width:100%;font-size:.92em}
.md-preview :deep(:is(th,td)){padding:6px 11px;border:1px solid #d7e3e4;min-width:4em}
.md-preview :deep(th){background:#f4f8f9}
.empty-note{color:var(--muted);font-size:14px;text-align:center;margin-block:36px}
</style>
