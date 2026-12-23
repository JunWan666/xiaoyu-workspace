<script setup>
import {ref,onMounted} from 'vue';
import {LockKeyhole,ArrowRight,RefreshCw} from 'lucide-vue-next';
import {api,remoteDesk,locked} from './api.js';
import App from './App.vue';
import {ownerOnly,router} from './router.js';

const ready=ref(false),enabled=ref(false),busy=ref(false),code=ref(''),error=ref('');
async function connect(login=false){
  if(busy.value)return;
  busy.value=true;error.value='';
  try{
    if(login)await api.login(code.value.trim());
    const access=await api.access();
    remoteDesk.value=!access.local;
    enabled.value=access.enabled;
    if(access.authenticated&&remoteDesk.value&&ownerOnly(router.currentRoute.value))await router.replace('/');
    locked.value=!access.authenticated;
    if(!locked.value){ready.value=true;code.value='';}
  }catch(e){error.value=e.message==='Failed to fetch'?'无法连接工作台，请检查网络连接。':e.message;}
  finally{busy.value=false;}
}
onMounted(()=>connect());
</script>
<template>
  <div v-if="ready" class="app-shell" :hidden="locked"><App/></div>
  <main v-if="locked||error" class="gate" aria-label="局域网登录">
    <form @submit.prevent="connect(enabled)">
      <img src="/mark.svg" width="42" height="42" alt="">
      <h1>小鱼写作台</h1>
      <template v-if="enabled">
        <p>输入工作台本机提供的访问码，连接这台设备。</p>
        <label for="access"><LockKeyhole/>局域网访问码</label>
        <input id="access" v-model="code" type="password" required autocomplete="current-password" placeholder="输入访问码" :disabled="busy">
      </template>
      <p v-else-if="!error">此地址尚未开放。请在工作台本机的「设置 → 局域网访问」中开启。</p>
      <p v-if="error" class="warning" role="alert">{{error}}</p>
      <button class="primary" :disabled="busy||(enabled&&!code.trim())">
        {{busy?'正在连接…':enabled?'进入工作台':'重新连接'}}<ArrowRight v-if="enabled"/><RefreshCw v-else/>
      </button>
    </form>
  </main>
</template>
<style scoped>
.app-shell:not([hidden]){display:contents}
.gate{display:grid;place-items:center;min-height:100dvh;padding:20px;background:radial-gradient(circle at 50% 20%,#e3f6f0,transparent 55%),#f4f8f9}
form{width:min(100%,394px);padding:32px;border:1px solid var(--line);border-radius:18px;background:white;box-shadow:0 14px 60px #1848430d}
h1{margin:13px 0 8px;font-size:22px}
p{color:var(--text);line-height:1.8}
label{display:flex;gap:7px;align-items:center;margin:24px 0 8px;font-size:13px;font-weight:600}
input{width:100%;padding:10px 13px;border:1px solid #c9d9d9;border-radius:9px;font-size:16px;outline-color:var(--accent)}
button{width:100%;margin-top:20px}.warning{color:#b5483d;margin-top:9px}
</style>
