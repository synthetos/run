import { expect, it, vi } from 'vitest';
import { PendantRoom } from '../src/pendantRoom.ts';
import { FakeState, bytes, joinPair, roomDeps } from './pendantHarness.ts';

function tagged(id:string){
  return new Uint8Array([...new TextEncoder().encode('reply:'+id+':'),...new Uint8Array(bytes(64))]).buffer;
}

async function open(pair=false) {
  const state=new FakeState(), account=new FakeState();
  const {hash}=await joinPair();
  let now=0;
  const deps=roomDeps(()=>now);
  const ledger=new PendantRoom(account,{},deps);
  const create=()=>new PendantRoom(state,{PENDANT_ROOMS:{idFromName:()=>0,get:()=>ledger}},deps);
  let room=create();
  const request=(side:string,subject?:string,key=hash)=>room.fetch(new Request(
    'https://staging.run.synthetos.com/'+(pair?'p':'s')+'/'+side,
    {headers:{'x-room':'local:test','x-pendant-token':key,...(subject?{'x-account':subject}:{})}}));
  expect((await request('pc','owner')).status).toBe(200);
  const pc=state.socket('pc')!;
  const claim=(key?:string)=>request('phone',undefined,key);
  const phone=()=>state.sockets.at(-1)!.ws;
  const count=()=> (account.stored.get('session-account') as {phone:unknown[]}).phone.length;
  const id=()=>String(pc.sent.filter(x=>typeof x==='string' && x.startsWith('candidate:')).at(-1)).slice(10);
  const prove=async()=>{
    await room.webSocketMessage(phone(),bytes(32));
    await room.webSocketMessage(pc,tagged(id()));
    await room.webSocketMessage(phone(),bytes(128));
  };
  return {id,state,pc,ledger,account,claim,request,phone,count,prove,get room(){return room;},
    sleep(){room=create();},at(t:number){now=t;}};
}

it('one pair claim starts the shorter alarm, including after room sleep',async()=>{
  const h=await open(true);
  expect(h.state.alarm).toBe(120000);
  h.at(5000);
  expect((await h.claim()).status).toBe(200);
  expect(h.pc.sent).toEqual(['peer-joined']);
  expect(h.state.alarm).toBe(65000);
  h.sleep();
  h.at(65000);
  await h.room.alarm();
  expect(h.pc.closed).toBeTruthy();
  expect(h.phone().closed).toBeTruthy();
});
it('a late claim cannot extend the offer even when the alarm is delayed',async()=>{
  const h=await open(true);
  h.at(119000);
  await h.claim();
  expect(h.state.alarm).toBe(120000);
  h.at(120000);
  await h.room.webSocketMessage(h.phone(),bytes(1));
  expect(h.pc.sent).toEqual(['peer-joined']);
  expect(h.pc.closed).toBeTruthy();
});
it('only another valid pair claim burns the offer, even concurrently',async()=>{
  const h=await open(true);
  expect((await h.claim('bad')).ok).toBe(false);
  const both=await Promise.all([h.claim(),h.claim()]);
  expect(both.filter(r=>r.ok)).toHaveLength(1);
  expect(h.pc.sent).toEqual(['peer-joined','scanned-twice']);
  expect(h.pc.closed).toBeTruthy();
  expect(h.phone().closed).toBeTruthy();
  expect((await h.request('pc','owner')).ok).toBe(false);
});
it('a provisional viewer cannot replace the computer or evict an admitted viewer',async()=>{
  const h=await open();
  expect((await h.request('pc','other')).status).toBe(403);
  expect((await h.claim()).ok).toBe(true);
  const token=h.pc.sent[0];
  expect(token).toMatch(/^candidate:/);
  expect(h.count()).toBe(0);
  expect(h.state.alarm).toBe(10000);
  await h.prove();
  h.sleep();
  await h.room.webSocketMessage(h.pc,'confirm:old');
  expect(h.count()).toBe(0);
  const confirm=String(token).replace('candidate:', 'confirm:');
  await h.room.webSocketMessage(h.pc,confirm);
  await h.room.webSocketMessage(h.pc,confirm);
  expect(h.count()).toBe(1);
  expect(h.pc.sent.filter(x=>x==='peer-joined')).toHaveLength(1);
  expect((await h.claim()).ok).toBe(false);
  expect(h.phone().closed).toBeNull();
  expect(h.pc.closed).toBeNull();
  expect(h.state.alarm).toBe(43200000);
});
it.each(['timeout','close','error','forged','extra'] as const)('vacates only a provisional socket on %s',async why=>{
  const h=await open();
  await h.claim();
  const old=h.phone();
  h.sleep();
  if(why==='timeout'){h.at(10000);await h.room.alarm();}
  if(why==='close')await h.room.webSocketClose(old,1000,'',true);
  if(why==='error')await h.room.webSocketError(old,new Error('link lost'));
  if(why==='forged')await h.room.webSocketMessage(old,String(h.pc.sent[0]).replace('candidate:','confirm:'));
  if(why==='extra'){await h.prove();await h.room.webSocketMessage(old,bytes(1));}
  expect(h.pc.closed).toBeNull();
  expect(old.closed).toBeTruthy();
  expect(h.count()).toBe(0);
  expect((await h.claim()).ok).toBe(true);
  await h.prove();
  await h.room.webSocketMessage(h.pc,String(h.pc.sent[0]).replace('candidate:','confirm:'));
  expect(h.count()).toBe(0);
  expect(h.phone().closed).toBeNull();
});

