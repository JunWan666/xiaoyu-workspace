<script setup>
import {computed,onMounted,ref} from 'vue';
import {ShieldCheck,UserRound,KeyRound,RefreshCw,Pencil,LogOut,LockKeyhole,Globe,Check} from 'lucide-vue-next';
import {api,loginRequired} from '../api.js';
import KeyReceipt from '../KeyReceipt.vue';
import SecretInput from '../SecretInput.vue';

const state=ref(null),action=ref(''),pending=ref(false),error=ref(''),success=ref('');
const username=ref(''),current=ref(''),password=ref(''),confirmation=ref('');
const enabled=computed(()=>!!state.value?.enabled);
const first=computed(()=>!state.value?.initialized);
const editing=computed(()=>action.value==='edit'||(action.value==='enable'&&first.value));
const titles={enable:'开启登录鉴权',disable:'关闭登录鉴权',edit:'保存修改',rotate:'确认重置 API Key'};
defineExpose({pending});

function choose(next){
  action.value=next;
  username.value=state.value?.username||'';
  current.value=password.value=confirmation.value=error.value=success.value='';
}
async function load(){
  pending.value=true;error.value='';
  try{state.value=await api.auth();}
  catch(e){error.value=e.message;}
  finally{pending.value=false;}
}
async function save(){
  if(pending.value)return;
  error.value='';
  if(editing.value&&password.value!==confirmation.value){error.value='两次输入的密码不一致。';return;}
  if(action.value==='edit'&&!password.value&&username.value.trim()===state.value.username){
    error.value='请修改用户名或填写新密码。';return;
  }
  pending.value=true;
  try{
    const change=action.value;
    const info=await api.updateAuth({action:change,currentPassword:current.value,
      ...(editing.value?{username:username.value,password:password.value}:{})});
    state.value=info;
    loginRequired.value=info.enabled;
    choose('');
    if(change==='disable'){location.reload();return;}
    success.value=change==='edit'?'账号已更新，其他设备需重新登录。':change==='rotate'?'旧密钥已失效，请更新调用程序。':'登录鉴权已开启，当前设备已登录。';
  }catch(e){error.value=e.message;}
  finally{pending.value=false;}
}
async function logout(){
  pending.value=true;
  try{await api.logout();location.reload();}
  catch(e){error.value=e.message;pending.value=false;}
}
onMounted(load);
</script>
<template>
  <div class="security">
    <section>
      <header>
        <div class="icon-tile"><ShieldCheck/></div>
        <div class="grow">
          <h2>登录鉴权</h2>
          <p>{{enabled?'所有设备均需登录，程序调用需提供 API Key。':'开启后，本机和局域网设备都需要管理员账号才能访问。'}}</p>
        </div>
        <button class="switch" role="switch" aria-label="登录鉴权" :aria-checked="enabled"
          :disabled="pending||!state" @click="choose(action?'':enabled?'disable':'enable')"><i/></button>
      </header>
      <form v-if="action" :key="action" @submit.prevent="save">
        <h3><LockKeyhole/>{{first?'创建管理员':action==='edit'?'修改用户名或密码':titles[action]}}</h3>
        <p v-if="first">创建后自动登录。请先完成这一步，再开放内网穿透。</p>
        <p v-else-if="action==='disable'" class="warning">请先停止内网穿透。关闭后恢复原有访问策略，可信设备可能直接获得全部管理权限。保留管理员账号，自动生成的登录模式 API Key 将失效。</p>
        <p v-else-if="action==='rotate'" class="warning">旧密钥立即失效。所有使用它的程序都需要更新密钥。</p>
        <p v-else-if="action==='edit'">只修改用户名时，新密码留空。保存后其他设备需要重新登录。</p>
        <p v-else>使用已创建的管理员账号 {{state.username}} 重新开启。</p>
        <template v-if="editing">
          <label for="auth-user">用户名</label>
          <input id="auth-user" v-model="username" autocomplete="username" required maxlength="48" placeholder="最多 48 个字符，不能包含空格">
        </template>
        <input v-else type="hidden" autocomplete="username" :value="state.username">
        <template v-if="!first">
          <label for="auth-current">当前密码</label>
          <SecretInput id="auth-current" label="当前密码" v-model="current" autocomplete="current-password" required maxlength="128" placeholder="输入当前密码" :disabled="pending"/>
        </template>
        <template v-if="editing">
          <label for="auth-new">{{first?'密码':'新密码'}}</label>
          <SecretInput id="auth-new" :label="first?'密码':'新密码'" v-model="password" autocomplete="new-password" :required="first" minlength="10" maxlength="128" placeholder="10 至 128 个字符" :disabled="pending"/>
          <label for="auth-confirm">{{first?'确认密码':'确认新密码'}}</label>
          <SecretInput id="auth-confirm" :label="first?'确认密码':'确认新密码'" v-model="confirmation" autocomplete="new-password" :required="first||!!password" maxlength="128" placeholder="再次输入密码" :disabled="pending"/>
        </template>
        <div class="actions">
          <button type="submit" class="primary" :class="{danger:action==='disable'}" :disabled="pending">{{pending?'正在保存…':first?'创建并开启登录':titles[action]}}</button>
          <button type="button" class="secondary" :disabled="pending" @click="choose('')">取消</button>
        </div>
      </form>
      <p v-if="error" class="warning" role="alert">{{error}} <button v-if="!state" @click="load">重试</button></p>
      <p class="success" v-if="success" role="status"><Check/>{{success}}</p>
      <div v-if="state&&!action" class="block">
        <h3><UserRound/>管理员</h3>
        <p v-if="first">尚未创建账号。打开上方开关即可设置用户名和密码。</p>
        <template v-else>
          <div class="account">
            <strong>{{state.username}}</strong>
            <button v-if="enabled" class="secondary" :disabled="pending" @click="choose('edit')"><Pencil/>修改账号</button>
            <button v-if="enabled" class="secondary" :disabled="pending" @click="logout"><LogOut/>退出登录</button>
          </div>
          <p>{{enabled?'登录有效期为 12 小时。重启服务后需要重新登录。':'已保留账号。再次开启时，需要输入当前密码。'}}</p>
        </template>
      </div>
      <div class="block" v-if="enabled&&!action">
        <h3><KeyRound/>API Key</h3>
        <p v-if="state.apiMode==='environment'">使用服务器配置的 XIAOYU_API_KEY，请在部署环境中更换。</p>
        <p v-else-if="state.apiMode==='invalid'" class="warning">服务器密钥不足 32 字节，API 已停用。请更新 XIAOYU_API_KEY 后重启。</p>
        <template v-else>
          <p v-if="state.apiMode==='account'&&!state.apiKeyCopyable">旧版仅保存了校验值。复制时可补填原密钥并加密保存。若已丢失，需重置并更新调用程序。</p>
          <p v-else>每次复制都需验证登录密码。修改密码不会更换 API Key。</p>
          <div class="actions">
            <KeyReceipt v-if="state.apiMode==='account'" :state="state" :disabled="pending" @migrated="state.apiKeyCopyable=true"/>
            <button class="secondary" :disabled="pending" @click="choose('rotate')"><RefreshCw/>{{state.apiMode==='missing'?'生成 API Key':'重置 API Key'}}</button>
          </div>
        </template>
      </div>
    </section>
    <aside>
      <h3><ShieldCheck/>访问说明</h3>
      <div><UserRound/><p><b>网页管理</b>登录后可以管理渠道和所有文档。启用期间，局域网访问码和免密设置都会暂停生效。</p></div>
      <div><KeyRound/><p><b>程序调用</b>将 API Key 填入客户端，或发送 <code>Authorization: Bearer &lt;API Key&gt;</code>。网页密码仅用于登录。</p></div>
      <div><Globe/><p><b>内网穿透</b>先启用鉴权，再将 HTTPS 入口转到本机 5678 端口。请保留访问域名的 Host 请求头，切勿直接暴露 HTTP 端口。</p></div>
      <div><LockKeyhole/><p><b>共用电脑</b>退出后浏览器仍会保留本地草稿。请在私人设备上使用，或开启无痕窗口。</p></div>
    </aside>
  </div>
