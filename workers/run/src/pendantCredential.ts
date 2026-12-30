import { AUTH_ORIGINS, type AuthEnv } from './authConfig.ts';
import { fromBase64url, readKey } from './authCrypto.ts';
import { cachedKey, type Background } from './pendantKeys.ts';

type Result = {status:401} | {status:200; sub:string; clientId:string; sid:string};
const denied = {status:401} as const;

function fields(segment:string, names:string):Record<string,unknown> | null {
  const bytes = fromBase64url(segment);
  if (!bytes) return null;
  const text = new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  const value = JSON.parse(text) as Record<string,unknown>;
  if (!value || Object.keys(value).sort().join() !== names) return null;
  // Both records contain only scalar fields. Reject duplicate names before using a parsed value.
  const members = text.match(/"(?:[^"\\]|\\.)*"\s*:/g);
  return members?.length === Object.keys(value).length ? value : null;
}

function claims(segment:string,environment:string | undefined,now:number):Result {
  if (environment !== 'production' && environment !== 'staging') return denied;
  const origins = AUTH_ORIGINS[environment];
  const body = fields(segment,'aud,client_id,exp,iat,iss,jti,scope,sid,sub');
  if (!body || body['iss'] !== origins.accounts || body['aud'] !== origins.run+'/api/pendant') return denied;
  const {client_id:clientId,sub,sid,jti,scope,iat,exp} = body;
  if (clientId !== 'run-pendant-android' && clientId !== 'run-pendant-ios') return denied;
  if (scope !== 'run.pendant' || typeof sub !== 'string' || !/^usr_[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(sub)) return denied;
  if (!present(sid) || !present(jti)) return denied;
  if (!validTime(iat,exp,now)) return denied;
  return {status:200,sub,sid,clientId};
}

function present(value:unknown):value is string {
  return typeof value === 'string' && value.length > 0;
}

function keyId(head:string):string|null {
  const meta = fields(head,'alg,kid,typ');
  const kid = meta?.['kid'];
  if (meta?.['alg'] !== 'ES256' || meta['typ'] !== 'at+jwt') return null;
  return typeof kid === 'string' && readKey(kid) ? kid : null;
}

function validTime(iat:unknown,exp:unknown,now:number):boolean {
  return typeof iat === 'number' && typeof exp === 'number' &&
    Number.isSafeInteger(iat) && Number.isSafeInteger(exp) && iat <= now+60 && exp > now && exp-iat === 300;
}

// A verified credential still needs room proof and a matching PC account before admission.
export async function phoneCredential(header:string|null,env:AuthEnv,ctx:Background,now:number):Promise<Result> {
  if (!header || header.length > 2048) return denied;
  const parts = /^Bearer ([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(header);
  if (!parts) return denied;
  try {
    const [,head='',body='',tail=''] = parts;
    const kid = keyId(head);
    if (!kid) return denied;
    const signature = fromBase64url(tail);
    if (signature?.length !== 64) return denied;
    const key = await cachedKey(env,kid,ctx,now);
    if (!key) return denied;
    const input = new TextEncoder().encode(head+'.'+body);
    if (!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,signature,input)) return denied;
    return claims(body,env.RUN_ENV,now);
  } catch {
    return denied;
  }
}
