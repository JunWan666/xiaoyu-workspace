<script setup>
import {computed} from 'vue';
const {value}=defineProps({value:String});
// 只为短示例和普通 JSON 着色，长文和 SSE 保持纯文本，避免流式更新时反复构建节点。
const tokens=computed(()=>{
  if(!value||value.length>32000||!/^\s*[\[{]/.test(value))return null;
  const result=[];
  let offset=0;
  for(const match of value.matchAll(/"(?:\\.|[^"\\])*"|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)){
    const text=match[0];
    if(offset<match.index)result.push({text:value.slice(offset,match.index)});
    offset=match.index+text.length;
    const kind=text.startsWith('"')?(value[offset]===':'?'key':'string'):'literal';
    result.push({kind,text});
  }
  if(offset<value.length)result.push({text:value.slice(offset)});
  return result;
});
</script>
<template>
  <pre><template v-if="tokens"><span v-for="(token,i) in tokens" :key="i" :class="token.kind">{{token.text}}</span></template><template v-else>{{value}}</template></pre>
</template>
<style scoped>
.key{color:#235d9b}
.string{color:#08725e}
.literal{color:#934d21}
</style>
