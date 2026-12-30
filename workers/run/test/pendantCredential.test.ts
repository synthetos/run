import { createHmac } from 'node:crypto';
import { route } from '../src/routes.ts';
import { harness, PAIR_ROOM, upgrade } from './pendantRouteHarness.ts';
import { PendantRoom } from '../src/pendantRoom.ts';
import { FakeState,roomDeps } from './pendantHarness.ts';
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

async function admission() {
  const key=crypto.getRandomValues(new Uint8Array(32));
  const h=await harness({PENDANT:'v2',PENDANT_SUBJECT_KEY:Buffer.from(key).toString('base64url')});
  const {sign,signingKeys}=await setup();
  Object.assign(h.accounts,{signingKeys});
  await refreshKeys(h.env,'cron',1000);
  const authorization=await sign();
  const ask=(side='phone',kind='s')=>{
    const proof=side==='phone'?h.join:h.hash;
    const req=upgrade(side==='pc'?'pc':'phone',proof,{authorization,cookie:h.cookie,'sec-websocket-protocol':'run-pendant.v2, '+proof},
      '/api/pendant/'+kind+'/'+PAIR_ROOM+'/'+side);
    if(side==='phone') req.headers.delete('origin');
    return req;
  };
  const send=async(req:Request)=>(await route(req,h.env,undefined,()=>1000)).status;
  return {...h,key,sign,signingKeys,ask,send};
}

it('accepts a cached credential only on an originless phone with a separate room proof',async()=>{
  const h=await admission();
  const pc=h.ask('pc');
  expect(await h.send(pc)).toBe(403);
  pc.headers.delete('origin');
  expect(await h.send(pc)).toBe(403);
  const browser=h.ask();
  browser.headers.delete('cookie');
  browser.headers.set('origin',new URL(browser.url).origin);
  expect(await h.send(browser)).toBe(403);
  const req=h.ask();
  const auth=req.headers.get('authorization')!;
  req.headers.delete('authorization');
  expect(await h.send(req)).toBe(401);
  expect(await h.send(new Request(req.url+'?access_token='+auth.slice(7),req))).toBe(401);
  req.headers.append('sec-websocket-protocol',auth.slice(7));
  expect(await h.send(req)).toBe(401);
  expect(h.forwarded).toHaveLength(0);
});

it('keeps the original credential and all cookie data out of the room request',async()=>{
  const h=await admission();
  const request=h.ask('phone','p');
  request.headers.set('x-phone','forged');
  request.headers.set('x-account',sub);
  expect(await h.send(request)).toBe(200);
  const inner=h.forwarded[0]!.request;
  expect(inner.headers.has('cookie')).toBe(false);
  expect(inner.headers.has('authorization')).toBe(false);
  expect(inner.headers.get('x-account')).toBe(createHmac('sha256',h.key).update('run-pendant subject v1'+sub).digest('hex'));
  expect(JSON.parse(decodeURIComponent(inner.headers.get('x-phone')!))).toEqual({sid:'session',clientId:'run-pendant-android'});
  expect(inner.headers.get('x-pendant-token')).toBe(h.hash);
  expect(h.signingKeys).toHaveBeenCalledTimes(1);
});

it('never charges a valid phone for its address, even on a room refusal or pairing',async()=>{
  const h=await admission();
  const state=new FakeState();
  const ledger=new PendantRoom(new FakeState(),{},roomDeps(Date.now));
  const rooms={idFromName:(name:string)=>name,get:()=>ledger};
  const room=new PendantRoom(state,{PENDANT_ROOMS:rooms},roomDeps(Date.now));
  Object.assign(h.env,{PENDANT_ROOMS:{...rooms,get:()=>room}});
  const {token,session}=h.accounts.seedSession();
  Object.assign(session,{sub});
  const pc=h.ask('pc');
  pc.headers.delete('authorization');
  pc.headers.set('cookie',h.cookie.replace(/=.*/,'='+token));
  expect(await h.send(pc)).toBe(200);
  const account=createHmac('sha256',h.key).update('run-pendant subject v1'+sub).digest('hex');
  expect(state.stored.get('v2-owner')).toMatchObject({account});
  const other=h.ask();
  other.headers.set('authorization',await h.sign({sub:sub.slice(0,-1)+'W'}));
  expect(await h.send(other)).toBe(403);
  const bad=h.ask();
  bad.headers.delete('authorization');
  for(let i=0;i<=30;i++) expect(await h.send(bad)).toBe(i===30?429:401);
  expect(await h.send(other)).toBe(403);
  expect(await h.send(h.ask('phone','p'))).toBe(403);
  expect(await h.send(h.ask())).toBe(200);
  expect(state.socket('phone')?.deserializeAttachment()).toMatchObject({sid:'session',clientId:'run-pendant-android'});
  expect(await h.send(h.ask())).toBe(409);
});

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
