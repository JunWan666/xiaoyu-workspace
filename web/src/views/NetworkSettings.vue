<script setup>
import {computed,onMounted,ref} from 'vue';
import {Wifi,Copy,Check,KeyRound,ShieldCheck,RefreshCw,LogOut,Monitor,BookOpen,KeySquare,Eye,EyeOff,Braces} from 'lucide-vue-next';
import {api,remoteDesk,loginRequired} from '../api.js';
import {copyText} from '../ui.js';

const network=ref(null),address=ref(''),code=ref(''),revealed=ref(false);
const apiKey=ref(''),showKey=ref(false);
const locationHost=location.host;
const pending=ref(false),error=ref(''),copied=ref('');
const enabled=computed(()=>!!network.value?.enabled);
const trusted=computed(()=>network.value?.trustLan===true);
const url=computed(()=>loginRequired.value||remoteDesk.value||network.value?.managed?location.origin+'/':
  address.value?'http://'+address.value+':'+network.value.port+'/':'');
const apiMode=computed(()=>network.value?.apiMode);
const endpoints=[['模型列表','v1/models'],['聊天补全','v1/chat/completions'],['单篇改写','api/v1/rewrite'],['批量改写','api/v1/rewrite/batch']];
const options=computed(()=>network.value?.interfaces||[]);
const chooseInterface=computed(()=>!loginRequired.value||network.value?.selectable);
const lanUrl=computed(()=>address.value?'http://'+address.value+':'+network.value.port+'/':'');
const apiBase=computed(()=>enabled.value&&chooseInterface.value&&lanUrl.value&&location.protocol==='http:'?lanUrl.value:url.value);
const disconnected=ref(false);
defineEmits(['security']);
defineExpose({pending});
async function update(action){
  if(pending.value||remoteDesk.value)return;
  if(action==='rotate'&&!confirm('重置后，旧访问码立即失效，其他设备需重新登录。API Key 保持不变。'))return;
  if(action==='rotateApi'&&apiMode.value==='generated'&&!confirm('旧 API Key 将立即失效，已接入的程序需要更新密钥。网页登录不受影响。'))return;
  if(action==='disable'){
    const message=!loginRequired.value?'关闭局域网访问会断开连接，并作废自动生成的访问码和 API Key。确定关闭？':
      network.value.remote?'当前连接也将被断开。请先确认能在服务本机通过回环地址访问。如使用 Docker 网桥，宿主机也可能无法重新连接。确定关闭局域网访问？':
      '关闭后，局域网设备将无法访问网页和 API。本机登录和 API Key 保持有效。确定关闭？';
    if(!confirm(message))return;
  }
  pending.value=true;error.value='';copied.value='';
  try{
    const state=action==='load'?await api.network():await api.updateNetwork({
      enabled:action!=='disable',address:chooseInterface.value?address.value:'',rotate:action==='rotate',rotateApi:action==='rotateApi'
    });
    const {code:newCode,apiKey:newKey,...info}=state;
    network.value=info;
    address.value=state.address||(chooseInterface.value?state.interfaces[0]?.address:'')||'';
    disconnected.value=action==='disable'&&state.remote;
    if(action!=='rotateApi')code.value=newCode||'';
    if(action!=='rotate'||newKey)apiKey.value=newKey||'';
    revealed.value=false;showKey.value=false;
  }catch(e){error.value=e.message;}
  finally{pending.value=false;}
}
async function copy(which){
  const value=which==='code'?code.value:which==='apiKey'?apiKey.value:which==='lan'?lanUrl.value:
    which==='loginApi'?apiBase.value+'v1':url.value+(which==='url'?'':which);
  if(await copyText(value,which==='code'?'已复制访问码':which==='apiKey'?'已复制 API Key':'已复制地址')){
    copied.value=which;
    setTimeout(()=>{if(copied.value===which)copied.value='';},1600);
  }
}
async function logout(){
  pending.value=true;
  try{await api.logout();location.reload();}
  catch(e){error.value=e.message;pending.value=false;}
}
onMounted(()=>update('load'));
</script>

