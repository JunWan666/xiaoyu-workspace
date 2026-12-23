<script setup>
import { computed } from 'vue';
import { ChevronDown } from 'lucide-vue-next';
import { markdownGroups, htmlGroups, optionalRules } from '../../../shared/format-options.js';

const props=defineProps({options:Object,genre:String});
const draft=props.options;
const mode=computed(()=>props.genre==='html'?'html':'markdown');
const groups=computed(()=>mode.value==='html'?htmlGroups:markdownGroups);
const items=computed(()=>groups.value.flatMap(([,rows])=>rows));
const count=computed(()=>items.value.filter(([key])=>draft.rules[key]).length);
function activate(){
  draft.strip=false;
}
function setAll(on){
  activate();
  for(const [key] of items.value)draft.rules[key]=on;
}
</script>
<template>
  <div class="format-options">
    <section @change="activate">
      <div class="summary inline"><h3>{{mode==='markdown'?'Markdown':'HTML'}} 保护范围</h3>
        <span>{{count}} / {{items.length}}</span>
        <button @click="setAll(count!==items.length)">{{count===items.length?'全部取消':'全部保护'}}</button>
      </div>
      <p>勾选后原样保留。取消勾选后，允许模型改写对应内容。</p>
      <div class="groups">
        <fieldset v-for="[title,items] in groups" :key="title" :class="{headings:title==='标题'}">
          <legend>{{title}}</legend>
          <div class="check-grid">
            <label v-for="[key,name,hint] in items" :key="key" :title="hint">
              <input type="checkbox" v-model="draft.rules[key]" :aria-label="name" :data-option="key">
              <span>{{name}}</span><small>{{hint}}</small>
            </label>
          </div>
        </fieldset>
      </div>
      <p v-if="mode==='html'">脚本与样式关闭保护后，仅处理单独的说明注释。程序代码和资源地址始终保留。</p>
      <details v-else>
        <summary><ChevronDown/>行内元素和短图注</summary>
        <p>行内代码和加粗通常需要和前后句一起调整。这里可以额外锁定，命令和路径默认保留。</p>
        <div class="check-grid"><label v-for="[key,name,hint] in optionalRules" :key="key"><input type="checkbox" v-model="draft.rules[key]" :aria-label="name"><span>{{name}}</span><small>{{hint}}</small></label></div>
      </details>
    </section>
  </div>
</template>
<style scoped>
h3{margin:0;font-weight:650;font-size:15px;color:#223846}
.groups{margin-top:10px;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:white}
.check-grid label{display:flex;gap:10px;align-items:center;cursor:pointer}
.check-grid label:hover{background:#f5f9f8}
input{margin:0;accent-color:var(--accent);width:16px;height:16px;flex:none}
small,p{font-size:12px;color:#657782}
p{margin:4px 0 0;line-height:1.7}
.summary span{padding:1px 7px;background:var(--faint);color:var(--accent);font-size:12px;font-weight:600;border-radius:6px}
.summary button{margin-left:auto;font-size:12px;color:var(--accent);padding:2px 4px;min-height:26px}
fieldset{min-width:0;border:0;margin:0;padding:0 12px 10px}
fieldset+fieldset{border-top:1px solid var(--line)}
legend{display:contents;font-weight:650;font-size:12px;color:#4c6571}
.check-grid{display:grid;gap:1px;margin-top:4px}
fieldset{padding-top:10px}
.check-grid label{padding:6px 4px;border-radius:6px;font-size:13px;gap:9px}
.check-grid span{min-width:84px}
.check-grid small{overflow-wrap:anywhere}
.headings .check-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
.headings span{min-width:20px;font-weight:600}
details{margin-top:12px}
summary{display:flex;align-items:center;gap:5px;font-size:13px;color:var(--accent);cursor:pointer}
details[open] svg{transform:rotate(180deg)}
@media(max-width:440px){
  .headings .check-grid small{font-size:11px}
  .headings .check-grid label{gap:5px}
}
</style>
