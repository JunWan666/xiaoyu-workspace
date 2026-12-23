<script setup>
import {Copy,Terminal} from 'lucide-vue-next';
import {copyText} from '../ui.js';
const language=defineModel({type:String});
defineProps({snippet:String});
</script>
<template>
  <section class="code-sample">
    <div class="sample-head">
      <h3><Terminal/>代码示例</h3>
      <div role="tablist" aria-label="代码语言">
        <button v-for="[id,label] in [['curl','Shell'],['javascript','Node.js'],['python','Python']]" :key="id" :aria-pressed="language===id" @click="language=id">{{label}}</button>
      </div>
      <button title="复制代码" aria-label="复制代码" @click="copyText(snippet,'已复制代码')"><Copy/></button>
    </div>
    <pre>{{snippet}}</pre>
  </section>
</template>
<style scoped>
.code-sample{min-width:0;margin-top:18px}
.sample-head,h3,[role=tablist]{display:flex;align-items:center;gap:5px}
h3{margin:0 auto 0 0;font-size:15px}
button{font-size:12px;min-height:28px;padding:4px 8px;border-radius:5px}
button[aria-pressed=true]{background:var(--faint);color:#036b58;font-weight:600}
pre{font:13px/1.7 ui-monospace,Consolas,monospace;color:#dcecef;background:#203641;border-radius:6px;margin-top:8px;padding:14px 16px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:480px;overflow:auto}
@media(max-width:580px){h3{display:none}.sample-head{justify-content:space-between}}
</style>
