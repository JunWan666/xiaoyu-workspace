<script setup>
import {computed,nextTick,onUnmounted,ref} from 'vue';
import {Copy,LockKeyhole} from 'lucide-vue-next';
import Modal from './Modal.vue';
import SecretInput from './SecretInput.vue';
import {api} from './api.js';
import {notify} from './ui.js';

const props=defineProps({state:{type:Object,required:true},disabled:Boolean});
const emit=defineEmits(['migrated']);
const opened=ref(false),pending=ref(false),password=ref(''),existing=ref(''),error=ref('');
const manual=ref(''),field=ref(null),copied=ref(false);
const legacy=computed(()=>props.state.apiMode==='account'&&!props.state.apiKeyCopyable);
let request,timeout;
function clear(){
  password.value=existing.value=manual.value=error.value='';
  clearTimeout(timeout);
  request?.abort();
  opened.value=false;
}
function open(){
  if(pending.value||props.disabled)return;
  copied.value=false;
  clearTimeout(timeout);
  request=new AbortController();
  opened.value=true;
}
async function copy(){
  if(pending.value||!password.value)return;
  pending.value=true;
  error.value='';
  const {signal}=request;
  try{
    const {apiKey}=await api.copyApiKey(password.value,legacy.value?existing.value:undefined,signal);
    if(signal.aborted)return;
    if(!apiKey)throw Error('未能获取 API Key，请重试。');
    if(legacy.value)emit('migrated');
    password.value=existing.value='';
    // 局域网 HTTP 或剪贴板被禁止时，只在验证通过的弹窗内短暂提供手动复制。
    try{await navigator.clipboard.writeText(apiKey);}
    catch{
      if(signal.aborted)return;
      manual.value=apiKey;
      await nextTick();
      field.value?.select();
      timeout=setTimeout(clear,30000);
      return;
    }
    clear();
    copied.value=true;
    timeout=setTimeout(()=>{copied.value=false;},2000);
    notify('已复制 API Key');
  }catch(e){
    if(!signal.aborted)error.value=e.message;
    password.value='';
  }finally{pending.value=false;}
}
onUnmounted(clear);
</script>
<template>
  <button type="button" class="secondary copy-key" :disabled="disabled||pending" @click="open">
    <Copy/>复制 API Key
  </button>
  <small v-if="copied" role="status" class="copy-success">已复制</small>
  <Teleport to="body">
    <Modal v-if="opened" class="copy-dialog" title="复制 API Key" @close="clear" @keydown.esc.stop>
      <form v-if="!manual" @submit.prevent="copy">
        <div class="copy-fields">
          <p>请输入当前管理员登录密码。验证通过后，将工作台的 API Key 复制到剪贴板。</p>
          <template v-if="legacy">
            <p class="legacy">旧版仅保存了密钥校验值。首次复制需要补填原 API Key，验证后会加密保存。若已丢失，请在「登录与安全」中重置，旧密钥会失效。</p>
            <label for="existing-key">原 API Key</label>
            <SecretInput id="existing-key" label="原 API Key" v-model="existing" required autocomplete="off" placeholder="粘贴原来的工作台 API Key" :disabled="pending"/>
          </template>
          <input type="hidden" autocomplete="username" :value="state.username">
          <label for="copy-password"><LockKeyhole/>登录密码</label>
          <SecretInput id="copy-password" label="登录密码" v-model="password" required autofocus maxlength="128" autocomplete="current-password" placeholder="输入当前登录密码" :disabled="pending"/>
          <p v-if="error" class="key-error" role="alert">{{error}}</p>
        </div>
        <footer>
          <button type="button" class="secondary" @click="clear">取消</button>
          <button type="submit" class="primary" :disabled="pending||!password||(legacy&&!existing.trim())"><Copy/>{{pending?'正在验证…':'验证并复制'}}</button>
        </footer>
      </form>
      <div v-else class="copy-fields">
        <p>浏览器未允许自动复制，请手动复制下方密钥。此窗口将在 30 秒后关闭。</p>
        <input ref="field" aria-label="手动复制 API Key" readonly autocomplete="off" :value="manual" @click="$event.target.select()">
        <button type="button" class="secondary" @click="clear">完成</button>
      </div>
    </Modal>
  </Teleport>
</template>
<style scoped>
button.copy-key{color:#067662;font-size:13px}
.copy-success{color:#057665;font-size:12px}
.copy-dialog{width:min(430px,94vw)}
.copy-fields{display:grid;grid-template-columns:minmax(0,1fr);padding:20px 24px;gap:10px}
.copy-fields p{font-size:13px;color:#516875;line-height:1.75}
.copy-fields label{font-weight:550;display:flex;align-items:center;gap:6px;margin-top:3px}
.copy-fields :deep(input){width:100%;border:1px solid #d5e0e3;padding:10px 12px;border-radius:9px;outline-color:var(--accent)}
.copy-fields .legacy{background:#fffaef;border-radius:8px;color:#885319;padding:10px 12px}
.copy-fields .key-error{color:#ae3e31}
@media(max-width:480px){.copy-fields{padding:16px}.copy-fields :deep(input){font-size:16px}footer{padding:12px}}
</style>