it('a candidate needs the sealed hello and current PC confirmation before any watch frames',async()=>{
  const h=await open();
  await h.claim();
  const confirm=String(h.pc.sent[0]).replace('candidate:','confirm:');
  await h.room.webSocketMessage(h.pc,confirm);
  expect(h.count()).toBe(0);
  const old=h.phone();
  await h.room.webSocketMessage(h.pc,tagged(h.id()));
  expect(old.sent).toEqual(['joined']);
  expect(old.closed).toBeTruthy();
  expect(h.pc.closed).toBeNull();
  await h.claim();
  await h.prove();
  h.at(10000);
  const next=h.pc.sent.find(x=>typeof x==='string' && x.startsWith('candidate:') && x!==h.pc.sent[0]);
  await h.room.webSocketMessage(h.pc,String(next).replace('candidate:','confirm:'));
  expect(h.phone().closed).toBeTruthy();
  expect(h.count()).toBe(0);
});
it('expiry after sleep frees even a candidate whose socket has already gone',async()=>{
  const h=await open();
  await h.claim();
  h.state.sockets.pop();
  h.sleep();
  h.at(10000);
  await h.room.alarm();
  expect(h.count()).toBe(0);
  expect(h.pc.closed).toBeFalsy();
  expect((await h.claim()).ok).toBe(true);
});

function gate(){
  let resolve!:()=>void;
  const promise=new Promise<void>(ok=>{resolve=ok;});
  return {promise,resolve};
}

async function charging(){
  const h=await open();
  await h.claim();
  await h.prove();
  const waiting=gate();
  const entered=gate();
  const fetch=h.ledger.fetch.bind(h.ledger);
  vi.spyOn(h.ledger,'fetch').mockImplementation(async request=>{
    if(request.headers.get('x-operation')==='phone'){
      entered.resolve();
      await waiting.promise;
    }
    return fetch(request);
  });
  const done=h.room.webSocketMessage(h.pc,String(h.pc.sent[0]).replace('candidate:','confirm:'));
  await entered.promise;
  return {...h,finish:()=>{waiting.resolve();return done;}};
}

it('cancels a late ledger charge if the computer left before the charge reached the account',async()=>{
  const h=await charging();
  await h.room.webSocketClose(h.pc,1000,'',true);
  await h.finish();
  expect(h.count()).toBe(0);
  expect(h.account.stored.get('session-account')).toMatchObject({rooms:[]});
  expect(h.pc.sent).not.toContain('peer-joined');
});

