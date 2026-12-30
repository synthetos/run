import { expect, it, vi } from 'vitest';
import worker from '../src/index.ts';
import { cachedKey } from '../src/pendantKeys.ts';
import { authEnv } from './authHarness.ts';

async function issuer() {
  const pair = await crypto.subtle.generateKey({ name:'ECDSA', namedCurve:'P-256' },false,['sign','verify']);
  const { crv, kty, x, y } = await crypto.subtle.exportKey('jwk',pair.publicKey);
  const kid = Buffer.from(await crypto.subtle.digest('SHA-256',Buffer.from(JSON.stringify({crv,kty,x,y})))).toString('base64url');
  return { key:{ crv,kty,x,y,kid,alg:'ES256',use:'sig' }, privateKey:pair.privateKey };
}

it('deploy smoke fills the cache, cron replaces it and bad replies preserve the last good set',async()=>{
  const {env,accounts,origin} = authEnv('staging',()=>0);
  const {key} = await issuer();
  const next = (await issuer()).key;
  const signingKeys = vi.fn<()=>Promise<unknown>>().mockResolvedValue([key]);
  Object.assign(accounts,{signingKeys});
  const jobs:Promise<unknown>[] = [];
  const ctx = {waitUntil:(job:Promise<unknown>)=>jobs.push(job)};
  const ask = (kid:string)=>cachedKey(env,kid,ctx,1);
  await worker.fetch(new Request(origin+'/api/health',{headers:{'x-run-deploy':'1'}}),env,ctx);
  await Promise.all(jobs);
  expect(await ask(key.kid)).toBeTruthy();
  for (const bad of [[],[next,next],[{...next,d:'invalid'}],[{...next,kid:key.kid}]]) {
    signingKeys.mockResolvedValueOnce(bad);
    await worker.scheduled({},env);
    expect(await ask(key.kid)).toBeTruthy();
  }
  signingKeys.mockRejectedValueOnce(new Error('offline'));
  await worker.scheduled({},env);
  expect(await ask(key.kid)).toBeTruthy();
  signingKeys.mockResolvedValueOnce([next]);
  await worker.scheduled({},env);
  expect(await ask(next.kid)).toBeTruthy();
  expect(await ask(key.kid)).toBeNull();
});

it('empty and unknown keys return without waiting and share one refresh per minute across requests',async()=>{
  const {env,accounts} = authEnv('production',()=>0);
  const {key} = await issuer();
  let release!: (keys:unknown)=>void;
  const pending = new Promise<unknown>(resolve=>{ release = resolve; });
  const signingKeys = vi.fn(()=>pending);
  Object.assign(accounts,{signingKeys});
  const jobs:Promise<unknown>[] = [];
  const miss = (at:number)=>cachedKey(env,key.kid,{waitUntil:job=>jobs.push(job)},at);
  expect(await Promise.all([miss(100),miss(100),miss(159)])).toEqual([null,null,null]);
  release([key]);
  await Promise.all(jobs);
  expect(signingKeys).toHaveBeenCalledTimes(1);
  expect(await miss(160)).toBeTruthy();
  await cachedKey(env,(await issuer()).key.kid,{waitUntil:job=>jobs.push(job)},160);
  await Promise.all(jobs);
  expect(signingKeys).toHaveBeenCalledTimes(2);
});
