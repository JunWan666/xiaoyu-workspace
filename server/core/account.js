import {randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {checkApiAccess,keyDigest} from './api-access.js';

const derive=promisify(scrypt);
const passwordHash=(password,salt)=>derive(password,Buffer.from(salt,'hex'),32,{
  N:32768,r:8,p:3,maxmem:64*1024*1024,
});
const validPassword=value=>typeof value==='string'&&value.length>=10&&value.length<=128&&!!value.trim();
const randomKey=()=>randomBytes(32).toString('base64url');
const lifetime=12*60*60;
const sessionId=req=>req.headers.cookie?.match(/(?:^|;\s*)xy_admin=([\w-]{43})(?:;|$)/)?.[1];
const fail=(reply,status,error)=>reply.code(status).send({error});
const hashPattern=/^[a-f0-9]{64}$/;

// 账号与局域网访问码使用独立的会话和 API 密钥。切换模式时旧凭证不能继承管理员权限。
export function createAccount({loadConfig,saveConfig,envKey,setupCode='',publicUrl='',clearLanSessions}){
  let account=loadConfig().auth;
  if(account!==undefined&&(!account||typeof account.enabled!=='boolean'||typeof account.username!=='string'||
    !account.username||!/^[a-f0-9]{32}$/.test(account.salt)||!hashPattern.test(account.passwordHash)||
    (account.apiHash!==undefined&&!hashPattern.test(account.apiHash)))){
    throw Error('管理员配置异常，请检查 config.json 中的 auth 字段。');
  }
  if(!account&&setupCode&&Buffer.byteLength(setupCode)<16)throw Error('XIAOYU_SETUP_CODE 至少需要 16 字节。');
  if(publicUrl){
    const url=new URL(publicUrl);
    if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash)
      throw Error('XIAOYU_PUBLIC_URL 只能填写完整的 HTTPS 站点地址。');
    publicUrl=url.origin;
  }
  const pending=()=>!account&&!!setupCode;
  const active=()=>pending()||!!account?.enabled;
  const sessions=new Map(),attempts=new Map();
  let checking=0,changing=false;
  function authorized(req){
    const id=sessionId(req);
    if(!id||!account?.enabled)return false;
    if(sessions.get(id)>Date.now())return true;
    sessions.delete(id);
    return false;
  }
  function session(req,reply,login){
    sessions.delete(sessionId(req));
    const id=login?randomKey():'';
    if(login){
      for(const [key,expiry] of sessions)if(expiry<=Date.now())sessions.delete(key);
      if(sessions.size>=128)sessions.delete(sessions.keys().next().value);
      sessions.set(id,Date.now()+lifetime*1000);
    }
    const secure=req.protocol==='https'||req.headers.origin?.startsWith('https://');
    reply.header('set-cookie','xy_admin='+id+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+(login?lifetime:0)+(secure?'; Secure':''));
  }
  function settings(){
    return {enabled:active(),initialized:!!account,username:account?.username||'',
      apiMode:envKey?(Buffer.byteLength(envKey)>=32?'environment':'invalid'):account?.apiHash?'account':'missing'};
  }
  function apiAccess(req){
    if(pending())return {status:401,message:'Initialize the workspace administrator first.'};
    return checkApiAccess({requireKey:true,secret:envKey,authorization:req.headers.authorization,
      lanKeyHash:account?.apiHash?Buffer.from(account.apiHash,'hex'):null});
  }
  // 限制单个连接来源的失败次数和同时执行的密码计算数量。转发头不参与身份识别。
  function allowAttempt(req,reply){
    const now=Date.now();
    for(const [ip,state] of attempts)if(state.until<=now)attempts.delete(ip);
    const attempt=attempts.get(req.ip)||{until:now+60000,count:0};
    if(attempt.count>=6||checking>=2||(!attempts.has(req.ip)&&attempts.size>=1024)){
      reply.header('retry-after','60');
      fail(reply,429,'尝试次数过多，请稍后再试。');
      return false;
    }
    attempt.count++;
    attempts.set(req.ip,attempt);
    return true;
  }
  async function verify(req,reply,password,username){
    if(!allowAttempt(req,reply))return false;
    checking++;
    const current=account;
    try{
      const actual=await passwordHash(typeof password==='string'?password:'',current.salt);
      if(current!==account||!timingSafeEqual(actual,Buffer.from(current.passwordHash,'hex'))||username!==current.username){
        fail(reply,401,'用户名或密码不正确。');
        return false;
      }
      attempts.delete(req.ip);
      return true;
    }finally{checking--;}
  }
  async function login(req,reply){
    if(!account?.enabled)return fail(reply,409,'请先初始化管理员。');
    const {username,password}=req.body||{};
    if(!await verify(req,reply,password,typeof username==='string'?username.trim():''))return;
    session(req,reply,true);
    return {ok:true};
  }
  function logout(req,reply){
    session(req,reply,false);
    return {ok:true};
  }
  async function update(req,reply){
    const body=req.body||{};
    const setup=req.routeOptions.url==='/api/access/setup';
    const action=setup?'enable':body.action;
    if(setup!==pending()||changing)return fail(reply,409,'登录设置已变化，请刷新后重试。');
    if(setup){
      if(!allowAttempt(req,reply))return;
      if(typeof body.setupCode!=='string'||!timingSafeEqual(keyDigest(body.setupCode.trim()),keyDigest(setupCode)))
        return fail(reply,401,'初始化码不正确。');
      attempts.delete(req.ip);
    }
    const actions=account?.enabled?['disable','edit','rotate']:['enable'];
    if(!actions.includes(action))return fail(reply,409,'当前状态不支持此操作，请刷新后重试。');
    if(account?.enabled&&!authorized(req))return fail(reply,401,'请重新登录。');
    if(action==='rotate'&&envKey)return fail(reply,409,'请在部署环境中更换 API Key。');
    changing=true;
    try{
      if(account&&!await verify(req,reply,body.currentPassword,account.username))return;
      const next={...account,enabled:action!=='disable'};
      if(!account||action==='edit'){
        const username=typeof body.username==='string'?body.username.trim():'';
        if(!username||username.length>48||/\s|[\x00-\x1f\x7f]/u.test(username))
          return fail(reply,400,'用户名为 1 至 48 个字符，不能包含空白或控制字符。');
        next.username=username;
        if(!account||body.password){
          if(!validPassword(body.password))return fail(reply,400,'密码需为 10 至 128 个字符，不能全是空白。');
          next.salt=randomBytes(16).toString('hex');
          next.passwordHash=(await passwordHash(body.password,next.salt)).toString('hex');
        }
      }
      let apiKey;
      if(action==='disable')delete next.apiHash;
      if((action==='enable'||action==='rotate')&&!envKey){
        apiKey=randomKey();
        next.apiHash=keyDigest(apiKey).toString('hex');
      }
      if(account?.enabled&&!authorized(req))return fail(reply,401,'登录已失效，请重新登录。');
      saveConfig({...loadConfig(),auth:next});
      account=next;
      if(action!=='rotate'){
        sessions.clear();
        clearLanSessions();
        session(req,reply,next.enabled);
      }
      return {...settings(),apiKey};
    }finally{changing=false;}
  }
  return {active,pending,authorized,login,logout,update,settings,apiAccess,publicUrl};
}