it('a delayed answer for a retired phone cannot reach or evict its successor',async()=>{
  const h=await open();
  await h.claim();
  await h.room.webSocketMessage(h.phone(),bytes(32));
  const old=String(h.pc.sent[0]).slice(10);
  await h.room.webSocketClose(h.phone(),1000,'',true);
  await h.claim();
  const next=h.phone();
  const reply=()=>h.room.webSocketMessage(h.pc,tagged(old));
  await reply();
  expect(next.closed).toBeNull();
  await h.room.webSocketMessage(next,bytes(32));
  await reply();
  expect(next.sent).toEqual(['joined']);
  expect(next.closed).toBeNull();
  await h.room.webSocketMessage(h.pc,tagged(h.id()));
  expect(next.sent).toEqual(['joined',bytes(64)]);
});

it('keeps the computer open on account refusal and restores its own alarm',async()=>{
  const h=await open();
  await h.claim();
  await h.prove();
  const candidate=h.id();
  vi.spyOn(h.ledger,'fetch').mockResolvedValueOnce(new Response(null,{status:429}));
  await h.room.webSocketMessage(h.pc,'confirm:'+candidate);
  expect(h.pc.sent.at(-1)).toBe('left:'+candidate);
  expect(h.phone().closed).toBeTruthy();
  expect(h.pc.closed).toBeNull();
  expect(h.count()).toBe(0);
  expect(h.state.alarm).toBe(43200000);
  expect((await h.claim()).ok).toBe(true);
});

it('never admits a replacement on the departed phone’s in-flight charge',async()=>{
  const h=await charging();
  const id=h.id();
  await h.room.webSocketClose(h.phone(),1000,'',true);
  expect(h.pc.sent.at(-1)).toBe('left:'+id);
  expect(h.state.alarm).toBe(43200000);
  await h.claim();
  const candidate=h.id();
  expect(candidate).not.toBe(id);
  await h.finish();
  expect(h.pc.sent.at(-1)).toBe('candidate:'+candidate);
  expect(h.state.alarm).toBe(10000);
  await h.prove();
  await h.room.webSocketMessage(h.pc,'confirm:'+candidate);
  expect(h.pc.sent.at(-1)).toBe('peer-joined');
  expect(h.phone().closed).toBeNull();
});

it('only absent watch hosts answer 404, including a lease past its deadline', async()=>{
  const watch=await open();
  expect((await watch.claim((await joinPair(88)).hash)).status).toBe(403);
  watch.at(watch.state.alarm!);
  expect((await watch.claim()).status).toBe(404);
  const pairing=await open(true);
  pairing.at(120000);
  expect((await pairing.claim()).status).toBe(403);
});

it.each([0, 60000])('one computer save at the end of entry after a scan at %i ms',async at=>{
  const h=await open(true);
  h.at(at);
  await h.claim();
  h.at(at+59500);
  await h.room.webSocketMessage(h.pc,'saving');
  expect(h.state.alarm).toBe(at+69500);
  h.sleep();
  h.at(at+59900);
  expect((await h.claim()).ok).toBe(false);
  expect(h.pc.closed).toBeFalsy();
  h.at(at+60400);
  await h.room.alarm();
  await h.room.webSocketMessage(h.phone(),bytes(32));
  expect(h.pc.sent).toEqual(['peer-joined',bytes(32)]);
  await h.room.webSocketMessage(h.pc,'saving');
  expect(h.state.alarm).toBe(at+69500);
  h.at(at+69500);
  await h.room.alarm();
  expect(h.pc.closed).toBeTruthy();
});

it('neither the phone nor an expired computer can start saving',async()=>{
  for(const late of [true,false]){
    const h=await open(true);
    await h.claim();
    h.at(late?60000:59000);
    await h.room.webSocketMessage(late?h.pc:h.phone(),'saving');
    expect(h.phone().closed).toBeTruthy();
    expect(h.pc.closed).toBeTruthy();
  }
});
