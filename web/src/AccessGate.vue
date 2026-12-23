<script setup>
import {ref,onMounted} from 'vue';
import {LockKeyhole,ArrowRight,RefreshCw,UserRound,KeyRound} from 'lucide-vue-next';
import {api,remoteDesk,locked,loginRequired,setupRequired} from './api.js';
import App from './App.vue';
import KeyReceipt from './KeyReceipt.vue';
import SecretInput from './SecretInput.vue';
import {ownerOnly,router} from './router.js';

const ready=ref(false),enabled=ref(false),busy=ref(false),code=ref(''),error=ref('');
const username=ref(''),password=ref(''),confirmation=ref(''),created=ref(null);
async function connect(login=false){
  if(busy.value)return;
  busy.value=true;error.value='';
  try{
    if(login&&setupRequired.value){
      if(password.value!==confirmation.value)throw Error('两次输入的密码不一致。');
      const result=await api.setup({username:username.value,password:password.value,setupCode:code.value});
      if(result.apiMode==='account')created.value=result;
    }else if(login){
      await api.login(loginRequired.value?{username:username.value,password:password.value}:{code:code.value.trim()});
    }
    password.value='';confirmation.value='';code.value='';
    const access=await api.access();
    remoteDesk.value=!access.local;
    loginRequired.value=!!access.loginRequired;
    setupRequired.value=!!access.setupRequired;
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
  <div v-if="ready&&!locked&&!created" class="app-shell"><App/></div>
  <main v-else-if="locked||error||created" class="gate" :aria-label="loginRequired?'工作台登录':'局域网登录'">
    <form v-if="created" @submit.prevent="created=null">
      <header>
        <img src="/mark.svg" width="42" height="42" alt="">
        <h1>管理员已创建</h1>
      </header>
      <p>工作台已生成独立密钥。现在可以验证密码复制，之后也能在「登录与安全」中复制。</p>
      <div class="copy-action"><KeyReceipt :state="created"/></div>
      <button class="primary">进入工作台<ArrowRight/></button>
    </form>
    <form v-else :class="{setup:setupRequired}" @submit.prevent="connect(enabled||loginRequired)">
      <header>
        <img src="/mark.svg" width="42" height="42" alt="">
        <h1>{{setupRequired?'创建管理员':'小鱼写作台'}}</h1>
      </header>
      <template v-if="loginRequired">
        <p>{{setupRequired?'初始化码来自 XIAOYU_SETUP_CODE。':'使用管理员账号登录，继续上次的工作。'}}</p>
        <div class="credentials">
          <div v-if="setupRequired">
            <label for="setup-code"><KeyRound/>初始化码</label>
            <SecretInput id="setup-code" label="初始化码" v-model="code" required autocomplete="off" placeholder="输入初始化码" :disabled="busy"/>
          </div>
          <div>
            <label for="username"><UserRound/>用户名</label>
            <input id="username" v-model="username" required maxlength="48" autocomplete="username" placeholder="输入用户名" :disabled="busy">
          </div>
          <div>
            <label for="password"><LockKeyhole/>密码</label>
            <SecretInput id="password" label="密码" v-model="password" required :minlength="setupRequired?10:1" maxlength="128" :autocomplete="setupRequired?'new-password':'current-password'" :placeholder="setupRequired?'至少 10 个字符':'输入密码'" :disabled="busy"/>
          </div>
          <div v-if="setupRequired">
            <label for="confirm"><LockKeyhole/>确认密码</label>
            <SecretInput id="confirm" label="确认密码" v-model="confirmation" required maxlength="128" autocomplete="new-password" placeholder="再次输入密码" :disabled="busy"/>
          </div>
        </div>
      </template>
      <template v-else-if="enabled">
        <p>输入工作台本机提供的访问码，连接这台设备。</p>
        <div class="credentials">
          <div>
            <label for="access"><LockKeyhole/>局域网访问码</label>
            <SecretInput id="access" label="局域网访问码" v-model="code" required autocomplete="current-password" placeholder="输入访问码" :disabled="busy"/>
          </div>
        </div>
      </template>
      <p v-else-if="!error">此地址尚未开放。请在工作台本机的「设置 → 局域网访问」中开启。</p>
      <p v-if="error" class="warning" role="alert">{{error}}</p>
      <button class="primary" :disabled="busy||(!loginRequired&&enabled&&!code.trim())">
        {{busy?'正在连接…':setupRequired?'创建管理员并登录':loginRequired?'登录':enabled?'进入工作台':'重新连接'}}<ArrowRight v-if="enabled||loginRequired"/><RefreshCw v-else/>
      </button>
    </form>
  </main>
</template>
<style scoped>
.app-shell:not([hidden]){display:contents}
.copy-action{display:flex;align-items:center;gap:8px;margin-top:12px}
.gate{display:flex;flex-direction:column;min-height:100vh;min-height:100dvh;padding:clamp(12px,3vw,20px);background:radial-gradient(circle at 50% 20%,#e3f6f0,transparent 55%),#f4f8f9}
form{margin:auto;flex:none;width:min(100%,400px);padding:clamp(18px,5vw,32px);border:1px solid var(--line);border-radius:18px;background:white;box-shadow:0 14px 60px #1848430d}
header{display:flex;align-items:center;gap:12px;margin-bottom:10px}
h1{font-size:22px}
p{color:var(--text);line-height:1.65;overflow-wrap:anywhere}
.credentials{display:grid;grid-template-columns:minmax(0,1fr);gap:18px;margin-top:22px}
label{display:flex;gap:7px;align-items:center;margin-bottom:7px;font-size:14px;font-weight:600}
.credentials :deep(input){width:100%;min-width:0;padding:10px 13px;border:1px solid #c9d9d9;border-radius:9px;font-size:16px;outline-color:var(--accent)}
form > .primary{width:100%;margin-top:22px}.warning{color:#b5483d;margin-top:9px}
@media(max-height:630px){
  .gate{padding-block:12px}
  form{padding-block:20px}
  header{margin-bottom:7px}header img{width:36px;height:36px}
  .credentials{margin-top:16px;gap:12px}
  label{margin-bottom:5px}
  form > .primary{margin-top:16px}
}
@media(max-height:630px) and (min-width:480px){
  .setup{width:min(100%,580px)}
  .setup .credentials{grid-template-columns:repeat(2,minmax(0,1fr));column-gap:16px}
}
@media(max-height:390px), (max-width:479px) and (max-height:560px){
  .gate{padding-block:8px}
  form{padding-block:14px}
  header img{width:30px;height:30px}
  h1{font-size:19px}p{font-size:13px}
  .credentials{margin-top:10px;gap:8px}
  .credentials :deep(input){padding-block:7px}
  form > .primary{padding-block:8px;margin-top:12px}
}
</style>
