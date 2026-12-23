import { createHash, timingSafeEqual } from 'node:crypto';
import ipaddr from 'ipaddr.js';

export const keyDigest=value=>createHash('sha256').update(value).digest();

export function isLoopbackAddress(address='') {
  if(String(address).toLowerCase()==='localhost')return true;
  try{return ipaddr.process(address).range()==='loopback';}catch{return false;}
}

function equalSecret(expected,received) {
  const a=Buffer.from(expected),b=Buffer.from(received);
  return a.length===b.length && timingSafeEqual(a,b);
}

export function checkApiAccess({remote=false,secret='',lanKeyHash,trustedLan=false,requireKey=false,authorization=''}) {
  const key=String(secret||'').trim();
  // trustedLan 已由服务端按连接地址判定，不能覆盖显式密钥。
  if(!key&&trustedLan&&!requireKey)return null;
  const token=String(authorization||'').match(/^Bearer\s+(.+)$/i)?.[1]?.trim()||'';
  if((remote||requireKey)&&!key&&lanKeyHash){
    return token&&timingSafeEqual(lanKeyHash,keyDigest(token))?null:
      {status:401,message:'Missing or invalid API key. Use Authorization: Bearer <key>.'};
  }
  if(requireKey&&!key)return {status:503,message:'Generate an API key in the login and security settings.'};
  if(!key)return remote
    ? {status:503,message:'Remote API is disabled. Set XIAOYU_API_KEY before exposing the network listener.'}
    : null;
  if((remote||requireKey)&&Buffer.byteLength(key)<32)return {status:503,message:'XIAOYU_API_KEY must contain at least 32 UTF-8 bytes for remote access.'};
  if(!token||!equalSecret(key,token))return {status:401,message:'Missing or invalid API key. Use Authorization: Bearer <key>.'};
  return null;
}
