import { createHash, timingSafeEqual } from 'node:crypto';

export const keyDigest=value=>createHash('sha256').update(value).digest();

export function isLoopbackAddress(address='') {
  const value=String(address).toLowerCase().replace(/^::ffff:/,'');
  return value==='::1' || value==='localhost' || value==='127.0.0.1' || value.startsWith('127.');
}

function equalSecret(expected,received) {
  const a=Buffer.from(expected),b=Buffer.from(received);
  return a.length===b.length && timingSafeEqual(a,b);
}

export function checkApiAccess({remote=false,secret='',lanKeyHash,authorization=''}) {
  const key=String(secret||'').trim();
  const token=String(authorization||'').match(/^Bearer\s+(.+)$/i)?.[1]?.trim()||'';
  if(remote&&!key&&lanKeyHash){
    return token&&timingSafeEqual(lanKeyHash,keyDigest(token))?null:
      {status:401,message:'Missing or invalid LAN API key. Use Authorization: Bearer <key>.'};
  }
  if(!key)return remote
    ? {status:503,message:'Remote API is disabled. Set XIAOYU_API_KEY before exposing the network listener.'}
    : null;
  if(remote&&Buffer.byteLength(key)<32)return {status:503,message:'XIAOYU_API_KEY must contain at least 32 UTF-8 bytes for remote access.'};
  if(!token||!equalSecret(key,token))return {status:401,message:'Missing or invalid API key. Use Authorization: Bearer <key>.'};
  return null;
}
