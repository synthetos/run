import type { AuthEnv } from './authConfig.ts';
import { withinSecond } from './pendantDeadline.ts';
import { base64url, readKey } from './authCrypto.ts';

export interface Background { waitUntil(task: Promise<unknown>): void }
type PublicKey = {alg:'ES256';use:'sig';kty:'EC';crv:'P-256';x:string;y:string;kid:string};
const importPublic = (key:PublicKey) => crypto.subtle.importKey('jwk',key,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);

async function valid(key:PublicKey):Promise<boolean> {
  if (!key || Object.keys(key).sort().join() !== 'alg,crv,kid,kty,use,x,y') return false;
  const {alg,crv,kty,use,x,y,kid} = key;
  if (alg !== 'ES256' || use !== 'sig' || crv !== 'P-256' || kty !== 'EC') return false;
  if (typeof x !== 'string' || typeof y !== 'string' || !readKey(x) || !readKey(y)) return false;
  const bytes = new TextEncoder().encode(JSON.stringify({crv,kty,x,y}));
  if (kid !== base64url(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)))) return false;
  await importPublic(key);
  return true;
}

// Scheduled refreshes always run. Misses and first fill share a database-wide cooldown.
export async function refreshKeys(env:AuthEnv, reason:'cron'|'miss'|'deploy', now:number):Promise<void> {
  const db = env.RUN_AUTH;
  if (!db || !env.ACCOUNTS?.signingKeys) return;
  try {
    const claim = await db.prepare(`UPDATE pendant_keys SET generation=generation+1,
      requested_at=CASE WHEN ?='cron' THEN requested_at ELSE ? END
      WHERE id=1 AND (?='cron' OR requested_at IS NULL OR requested_at<=?)
      AND (?<>'deploy' OR keys_json IS NULL) RETURNING generation`)
      .bind(reason,now,reason,now-60,reason).first<{generation:number}>();
    if (!claim) return;
    const keys = await withinSecond(env.ACCOUNTS.signingKeys());
    if (!Array.isArray(keys) || keys.length < 1 || keys.length > 6) return;
    for (const key of keys) if (!await valid(key)) return;
    if (new Set(keys.map(key=>key.kid)).size !== keys.length) return;
    await db.prepare('UPDATE pendant_keys SET keys_json=? WHERE id=1 AND generation=?')
      .bind(JSON.stringify(keys),claim.generation).run();
  } catch {
    // Keep the last complete set during an outage or an older accounts deployment.
  }
}

export async function cachedKey(env:AuthEnv,kid:string,ctx:Background,now:number):Promise<CryptoKey|null> {
  try {
    const row = await env.RUN_AUTH?.prepare('SELECT keys_json FROM pendant_keys WHERE id=1')
      .first<{keys_json:string|null}>();
    const keys:PublicKey[] = JSON.parse(row?.keys_json ?? '[]') as PublicKey[];
    const key = keys.find(item=>item.kid === kid);
    if (key) return await importPublic(key);
  } catch {
    // An unreadable cache cannot admit a phone.
  }
  ctx.waitUntil(refreshKeys(env,'miss',now));
  return null;
}