<template>
  <div class="network">
    <template v-if="loginRequired">
      <section>
        <div class="section-head">
          <div class="icon-tile"><Wifi/></div>
          <div class="grow"><h2>允许局域网访问</h2>
            <p>{{!network?'正在读取访问范围…':enabled?'已允许局域网设备登录工作台和调用 API。':'已关闭局域网访问，仅允许来自回环地址的连接。'}}</p></div>
          <button role="switch" aria-label="允许局域网访问" class="switch" :aria-checked="enabled"
            :disabled="pending||!network||disconnected||(!enabled&&chooseInterface&&!address)" @click="update(enabled?'disable':'enable')"><i/></button>
        </div>
        <div v-if="disconnected" class="warning" role="status">已关闭局域网访问。请在服务本机重新连接。</div>
        <div v-if="error" class="warning" role="alert">{{error}} <button v-if="!network" @click="update('load')">重试</button></div>
        <div v-if="network&&!disconnected" class="details">
          <template v-if="chooseInterface&&!enabled">
            <label for="account-interface">监听网卡</label>
            <div class="field">
              <select id="account-interface" v-model="address" :disabled="pending||!options.length">
                <option v-if="!options.length" value="">没有可用的局域网地址</option>
                <option v-for="item in options" :key="item.address" :value="item.address">{{item.name}} · {{item.address}}</option>
              </select>
              <button class="secondary" title="刷新网卡" aria-label="刷新网卡" :disabled="pending" @click="update('load')"><RefreshCw/></button>
            </div>
            <p v-if="lanUrl">开启后通过 {{lanUrl}} 登录。</p>
          </template>
          <template v-else-if="chooseInterface">
            <label for="account-lan">局域网地址</label>
            <div class="field"><input id="account-lan" readonly :value="lanUrl"><button class="secondary" @click="copy('lan')"><Copy/>复制局域网地址</button></div>
          </template>
          <template v-else>
            <h3><Monitor/>服务器监听</h3>
            <p>部署配置为 <code>HOST={{network.host}}</code>。开关控制来自私有 IPv4 的网页和 API 请求，不更改服务器监听地址。{{enabled?'请使用服务器内网 IP 和端口 '+network.port+' 访问。':''}}</p>
          </template>
          <p v-if="network.error" class="warning">{{network.error}}</p>
        </div>
        <div class="details">
          <label for="login-url">当前工作台地址</label>
          <div class="field"><input id="login-url" readonly :value="url"><button class="secondary" @click="copy('url')"><Copy/>复制地址</button></div>
          <label for="login-base">OpenAI 兼容地址（Base URL）</label>
          <div class="field"><input id="login-base" readonly :value="apiBase+'v1'"><button class="secondary" @click="copy('loginApi')"><Copy/>复制 Base URL</button></div>
        </div>
        <button class="secondary" @click="$emit('security')"><KeyRound/>管理账号和 API Key</button>
      </section>
      <aside>
        <h3><ShieldCheck/>已启用登录鉴权</h3>
        <div><KeyRound/><p><b>连接与登录</b>打开局域网访问后，网页仍需管理员登录，API 仍需 Bearer 密钥。此开关不会更换密钥或生成访问码。</p></div>
        <div><Monitor/><p><b>当前访问地址</b>127.0.0.1 仅在服务本机可用。关闭登录鉴权后，恢复原先的局域网访问策略。</p></div>
        <div><ShieldCheck/><p><b>使用内网穿透</b>本机代理通过回环地址连接时，关闭局域网不会关闭穿透入口。需要停止外网访问时，请同时停止隧道。</p></div>
        <div v-if="network?.remote" class="warning"><Wifi/><p>当前连接来自局域网。关闭前请确认有其他方式访问服务本机。</p></div>
      </aside>
    </template>
    <template v-else>
    <section>
      <div class="section-head">
        <div class="icon-tile"><Wifi/></div>
        <div class="grow"><h2>{{trusted?'可信局域网免密完全管理':remoteDesk?'已连接到工作台':'允许局域网访问'}}</h2>
          <p v-if="trusted">已由服务器环境变量 XIAOYU_TRUST_LAN 开启。关闭此模式需修改部署配置并重启。</p>
          <p v-else>{{remoteDesk?'此设备已通过访问码登录。':network?.managed?'由部署环境控制，请在服务器上修改。':enabled?'网页和 API 使用同一端口，凭证各自独立。':'开启后，同一网络的设备可登录网页或调用 API。'}}</p>
        </div>
        <button v-if="!remoteDesk" role="switch" aria-label="允许局域网访问" class="switch" :aria-checked="enabled"
          :disabled="pending||!network||network.managed||(!enabled&&!address)" @click="update(enabled?'disable':'enable')"><i/></button>
      </div>
      <div v-if="remoteDesk" class="details">
        <div class="meta"><Monitor/>{{locationHost}}</div>
        <button class="secondary" :disabled="pending" @click="logout"><LogOut/>退出登录</button>
      </div>
      <div v-else-if="trusted" class="details">
        <h3><Monitor/>网页免密访问</h3>
        <label for="trusted-url">当前工作台地址</label>
        <div class="field">
          <input id="trusted-url" readonly :value="url" @click="$event.target.select()">
          <button class="secondary" @click="copy('url')"><Check v-if="copied==='url'"/><Copy v-else/>复制地址</button>
        </div>
        <p class="warning">能连接此服务的私网设备均可管理渠道、查看全部历史、改名或删除文档。请限制可访问的设备，切勿暴露到公网。</p>
      </div>
      <div class="details" v-else-if="network&&!network.managed">
        <template v-if="!enabled">
          <label for="lan-address">监听网卡</label>
          <div class="field">
            <select id="lan-address" v-model="address" :disabled="pending||!options.length">
              <option v-if="!options.length" value="">没有可用的局域网地址</option>
              <option v-for="item in options" :key="item.address" :value="item.address">{{item.name}} · {{item.address}}</option>
            </select>
            <button class="secondary" title="刷新网卡" aria-label="刷新网卡" :disabled="pending" @click="update('load')"><RefreshCw/></button>
          </div>
          <p>{{url?'开启后通过 '+url+' 访问。':'请连接 Wi-Fi 或有线网络后刷新网卡。'}}</p>
          <p>{{apiMode==='environment'?'API 沿用已配置的 XIAOYU_API_KEY。':apiMode==='invalid'?'XIAOYU_API_KEY 不足 32 字节，请先更新部署配置。':'开启时会分别生成网页访问码和 API Key。'}}</p>
        </template>
        <template v-else>
          <h3><Monitor/>网页登录</h3>
          <label for="lan-url">工作台地址</label>
          <div class="field">
            <input id="lan-url" readonly :value="url" @click="$event.target.select()">
            <button class="secondary" @click="copy('url')"><Check v-if="copied==='url'"/><Copy v-else/>复制地址</button>
          </div>
          <div class="code-label"><label for="lan-code">局域网访问码</label>
            <button class="rotate" :disabled="pending" @click="update('rotate')"><RefreshCw/>重置访问码</button>
          </div>
          <div class="field" v-if="code">
            <div class="secret">
              <input id="lan-code" :type="revealed?'text':'password'" readonly :value="code" autocomplete="off" @click="$event.target.select()">
              <button :aria-label="revealed?'隐藏访问码':'显示访问码'" @click="revealed=!revealed"><EyeOff v-if="revealed"/><Eye v-else/></button>
            </div>
            <button class="secondary" @click="copy('code')"><Check v-if="copied==='code'"/><Copy v-else/>复制访问码</button>
          </div>
          <p>{{code?'请先复制并保存访问码。离开设置页后只能重置。':'访问码已设置。忘记时可重置，已登录的设备需要重新验证。'}}</p>
        </template>
        <p v-if="network.error" class="warning">{{network.error}}</p>
      </div>
      <div v-if="enabled||remoteDesk" class="details">
        <h3><Braces/>API 调用</h3>
        <label for="api-base">OpenAI 兼容地址（Base URL）</label>
        <div class="field">
          <input id="api-base" readonly :value="url+'v1'" @click="$event.target.select()">
          <button class="secondary" @click="copy('v1')"><Check v-if="copied==='v1'"/><Copy v-else/>复制 Base URL</button>
        </div>
        <p v-if="remoteDesk">请向工作台本机获取 API Key，网页访问码仅用于登录。</p>
        <p v-else-if="apiMode==='trusted'">当前未设置 API Key，可信局域网设备可直接调用 API。</p>
        <p v-else-if="apiMode==='environment'">使用服务器配置的 XIAOYU_API_KEY。密钥由部署环境管理。</p>
        <p v-else-if="apiMode==='invalid'" class="warning">API 未开放。请把 XIAOYU_API_KEY 更新为至少 32 字节的随机密钥。</p>
        <p v-else-if="apiMode==='file'">密钥由服务器管理，保存在数据目录的 data/lan-api.key。</p>
        <template v-else>
          <div class="code-label">
            <label for="lan-key">API Key</label>
            <button class="rotate" :disabled="pending" @click="update('rotateApi')"><RefreshCw/>{{apiMode==='missing'?'生成 API Key':'重置 API Key'}}</button>
          </div>
          <div class="field" v-if="apiKey">
            <div class="secret">
              <input id="lan-key" :type="showKey?'text':'password'" readonly :value="apiKey" autocomplete="off" @click="$event.target.select()">
              <button :aria-label="showKey?'隐藏 API Key':'显示 API Key'" @click="showKey=!showKey"><EyeOff v-if="showKey"/><Eye v-else/></button>
            </div>
            <button class="secondary" @click="copy('apiKey')"><Check v-if="copied==='apiKey'"/><Copy v-else/>复制 API Key</button>
          </div>
          <p>{{apiKey?'请复制并保存密钥。离开设置页后只能重置。':apiMode==='missing'?'请先生成 API Key，现有网页登录不受影响。':'密钥已设置。重置后，调用程序需要更换密钥。'}}</p>
        </template>
      </div>
      <div v-if="error" class="warning" role="alert">{{error}} <button v-if="!network&&!remoteDesk" @click="update('load')">重试</button></div>
    </section>
    <aside>
      <h3><ShieldCheck/>连接说明</h3>
      <div v-if="trusted"><KeyRound/><p><b>全部管理权限</b>回环和私有 IPv4 设备可直接管理工作台。此模式下网页访问码不生效。</p></div>
      <div v-else><KeyRound/><p><b>用访问码登录</b>同一网络的手机或电脑在浏览器打开地址，输入访问码。登录有效期为 12 小时。</p></div>
      <div v-if="apiMode==='trusted'"><Braces/><p><b>程序免密调用</b>如需对程序调用单独认证，在服务器设置 XIAOYU_API_KEY 并重启。网页仍可免密管理。</p></div>
      <div v-else><Braces/><p><b>程序调用</b>将 API Key 填入 OpenAI 客户端，或在请求头中使用 <code>Authorization: Bearer &lt;API Key&gt;</code>。</p></div>
      <ul v-if="enabled||remoteDesk" aria-label="局域网 API 地址">
        <li v-for="[name,path] in endpoints" :key="path">
          <button :title="'复制 '+url+path" :aria-label="'复制'+name+'地址'" @click="copy(path)">
            <span>{{name}}</span><code>/{{path}}</code>
            <Check v-if="copied===path"/><Copy v-else/>
          </button>
        </li>
      </ul>
      <div v-if="!trusted"><BookOpen/><p><b>共享文档历史和模型</b>登录设备可以查看历史、保存版本、改写和校对。仅本机可以管理渠道、删除文档和更改访问设置。</p></div>
      <div><KeySquare/><p><b>仅在可信网络使用</b>HTTP 连接未加密。{{trusted?'代理或网关可能使外部请求看起来来自内网，请勿通过它们转发公网流量。':'网页和 API 共用模型额度，请妥善保管两种凭证。'}}</p></div>
    </aside>
    </template>
  </div>
