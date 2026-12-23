<script setup>
import {ref} from 'vue';
import {KeyRound,Copy,Eye,EyeOff,Check} from 'lucide-vue-next';
import {copyText} from './ui.js';
const props=defineProps({value:String});
const visible=ref(false),copied=ref(false);
async function copy(){
  copied.value=await copyText(props.value,'已复制 API Key');
}
</script>
<template>
  <div class="receipt">
    <strong><KeyRound/>保存 API Key</strong>
    <p>仅显示这一次。请在离开前保存，丢失后可以在「登录与安全」中重置。</p>
    <div class="secret">
      <input aria-label="新 API Key" :type="visible?'text':'password'" readonly autocomplete="off" :value="value" @click="$event.target.select()">
      <button type="button" class="icon" :aria-label="visible?'隐藏 API Key':'显示 API Key'" @click="visible=!visible"><EyeOff v-if="visible"/><Eye v-else/></button>
      <button type="button" @click="copy"><Check v-if="copied"/><Copy v-else/>{{copied?'已复制':'复制密钥'}}</button>
    </div>
  </div>
</template>
<style scoped>
.receipt{padding:15px;border:1px solid #b7e2d7;border-radius:12px;background:#f2fbf8;min-width:0;margin-top:16px}
strong,.secret{display:flex;align-items:center;gap:7px;color:#046f60}
p{font-size:13px;margin:6px 0 12px;color:#436863;line-height:1.7}
.secret{background:white;border:1px solid #c8dfda;border-radius:9px;gap:0;padding:2px}
input{border:0;background:transparent;padding:6px;min-width:0;flex:1;font:13px monospace}
button{font-size:13px;color:#067969;padding-inline:6px}
</style>
