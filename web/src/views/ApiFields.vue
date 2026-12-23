<script setup>
import {computed,ref} from 'vue';
import {Minus,Plus,Search} from 'lucide-vue-next';

const {rows,title,response}=defineProps({rows:Array,title:String,response:Boolean});
const query=ref('');
const closed=ref(new Set(rows.filter(row=>row.branch&&row.parents.length).map(row=>row.name)));
const visible=computed(()=>{
  const text=query.value.trim().toLowerCase();
  return rows.filter(row=>text?[row.name,row.description,row.schema,row.type].join(' ').toLowerCase().includes(text):
    !row.parents.some(name=>closed.value.has(name)));
});
function toggle(name){
  if(closed.value.has(name))closed.value.delete(name);
  else closed.value.add(name);
}
</script>

<template>
  <section class="schema">
    <div class="fields-title">
      <h3>{{title}}</h3>
      <label v-if="rows.length"><Search/><input type="search" v-model="query" :aria-label="'查找'+title" placeholder="查找字段"></label>
      <button v-if="!query&&rows.some(row=>row.branch)" @click="closed=closed.size?new Set():new Set(rows.filter(row=>row.branch).map(row=>row.name))">
        {{closed.size?'全部展开':'全部收起'}}
      </button>
    </div>
    <div class="param-wrap">
      <table v-if="visible.length">
        <thead><tr><th>参数名称</th><th>参数说明</th><th v-if="!response">位置</th><th v-if="!response">必填</th><th>数据类型</th><th>Schema</th></tr></thead>
        <tbody>
          <tr v-for="row of visible" :key="row.name">
            <td>
              <div class="field" :style="{'--level':query?0:row.parents.length}">
                <button v-if="row.branch&&!query" :aria-expanded="!closed.has(row.name)" :aria-label="'展开或收起 '+row.name" @click="toggle(row.name)">
                  <Plus v-if="closed.has(row.name)"/><Minus v-else/>
                </button>
                <code :title="row.name">{{query?row.name:row.name.split('.').at(-1)}}</code>
              </div>
              <small>{{row.type}}{{row.required&&!response?' · 必填':''}}{{!response?' · '+row.location:''}}{{row.schema?' · '+row.schema:''}}</small>
            </td>
            <td>{{row.description||'—'}}</td>
            <td v-if="!response">{{row.location}}</td><td v-if="!response" :class="{must:row.required}">{{row.required?'是':'否'}}</td>
            <td>{{row.type}}</td><td>{{row.schema||'—'}}</td>
          </tr>
        </tbody>
      </table>
      <p v-else>{{rows.length?'没有匹配的字段':'无需请求参数'}}</p>
    </div>
  </section>
</template>

<style scoped>
.fields-title,.fields-title label,.field{display:flex;align-items:center;gap:7px}
.fields-title{margin-bottom:9px;flex-wrap:wrap}
h3{margin:0 auto 0 0;border-left:3px solid var(--accent);font-size:15px;padding-left:9px;line-height:21px}
.fields-title label{padding:3px 8px;border:1px solid #dce5ea;border-radius:5px;color:#728693}
.fields-title input{min-width:0;width:108px;border:0;font-size:12px;background:transparent;outline-color:var(--accent)}
.fields-title svg{width:14px}
.fields-title button{font-size:12px;min-height:26px;padding:3px;color:#047562}
.param-wrap{overflow:auto;border:1px solid var(--line);border-radius:5px}
table{width:100%;min-width:680px;table-layout:fixed;border-collapse:collapse;font-size:13px;color:#435c68}
td,th{text-align:left;overflow-wrap:anywhere;padding:10px 12px}
th{font-weight:550;color:#354c59;background:#f6f9fa}
th:first-child{width:26%}
th:nth-last-child(1){width:16%}
th:nth-last-child(2){width:12%}
th:nth-child(3):not(:nth-last-child(2)),th:nth-child(4):not(:last-child){width:8%}
td{border-top:1px solid var(--line)}
.field{padding-left:calc(var(--level)*15px)}
.field>code:only-child{padding-left:22px}
.field button{flex:none;border:1px solid #b8cacd;border-radius:3px;padding:0;width:15px;min-height:15px;color:#147b6c}
.field svg{width:12px;height:12px}
code{font:13px/1.5 ui-monospace,Consolas,monospace;color:#204455}
small{display:none}
.must{color:#b34732}
tbody tr:hover{background:#f6fbfa}
p{padding:12px;color:var(--muted);font-size:13px}
@media(max-width:1100px){td,th{padding:8px}table{min-width:600px}}
@media(max-width:760px){
  small{display:block;font-size:11px;color:#647984;margin-top:3px}
  table{min-width:0}
  th:nth-child(n+3),thead td,td:nth-child(n+3){display:none}
  th:first-child{width:40%}
  td{vertical-align:top;font-size:12px}
  .field{padding-left:calc(var(--level)*4px);gap:3px}
  .field>code:only-child{padding-left:0}
  .field code{font-size:12px}
  .fields-title input{width:80px}
  .fields-title button{padding-inline:1px}
}
</style>
