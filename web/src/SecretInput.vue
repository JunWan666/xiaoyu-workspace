<script setup>
import {computed,ref,watch} from 'vue';
import {Eye,EyeOff} from 'lucide-vue-next';

defineOptions({inheritAttrs:false});
const props=defineProps({id:{type:String,required:true},label:{type:String,required:true},disabled:Boolean});
const value=defineModel({type:String});
const visible=ref(false);
const action=computed(()=>(visible.value?'隐藏':'显示')+(props.label==='API Key'?' ':'')+props.label);
watch(()=>props.disabled,disabled=>{if(disabled)visible.value=false;});
</script>

<template>
  <span class="secret-input">
    <input class="secret-value" v-bind="$attrs" :id="id" v-model="value" :type="visible?'text':'password'"
      :disabled="disabled" autocapitalize="none" autocorrect="off" :spellcheck="false">
    <button type="button" :aria-controls="id" :aria-label="action" :title="action" :disabled="disabled"
      @mousedown.prevent @click="visible=!visible">
      <EyeOff v-if="visible" aria-hidden="true"/><Eye v-else aria-hidden="true"/>
    </button>
  </span>
</template>

<style scoped>
.secret-input{display:block;min-width:0;position:relative}
.secret-input input.secret-value{display:block;width:100%;min-width:0;padding-inline-end:44px}
input::-ms-reveal{display:none}
button{position:absolute;inset:2px 2px 2px auto;width:40px;min-height:0;padding:0;color:#627a83;border-radius:7px}
button:focus-visible{outline-offset:-2px}
button svg{width:18px;height:18px}
</style>
