import {createServer} from 'node:http';
import {networkInterfaces} from 'node:os';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import ipaddr from 'ipaddr.js';
import {checkApiAccess,isLoopbackAddress,keyDigest as digest} from './api-access.js';
import {createAccount} from './account.js';

const lifetime=12*60*60;
const token=()=>randomBytes(24).toString('base64url');
const sessionId=req=>req.headers.cookie?.match(/(?:^|;\s*)xy_desk=([\w-]{32})(?:;|$)/)?.[1];
const sessionCookie=id=>'xy_desk='+id+'; Path=/api; HttpOnly; SameSite=Strict; Max-Age='+(id?lifetime:0);
function privateV4(address){
  try{return ipaddr.process(address).range()==='private';}catch{return false;}
}
export function availableAddresses(interfaces=networkInterfaces()){
  const choices=[];
  for(const [name,rows] of Object.entries(interfaces)){
    for(const {address,family,internal} of rows||[]){
      if(!internal&&family==='IPv4'&&privateV4(address))choices.push({name,address});
    }
  }
  const virtual=row=>Number(/virtual|vmware|vbox|vethernet|docker|^br-|wsl|vpn|tailscale|tun\d/i.test(row.name));
  return choices.sort((a,b)=>virtual(a)-virtual(b));
}
function loopbackOwner(req){
  if(!isLoopbackAddress(req.ip))return false;
  return /^(?:127(?:\.\d{1,3}){3}|localhost|\[::1\])(?::\d+)?$/i.test(req.headers.host||'');
}
function sameOrigin(req,account){
  if(req.headers['sec-fetch-site']==='cross-site')return false;
  const {origin,host}=req.headers;
  if(!origin||origin===req.protocol+'://'+host)return true;
  // HTTPS 可由穿透入口终止。只接受保留了原始 Host 的同站请求或明确配置的站点。
  return !!account?.active()&&(origin==='https://'+host||origin===account.publicUrl);
}
function closeServer(server){
  if(!server)return;
  server.close();
}

