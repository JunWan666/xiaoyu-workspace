<script setup>
import {computed} from 'vue';
import {Gauge} from 'lucide-vue-next';

const props=defineProps({speed:Object,average:Boolean});
const description=computed(()=>{
  const s=props.speed;
  if(!s)return '正在等待模型输出';
  const method=s.estimated?'部分请求尚无用量数据，按输出文本估算。':'按模型服务返回的输出 token 计数。';
  const period=props.average?'本次共 '+(s.estimated?'约 ':'')+s.tokens+' token，平均速度包含等待和补改。':'最近 2 秒的并发输出合计。';
  const jobs=s.active==null?'':'当前执行 '+s.active+' 路，排队 '+s.waiting+' 个请求。';
  return period+method+jobs;
});
</script>
<template>
  <span class="output-speed" :class="{average}" :title="description">
    <Gauge aria-hidden="true"/>
    <template v-if="speed">{{average?'平均 ':''}}{{speed.estimated?'约 ':''}}{{speed.tokensPerSecond.toFixed(1)}} tok/s</template>
    <template v-else>— tok/s</template>
  </span>
</template>
<style scoped>
.output-speed{display:inline-flex;align-items:center;gap:5px;flex:none;white-space:nowrap;font-size:13px;font-weight:600;line-height:1.55;font-variant-numeric:tabular-nums;color:#047460}
.output-speed svg{width:15px;height:15px}
.average{font-size:12px;color:#57717b;font-weight:500}
@media(max-width:540px){.output-speed{font-size:12px}.output-speed svg{display:none}}
</style>