</template>
<style scoped>
section,aside{min-width:0}
header,.account,.actions,h3,aside div,.success{display:flex;align-items:center;gap:12px}
.icon-tile{display:grid;place-items:center;flex:none;width:44px;height:44px;border-radius:13px;background:var(--faint);color:var(--accent)}
.icon-tile svg{width:22px;height:22px}
h2,h3{margin:0;font-size:16px;font-weight:650}h3{font-size:15px;gap:8px}h3 svg,aside svg{color:var(--accent)}
p{font-size:13px;color:#607581;line-height:1.75;overflow-wrap:anywhere;margin-top:5px}
aside{background:#f6f9fa;border-radius:14px;padding:clamp(18px,1.6vw,32px)}
aside div{align-items:flex-start;margin-top:20px}aside div svg{margin-top:4px}aside p{margin:0}
b{display:block;color:#324852;font-weight:600;margin-bottom:2px}
.block,form{border-top:1px solid #e6eded;margin-top:22px;padding-top:20px}
.account,.actions{flex-wrap:wrap;gap:8px;margin:12px 0}
strong{overflow-wrap:anywhere;flex:1;min-width:80px}
label{display:block;margin:14px 0 5px;font-weight:550}
form :deep(input){border:1px solid #d5e0e3;padding:10px 12px;width:100%;border-radius:9px;outline-color:var(--accent)}
.actions{margin-top:20px}.secondary{font-size:13px;color:#087464}
.warning,.success{margin-top:12px;color:#a14627}.success{color:#057665;gap:6px}
button.primary.danger{background:#ad4233}
@container(max-width:440px){.icon-tile{display:none}.account strong{flex-basis:100%}form :deep(input){font-size:16px}}
</style>