// 本机管理入口一直保留。只在用户打开开关时，才在选中的网卡上监听同一端口。
export function installLan(app,{loadConfig,saveConfig,envCode='',envKey='',trustLan=false,setupCode,publicUrl,managedLanKey,interfaces=availableAddresses}){
  const sessions=new Map();
  const account=createAccount({loadConfig,saveConfig,envKey,setupCode,publicUrl,clearLanSessions:()=>sessions.clear()});
  const managed=trustLan||!!envCode;
  if(!trustLan && envCode && Buffer.byteLength(envCode)<16)throw Error('XIAOYU_LAN_CODE 至少需要 16 字节，请使用随机访问码。');
  let address='',hash=null,apiHash=null,listener=null,port,host,error='',updating=false;
  // 登录时单独保存访问范围，不改写普通模式的访问码、密钥或部署配置。
  let loginLan={enabled:false,address:''};
  const selectable=()=>isLoopbackAddress(host);
  const loginSource=req=>isLoopbackAddress(req.ip)||(loginLan.enabled&&privateV4(req.ip));
  // 仅使用 Fastify 从真实连接取得的 req.ip。域名和转发头均不能授予权限。
  const internal=req=>isLoopbackAddress(req.ip)||privateV4(req.ip);
  const localOwner=req=>account.active()?loginSource(req)&&account.authorized(req):trustLan?internal(req):loopbackOwner(req);
  const requiresKey=req=>account.active()||!!envKey||!localOwner(req);
  const anonymousTaskClient=req=>!account.active()&&!envKey&&(trustLan||isLoopbackAddress(req.ip));
  // 仅在 apiAccess 已成功后调用。任务按实际认证方式隔离，忽略免密请求自行附带的头。
  function taskOwner(req){
    if(anonymousTaskClient(req))return trustLan?'trusted':'local';
    const key=req.headers.authorization.replace(/^Bearer\s+/i,'').trim();
    return digest('rewrite-tasks\0'+key).toString('hex');
  }
  function webTaskOwner(req){
    if(localOwner(req))return account.active()?'web:admin':trustLan?'web:trusted':'web:local';
    if(!account.active()&&allowed(req)&&authorized(req))return 'web:guest:'+digest(sessionId(req)).toString('hex');
    return null;
  }
  function taskReader(req,web=false){
    if(web&&!localOwner(req))return null;
    if(anonymousTaskClient(req))return taskOwner(req);
    const hash=web?(envKey?digest(envKey).toString('hex'):loadConfig().auth?.apiHash):
      digest(req.headers.authorization.replace(/^Bearer\s+/i,'').trim()).toString('hex');
    return hash?digest('web-task-reader\0'+hash).toString('hex'):null;
  }
  const allowed=req=>!!hash&&privateV4(req.ip)&&(managed||req.raw.socket.localAddress?.replace(/^::ffff:/,'')===address);
  const authorized=req=>{
    const id=sessionId(req);
    if(!id)return false;
    if(sessions.get(id)>Date.now())return true;
    sessions.delete(id);
    return false;
  };
  function apiAccess(req){
    const remote=!isLoopbackAddress(req.ip);
    const privateClient=remote&&privateV4(req.ip);
    // 普通模式未配置密钥时，沿用 checkApiAccess 的 503。显式密钥也不能开放公网访问。
    if(remote&&!privateClient&&(account.active()||trustLan||envKey))return {status:403,message:'Access is limited to loopback and private IPv4 clients.'};
    if(account.active()){
      if(!loginSource(req))return {status:403,message:'LAN access is disabled.'};
      return account.apiAccess(req);
    }
    return checkApiAccess({remote,secret:envKey,trustedLan:trustLan&&privateClient,
      lanKeyHash:allowed(req)?apiHash:null,authorization:req.headers.authorization});
  }
  function settings(req){
    if(account.active())return {...loginLan,managed:false,loginRequired:true,port,interfaces:interfaces(),
      selectable:selectable(),host,remote:!isLoopbackAddress(req.ip),error,apiMode:account.settings().apiMode};
    const apiMode=envKey?(Buffer.byteLength(envKey)>=32?'environment':'invalid'):
      trustLan?'trusted':managed?'file':apiHash?'generated':'missing';
    return {enabled:trustLan||!!hash,managed,address,port,interfaces:interfaces(),error,apiMode,
      ...(trustLan?{trustLan:true}:{})};
  }
  async function bind(ip){
    if(!ip||host==='0.0.0.0'||host==='::'||host===ip)return null;
    if(listener?.address()?.address===ip)return listener;
    const extra=createServer(app.routing);
    await new Promise((resolve,reject)=>{
      extra.once('error',reject);
      extra.listen({port,host:ip},resolve);
    });
    return extra;
  }
  function useListener(next){
    // 从局域网关掉当前入口时，先允许本次 HTTP 响应完整发出。
    if(listener!==next)closeServer(listener);
    listener=next;
  }
  async function restoreNetwork(){
    error='';
    const login=account.active();
    const saved=loadConfig().loginLan;
    const enabled=saved?saved.enabled===true:!selectable()||!!address;
    const ip=login?(enabled&&selectable()?(saved?.address||address):''):address;
    loginLan={enabled:false,address:''};
    try{
      if((ip||login&&enabled&&selectable())&&!interfaces().some(row=>row.address===ip))throw Error('网卡地址已变更');
      useListener(await bind(ip));
      if(login)loginLan={enabled,address:ip};
    }catch{
      useListener(null);
      if(!login){hash=null;apiHash=null;address='';}
      error='上次使用的地址已不可用，请重新选择网卡并开启局域网访问。';
    }
  }
  async function start(){
    ({port,address:host}=app.server.address());
    if(managed){
      if(isLoopbackAddress(host))throw Error('使用 '+(trustLan?'XIAOYU_TRUST_LAN':'XIAOYU_LAN_CODE')+' 时请同时配置 HOST 为局域网地址或 0.0.0.0。');
      // 可信模式优先于访问码，不读取或修改原有登录配置，也不创建文件密钥。
      if(!trustLan){
        hash=digest(envCode);
        if(!envKey)apiHash=digest(managedLanKey());
      }
    }else{
      const saved=loadConfig().lan;
      if(saved?.address&&/^[a-f0-9]{64}$/.test(saved.hash)){
        address=saved.address;
        hash=Buffer.from(saved.hash,'hex');
        if(!envKey&&/^[a-f0-9]{64}$/.test(saved.apiHash))apiHash=Buffer.from(saved.apiHash,'hex');
      }
    }
    await restoreNetwork();
  }
  async function updateAccount(req,reply){
    if(updating)return reply.code(409).send({error:'正在更新访问设置，请稍后再试。'});
    updating=true;
    const wasActive=account.active();
    try{
      const result=await account.update(req,reply);
      if(wasActive!==account.active())await restoreNetwork();
      return result;
    }finally{updating=false;}
  }
  app.addHook('onClose',async()=>{closeServer(listener);sessions.clear();});
  app.addHook('onRequest',async(req,reply)=>{
    const route=req.routeOptions.url||'';
    if(route.startsWith('/api/v1/rewrite/tasks')&&anonymousTaskClient(req)&&!sameOrigin(req)){
      return reply.code(403).send({error:'任务接口仅允许同源网页或直接调用。'});
    }
    if(account.active()){
      reply.header('cache-control','no-store');
      if(!internal(req))return reply.code(403).send({error:'仅允许回环和私有 IPv4 地址访问。'});
      if(!loginSource(req))return reply.code(403).send({code:'DESK_LOCKED',error:'局域网访问已关闭，请从服务本机重新开启。'});
      if(route==='/openapi.json'&&!account.authorized(req)){
        const failure=apiAccess(req);
        if(failure)return reply.code(failure.status).send({error:failure.message});
      }
    }else if(trustLan){
      if(!internal(req))return reply.code(403).send({error:'仅允许回环和私有 IPv4 地址访问。'});
      // 免密时不能让其他站点通过原有的开放 CORS 在浏览器中代发 API 请求。
      if(!envKey&&/^\/(?:v1|api\/v1)\//.test(req.url)&&!sameOrigin(req)){
        return reply.code(403).send({error:'可信局域网免密调用仅允许同源网页或直接调用。'});
      }
    }
    if(!route.startsWith('/api/')||route.startsWith('/api/v1/'))return;
    reply.header('cache-control','no-store');
    if((req.method!=='GET'||route.startsWith('/api/admin/'))&&!sameOrigin(req,account))return reply.code(403).send({error:'请从工作台页面提交。'});
    if(account.active()){
      if(route==='/api/access'||route==='/api/access/login'||route==='/api/access/logout'||
        (route==='/api/access/setup'&&account.pending())||account.authorized(req))return;
      return reply.code(401).send({code:'DESK_LOCKED',error:'请先登录工作台。',loginRequired:true,setupRequired:account.pending()});
    }
    if(localOwner(req))return;
    if(route==='/api/access')return;
    if(!allowed(req))return reply.code(403).send({code:'DESK_LOCKED',error:'当前地址未启用局域网访问。'});
    if(route==='/api/access/login'||route==='/api/access/logout')return;
    if(!authorized(req))return reply.code(401).send({code:'DESK_LOCKED',error:'请先输入工作台访问码。'});
    const usable=route==='/api/presets'||route==='/api/genres'||
      route==='/api/batch/tasks'||route.startsWith('/api/batch/tasks/')||
      (req.method==='GET'&&(route==='/api/channels'||route==='/api/channels/status'))||
      route==='/api/proofread'||route==='/api/proofread/rephrase'||
      ((route==='/api/docs'||route.startsWith('/api/docs/'))&&!['DELETE','PATCH'].includes(req.method));
    if(!usable)return reply.code(403).send({error:'此操作仅允许在工作台本机完成。'});
  });
  app.get('/api/access',async req=>{
    const local=localOwner(req);
    if(account.active())return {local,enabled:loginLan.enabled,authenticated:local,loginRequired:true,setupRequired:account.pending()};
    return {local,enabled:local?trustLan||!!hash:allowed(req),authenticated:local||(allowed(req)&&authorized(req))};
  });
  app.get('/api/access/auth',async()=>account.settings());
  app.put('/api/access/auth',{bodyLimit:4096},updateAccount);
  app.post('/api/access/setup',{bodyLimit:4096},updateAccount);
  app.post('/api/access/login',{bodyLimit:4096},async(req,reply)=>{
    if(account.active())return account.login(req,reply);
    const code=req.body?.code;
    if(!allowed(req)||typeof code!=='string'||!timingSafeEqual(digest(code.trim()),hash))
      return reply.code(401).send({error:'访问码不正确，请向工作台本机确认。'});
    for(const [id,expires] of sessions)if(expires<=Date.now())sessions.delete(id);
    sessions.delete(sessionId(req));
    if(sessions.size>=256)sessions.delete(sessions.keys().next().value);
    const id=token();
    sessions.set(id,Date.now()+lifetime*1000);
    reply.header('set-cookie',sessionCookie(id));
    return {ok:true};
  });
  app.post('/api/access/logout',async(req,reply)=>{
    if(account.active())return account.logout(req,reply);
    sessions.delete(sessionId(req));
    reply.header('set-cookie',sessionCookie(''));
    return {ok:true};
  });
  app.get('/api/access/settings',async req=>settings(req));
  app.put('/api/access/settings',async(req,reply)=>{
    const login=account.active();
    if(!login&&managed)return reply.code(409).send({error:'此实例由环境变量控制，请在部署配置中修改。'});
    if(updating)return reply.code(409).send({error:'正在更新局域网设置，请稍后再试。'});
    const {enabled,address:requested,rotate,rotateApi}=req.body||{};
    const ip=login&&!selectable()?'':requested;
    if(login&&(rotate||rotateApi))return reply.code(400).send({error:'请在「登录与安全」中管理账号和 API Key。'});
    if(typeof enabled!=='boolean'||(enabled&&(!login||selectable())&&!interfaces().some(row=>row.address===ip))){
      return reply.code(400).send({error:'请选择当前可用的局域网地址。'});
    }
    const same=enabled&&hash&&ip===address;
    if(rotateApi&&(!same||envKey||rotate))return reply.code(400).send({error:'当前无法重置局域网 API Key。'});
    if(!login&&same&&!rotate&&!rotateApi)return settings(req);
    updating=true;
    let next;
    try{
      if(enabled)next=await bind(ip);
      if(login){
        const scope={enabled,address:enabled?ip:''};
        saveConfig({...loadConfig(),loginLan:scope});
        useListener(next);
        loginLan=scope;
        error='';
        return settings(req);
      }
      const code=enabled&&(!same||rotate)?token():null;
      const newHash=code?digest(code):enabled?hash:null;
      const apiKey=enabled&&!envKey&&(!same||rotateApi||!apiHash)?randomBytes(32).toString('base64url'):null;
      const nextApiHash=apiKey?digest(apiKey):enabled?apiHash:null;
      const config=loadConfig();
      if(enabled)config.lan={address:ip,hash:newHash.toString('hex'),apiHash:nextApiHash?.toString('hex')};
      else delete config.lan;
      saveConfig(config);
      useListener(next);
      hash=newHash;
      apiHash=nextApiHash;
      address=enabled?ip:'';
      error='';
      if(!same||rotate)sessions.clear();
      return {...settings(req),code,apiKey};
    }catch(e){
      if(next!==listener)closeServer(next);
      return reply.code(500).send({error:e.code==='EADDRINUSE'?'该地址的端口已被占用，请选择其他网卡。':'无法保存局域网设置，请检查网卡和目录权限。'});
    }finally{updating=false;}
  });
  return {start,localOwner,apiAccess,taskOwner,webTaskOwner,taskReader,anonymousTaskClient,trustLan,requiresKey,loginRequired:account.active};
}