</template>
<style scoped>
section,aside{min-width:0}
aside{background:#f6f9fa;border-radius:14px;padding:clamp(18px,1.6vw,32px)}
.section-head,.field,.meta,.code-label,h3,aside div{display:flex;align-items:center;gap:12px}
.icon-tile{display:grid;place-items:center;flex:none;width:44px;height:44px;border-radius:13px;background:var(--faint);color:var(--accent)}
.icon-tile svg{width:22px;height:22px}
h2,h3{margin:0;font-size:16px;font-weight:650}h3{font-size:15px}
aside div{align-items:flex-start;margin-top:20px}aside svg{margin-top:3px;color:var(--accent)}
p{font-size:13px;color:#637782;line-height:1.75;overflow-wrap:anywhere;margin:3px 0 0}
aside p{margin:0}b{display:block;color:#324852;font-weight:600;margin-bottom:2px}
.details{border-top:1px solid #e9eff0;margin-top:20px;padding:18px 0 0}
.details h3{margin-bottom:12px}.details h3 svg,.details h3{color:#086f60}
ul{list-style:none;padding:4px;margin:10px 0 0;background:white;border:1px solid var(--line);border-radius:10px}
li+li{border-top:1px solid #eef2f3}
li button{width:100%;font-size:12px;min-height:38px;justify-content:flex-start;gap:8px;padding:6px 8px;white-space:normal;text-align:left}
li span{white-space:nowrap}code{overflow-wrap:anywhere;line-height:1.6;font-size:12px}li code{color:#067462}li button svg{margin:0 0 0 auto;width:14px}
.meta{overflow-wrap:anywhere;margin-bottom:14px}
label{font-size:14px;font-weight:600}
.field{margin:9px 0;gap:8px}
input,select{font-size:14px;min-width:0;flex:1;border:1px solid #d7e3e5;border-radius:9px;height:42px;width:100%;padding:0 12px;color:#2d4854;background:#fafcfc}
.field button{height:42px;padding-inline:13px;font-size:13px;color:var(--accent)}
.secret{position:relative;flex:1;min-width:0}.secret input{padding-right:40px}
.secret button{position:absolute;right:0;top:0}
.code-label{justify-content:space-between;margin-top:18px}
.rotate{min-height:28px;font-size:12px;gap:5px;padding:2px 0}.rotate svg{height:14px;width:14px}
.warning{color:#a14627;font-size:13px;margin-top:16px}
@container(max-width:780px){aside{padding:15px}.section-head{gap:8px}}
@container(max-width:440px){.icon-tile{display:none}input,select{font-size:13px;padding-inline:7px}.field button{padding-inline:7px;font-size:12px;gap:4px}.field{flex-wrap:wrap}.field input,.secret{flex-basis:100%}.field>.secondary{height:34px}}
</style>
