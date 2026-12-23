import {createServer} from 'node:http';
import {networkInterfaces} from 'node:os';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import ipaddr from 'ipaddr.js';
import {checkApiAccess,isLoopbackAddress,keyDigest as digest} from './api-access.js';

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
function sameOrigin(req){
  if(req.headers['sec-fetch-site']==='cross-site')return false;
  return !req.headers.origin||req.headers.origin===req.protocol+'://'+req.headers.host;
}
function closeServer(server){
  if(!server)return;
  server.close();
  server.closeAllConnections();
}

// 本机管理入口一直保留。只在用户打开开关时，才在选中的网卡上监听同一端口。
export function installLan(app,{loadConfig,saveConfig,envCode='',envKey='',trustLan=false,managedLanKey,interfaces=availableAddresses}){
  const sessions=new Map();
  const managed=trustLan||!!envCode;
  if(!trustLan && envCode && Buffer.byteLength(envCode)<16)throw Error('XIAOYU_LAN_CODE 至少需要 16 字节，请使用随机访问码。');
  let address='',hash=null,apiHash=null,listener=null,port,host,error='',updating=false;
  // 仅使用 Fastify 从真实连接取得的 req.ip。域名和转发头均不能授予权限。
  const internal=req=>isLoopbackAddress(req.ip)||privateV4(req.ip);
  const localOwner=req=>trustLan?internal(req):loopbackOwner(req);
  const requiresKey=req=>!!envKey||!localOwner(req);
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
    if(remote&&!privateClient&&(trustLan||envKey))return {status:403,message:'Access is limited to loopback and private IPv4 clients.'};
    return checkApiAccess({remote,secret:envKey,trustedLan:trustLan&&privateClient,
      lanKeyHash:allowed(req)?apiHash:null,authorization:req.headers.authorization});
  }
  function settings(){
    const apiMode=envKey?(Buffer.byteLength(envKey)>=32?'environment':'invalid'):
      trustLan?'trusted':managed?'file':apiHash?'generated':'missing';
    return {enabled:trustLan||!!hash,managed,address,port,interfaces:interfaces(),error,apiMode,
      ...(trustLan?{trustLan:true}:{})};
  }
  async function bind(ip){
    if(host==='0.0.0.0'||host==='::'||host===ip)return null;
    const extra=createServer(app.routing);
    await new Promise((resolve,reject)=>{
      extra.once('error',reject);
      extra.listen({port,host:ip},resolve);
    });
    return extra;
  }
  async function start(){
    ({port,address:host}=app.server.address());
    if(managed){
      if(isLoopbackAddress(host))throw Error('使用 '+(trustLan?'XIAOYU_TRUST_LAN':'XIAOYU_LAN_CODE')+' 时请同时配置 HOST 为局域网地址或 0.0.0.0。');
      // 可信模式优先于访问码，不读取或修改原有登录配置，也不创建文件密钥。
      if(trustLan)return;
      hash=digest(envCode);
      if(!envKey)apiHash=digest(managedLanKey());
      return;
    }
    const saved=loadConfig().lan;
    if(!saved?.address||!/^[a-f0-9]{64}$/.test(saved.hash))return;
    try{
      if(!interfaces().some(row=>row.address===saved.address))throw Error('网卡地址已变更');
      listener=await bind(saved.address);
      address=saved.address;
      hash=Buffer.from(saved.hash,'hex');
      if(!envKey&&/^[a-f0-9]{64}$/.test(saved.apiHash))apiHash=Buffer.from(saved.apiHash,'hex');
    }catch{
      error='上次使用的地址已不可用，请重新选择网卡并开启局域网访问。';
    }
  }
  app.addHook('onClose',async()=>{closeServer(listener);sessions.clear();});
  app.addHook('onRequest',async(req,reply)=>{
    const route=req.routeOptions.url||'';
    if(trustLan){
      if(!internal(req))return reply.code(403).send({error:'仅允许回环和私有 IPv4 地址访问。'});
      // 免密时不能让其他站点通过原有的开放 CORS 在浏览器中代发 API 请求。
      if(!envKey&&/^\/(?:v1|api\/v1)\//.test(req.url)&&!sameOrigin(req)){
        return reply.code(403).send({error:'可信局域网免密调用仅允许同源网页或直接调用。'});
      }
    }
    if(!route.startsWith('/api/')||route.startsWith('/api/v1/'))return;
    reply.header('cache-control','no-store');
    if(req.method!=='GET'&&!sameOrigin(req))return reply.code(403).send({error:'请从工作台页面提交。'});
    if(localOwner(req))return;
    if(route==='/api/access')return;
    if(!allowed(req))return reply.code(403).send({code:'DESK_LOCKED',error:'当前地址未启用局域网访问。'});
    if(route==='/api/access/login'||route==='/api/access/logout')return;
    if(!authorized(req))return reply.code(401).send({code:'DESK_LOCKED',error:'请先输入工作台访问码。'});
    const usable=route==='/api/presets'||route==='/api/genres'||
      (req.method==='GET'&&(route==='/api/channels'||route==='/api/channels/status'))||
      route==='/api/proofread'||route==='/api/proofread/rephrase'||
      ((route==='/api/docs'||route.startsWith('/api/docs/'))&&!['DELETE','PATCH'].includes(req.method));
    if(!usable)return reply.code(403).send({error:'此操作仅允许在工作台本机完成。'});
  });
  app.get('/api/access',async req=>{
    const local=localOwner(req);
    return {local,enabled:local?trustLan||!!hash:allowed(req),authenticated:local||(allowed(req)&&authorized(req))};
  });
  app.post('/api/access/login',{bodyLimit:1024},async(req,reply)=>{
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
    sessions.delete(sessionId(req));
    reply.header('set-cookie',sessionCookie(''));
    return {ok:true};
  });
  app.get('/api/access/settings',async()=>settings());
  app.put('/api/access/settings',async(req,reply)=>{
    if(managed)return reply.code(409).send({error:'此实例由环境变量控制，请在部署配置中修改。'});
    if(updating)return reply.code(409).send({error:'正在更新局域网设置，请稍后再试。'});
    const {enabled,address:ip,rotate,rotateApi}=req.body||{};
    if(typeof enabled!=='boolean'||(enabled&&!interfaces().some(row=>row.address===ip))){
      return reply.code(400).send({error:'请选择当前可用的局域网地址。'});
    }
    const same=enabled&&hash&&ip===address;
    if(rotateApi&&(!same||envKey||rotate))return reply.code(400).send({error:'当前无法重置局域网 API Key。'});
    if(same&&!rotate&&!rotateApi)return settings();
    updating=true;
    let next;
    try{
      if(enabled)next=ip===address?listener:await bind(ip);
      const code=enabled&&(!same||rotate)?token():null;
      const newHash=code?digest(code):enabled?hash:null;
      const apiKey=enabled&&!envKey&&(!same||rotateApi||!apiHash)?randomBytes(32).toString('base64url'):null;
      const nextApiHash=apiKey?digest(apiKey):enabled?apiHash:null;
      const config=loadConfig();
      if(enabled)config.lan={address:ip,hash:newHash.toString('hex'),apiHash:nextApiHash?.toString('hex')};
      else delete config.lan;
      saveConfig(config);
      if(next!==listener)closeServer(listener);
      listener=next;
      hash=newHash;
      apiHash=nextApiHash;
      address=enabled?ip:'';
      error='';
      if(!same||rotate)sessions.clear();
      return {...settings(),code,apiKey};
    }catch(e){
      if(next!==listener)closeServer(next);
      return reply.code(500).send({error:e.code==='EADDRINUSE'?'该地址的端口已被占用，请选择其他网卡。':'无法保存局域网设置，请检查网卡和目录权限。'});
    }finally{updating=false;}
  });
  return {start,localOwner,apiAccess,trustLan,requiresKey};
}
