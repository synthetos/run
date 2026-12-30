import { expect, it, vi } from 'vitest';
import { authEnv } from './authHarness.ts';
import { phoneCredential } from '../src/pendantCredential.ts';
import { refreshKeys } from '../src/pendantKeys.ts';

const encode = (value:unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const sub = 'usr_01ARZ3NDEKTSV4RRFFQ69G5FAV';

async function setup() {
  const {env,accounts,origin} = authEnv('staging',()=>1000);
  const pair = await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
  const {crv,kty,x,y} = await crypto.subtle.exportKey('jwk',pair.publicKey);
  const kid = Buffer.from(await crypto.subtle.digest('SHA-256',Buffer.from(JSON.stringify({crv,kty,x,y})))).toString('base64url');
  const signingKeys = vi.fn(async()=>[{crv,kty,x,y,kid,alg:'ES256',use:'sig'}]);
  Object.assign(accounts,{signingKeys});
  const jobs:Promise<unknown>[] = [];
  const ctx = {waitUntil:(job:Promise<unknown>)=>jobs.push(job)};
  const claims = {iss:'https://staging.accounts.synthetos.com',aud:origin+'/api/pendant',sub,
    client_id:'run-pendant-android',scope:'run.pendant',sid:'session',jti:'unique',iat:1000,exp:1300};
  const sign = async (body:object={},header:object={})=>{
    const input = encode({alg:'ES256',typ:'at+jwt',kid,...header})+'.'+encode({...claims,...body});
    const signature = await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},pair.privateKey,Buffer.from(input));
    return 'Bearer '+input+'.'+Buffer.from(signature).toString('base64url');
  };
  const check = (authorization:string,now=1000)=>phoneCredential(authorization,env,ctx,now);
  return {sign,check,env,signingKeys,jobs};
}

it('refuses the first request with 401, then uses the cached public key only',async()=>{
  const {sign,check,env,signingKeys,jobs} = await setup();
  const value = await sign();
  expect(await check(value)).toEqual({status:401});
  await Promise.all(jobs);
  expect(await check(value)).toEqual({status:200,sub,sid:'session',clientId:'run-pendant-android'});
  expect((await check(await sign({client_id:'run-pendant-ios'}))).status).toBe(200);
  expect((await check(value,940)).status).toBe(200);
  expect((await check(value,939)).status).toBe(401);
  expect((await check(value,1299)).status).toBe(200);
  expect((await check(value,1300)).status).toBe(401);
  expect(signingKeys).toHaveBeenCalledTimes(1);
  expect((await phoneCredential(value,{...env,RUN_ENV:'production'},{waitUntil:vi.fn()},1000)).status).toBe(401);
});

it('rejects changed headers, claims, signatures and malformed or multiple credentials',async()=>{
  const {sign,check,env} = await setup();
  await refreshKeys(env,'cron',1000);
  for (const header of [{alg:'ES384'},{typ:'JWT'},{kid:''},{other:true}]) {
    expect((await check(await sign({},header))).status).toBe(401);
  }
  for (const body of [{iss:'https://accounts.synthetos.com'},{aud:'https://run.synthetos.com/api/pendant'},
    {client_id:'run'},{scope:'openid run.pendant'},{sub:'usr_bad'},{sid:''},{jti:null},{iat:1000.5,exp:1300.5},
    {exp:1301},{iat:'1000'},{extra:true}]) {
    expect((await check(await sign(body))).status).toBe(401);
  }
  const value = await sign();
  const altered = value.slice(0,value.lastIndexOf('.')+1)+Buffer.alloc(64).toString('base64url');
  for (const item of [altered,value+','+value,value+'=',value.slice(7),'Bearer '+ 'x'.repeat(2048),'Bearer a.b.c']) {
    expect(await check(item)).toEqual({status:401});
  }
});
