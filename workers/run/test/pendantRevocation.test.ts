import { expect,it,vi } from 'vitest';
import { PendantRoom } from '../src/pendantRoom.ts';
import { FakeState,joinPair,roomDeps } from './pendantHarness.ts';
import { PAIRED_LIFETIME_MS } from '../src/pendantLimits.ts';

async function setup(kind='s',binding=true,roomId='r') {
  const state=new FakeState();
  const clock={now:0};
  const deps=roomDeps(()=>clock.now);
  const ledger=new PendantRoom(new FakeState(),{},deps);
  const check=vi.fn<(sid:string)=>Promise<string>>().mockResolvedValue('active');
  const env={PENDANT_ROOMS:{idFromName:(s:string)=>s,get:()=>ledger},ACCOUNTS:binding?{pendantSessionActive:check}:{}};
  const create=()=>new PendantRoom(state,env,deps);
  let room=create();
  const {hash}=await joinPair();
  async function open(side:string,sid?:string) {
    const headers=new Headers({'x-account':'a','x-room':roomId,'x-pendant-token':hash});
    if (sid) headers.set('x-phone',encodeURIComponent(JSON.stringify({sid,clientId:'run-pendant-ios'})));
    return (await room.fetch(new Request('https://room.invalid/'+kind+'/'+side,{headers}))).status;
  }
  const tick=async(now:number)=>{clock.now=now; await room.alarm();};
  const socket=(side:string)=>state.sockets.filter(s=>s.tags.includes(side)).at(-1)!.ws;
  expect(await open('pc')).toBe(200);
  async function active(sid:string){
    const status=await open('phone',sid);
    if(status===200) await tick(clock.now);
    return status;
  }
  return {state,clock,open,active,check,tick,socket,get room(){return room;},restart(){room=create();}};
}

it('rechecks the same signed-out sid in a newly numbered room before granting anything',async()=>{
  const old=await setup();
  await old.active('one');
  old.check.mockResolvedValue('revoked');
  await old.tick(60000);
  await old.room.webSocketClose(old.socket('phone'),1000,'',true);
  const fresh=await setup('s',true,'next');
  fresh.check.mockResolvedValue('revoked');
  expect(await fresh.open('phone','one')).toBe(200);
  expect(fresh.socket('phone').sent).toEqual(['joined']);
  expect(fresh.socket('pc').sent).toEqual([]);
  expect(fresh.check).not.toHaveBeenCalled();
  expect(fresh.state.alarm).toBe(0);
  fresh.restart();
  await fresh.tick(0);
  expect(fresh.check).toHaveBeenCalledWith('one');
  expect(fresh.socket('pc').sent).toEqual(['peer-signed-out']);
  expect(fresh.socket('phone').closed).toBeNull();
  expect(await fresh.open('phone','one')).toBe(403);
});

it('withholds the join without a binding and ignores an old active answer after replacement',async()=>{
  const offline=await setup('s',false);
  await offline.open('phone','one');
  await offline.tick(0);
  await offline.tick(1000);
  expect(offline.socket('pc').sent).toEqual([]);
  expect(offline.state.alarm).toBe(3000);
  const h=await setup();
  await h.open('phone','one');
  let release!:(status:string)=>void;
  h.check.mockReturnValueOnce(new Promise(resolve=>{release=resolve;}));
  const pending=h.tick(0);
  await vi.waitFor(()=>expect(h.check).toHaveBeenCalledOnce());
  await h.open('pc');
  await h.open('phone','one');
  release('active');
  await pending;
  expect(h.socket('pc').sent).toEqual([]);
  h.check.mockResolvedValueOnce('revoked');
  await h.tick(1);
  expect(h.socket('pc').sent).toEqual(['peer-signed-out']);
});

it.each(['s','p'])('forwards frames during a held %s join and retries after one and two seconds',async kind=>{
  const h=await setup(kind);
  h.check.mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(new Promise(()=>{}));
  await h.open('phone','one');
  await h.tick(0);
  expect(h.state.alarm).toBe(1000);
  const pc=h.socket('pc'),phone=h.socket('phone');
  expect(pc.sent).toEqual([]);
  const stop=new ArrayBuffer(90);
  await h.room.webSocketMessage(phone,stop);
  await h.room.webSocketMessage(pc,stop);
  expect(pc.frames()).toEqual([stop]);
  expect(phone.frames()).toEqual([stop]);
  h.restart();
  vi.useFakeTimers();
  try{
    const checking=h.tick(1000);
    await vi.advanceTimersByTimeAsync(1001);
    await checking;
  } finally {vi.useRealTimers();}
  expect(pc.sent).toEqual([stop]);
  expect(h.state.alarm).toBe(3000);
  await h.tick(3000);
  expect(pc.sent).toEqual([stop,'peer-joined']);
  expect(h.state.alarm).toBe(63000);
});

it.each(['s','p'])('checks only app phones in %s and keeps both directions live through sign-out',async kind=>{
  const h=await setup(kind);
  await h.tick(1000);
  expect(h.check).not.toHaveBeenCalled();
  expect(await h.open('phone','one')).toBe(200);
  expect(h.check).not.toHaveBeenCalled();
  await h.tick(1000);
  expect(h.check).toHaveBeenCalledWith('one');
  h.check.mockClear();
  expect(h.state.alarm).toBe(61000);
  const pc=h.socket('pc'),phone=h.socket('phone');
  await h.tick(60999);
  expect(h.check).not.toHaveBeenCalled();
  h.restart();
  await h.tick(61000);
  expect(h.check).toHaveBeenCalledWith('one');
  h.check.mockResolvedValue('revoked');
  await h.tick(121000);
  h.restart();
  await h.tick(181000);
  expect(pc.sent).toEqual(['peer-joined','peer-signed-out']);
  expect(pc.closed).toBeNull();
  expect(phone.closed).toBeNull();
  const data=new ArrayBuffer(32);
  await h.room.webSocketMessage(phone,data);
  await h.room.webSocketMessage(pc,data);
  expect(pc.frames()).toEqual([data]);
  expect(phone.frames()).toEqual([data]);
  const end=PAIRED_LIFETIME_MS+(kind==='p'?1000:0);
  expect(h.state.alarm).toBe(end);
  await h.tick(end);
  expect(pc.closed?.code).toBe(4011);
  expect(phone.closed?.code).toBe(4011);
});

it('remembers a refusal across hibernation and repeats the notice to replacement PCs',async()=>{
  const h=await setup();
  await h.active('one');
  h.check.mockResolvedValue('revoked');
  await h.tick(60000);
  expect(await h.open('phone','one')).toBe(403);
  await h.room.webSocketClose(h.socket('phone'),1000,'',true);
  expect(h.socket('pc').closed?.code).toBe(4011);
  for(let i=0;i<2;i++){
    h.restart();
    expect(await h.open('pc')).toBe(200);
    expect(h.socket('pc').sent).toEqual(['peer-signed-out']);
    expect(await h.open('phone','one')).toBe(403);
  }
  h.check.mockResolvedValue('active');
  expect(await h.active('two')).toBe(200);
  expect(await h.open('pc')).toBe(200);
  expect(h.socket('pc').sent).toEqual([]);
  expect(await h.open('phone','one')).toBe(403);
});

it('leaves browser links alone and honors the earlier lifetime deadline',async()=>{
  const h=await setup();
  await h.open('phone');
  await h.tick(120000);
  expect(h.check).not.toHaveBeenCalled();
  expect(h.state.alarm).toBe(PAIRED_LIFETIME_MS);
  const late=await setup();
  late.clock.now=PAIRED_LIFETIME_MS-100;
  await late.active('late');
  expect(late.state.alarm).toBe(PAIRED_LIFETIME_MS);
  await late.tick(PAIRED_LIFETIME_MS);
  expect(late.check).toHaveBeenCalledOnce();
});

it('retries on the next minute after errors and timeouts without closing sockets',async()=>{
  const h=await setup();
  await h.active('one');
  h.check.mockClear();
  h.check.mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(new Promise(()=>{}));
  await h.tick(60000);
  expect(h.state.alarm).toBe(120000);
  vi.useFakeTimers();
  try {
    const pending=h.tick(120000);
    await vi.advanceTimersByTimeAsync(1001);
    await pending;
  } finally { vi.useRealTimers(); }
  expect(h.state.alarm).toBe(180000);
  await h.tick(180000);
  expect(h.check).toHaveBeenCalledTimes(3);
  expect(h.socket('pc').sent).toEqual(['peer-joined']);
  expect(h.socket('phone').closed).toBeNull();
});

it.each(['sid','lease'])('rechecks the %s after waiting for accounts',async field=>{
  const h=await setup();
  await h.active('one');
  h.check.mockImplementationOnce(async()=>{
    const phone=h.socket('phone');
    if(field==='sid') phone.serializeAttachment({...phone.deserializeAttachment() as object,sid:'two'});
    else h.state.stored.set('v2-owner',{...h.state.stored.get('v2-owner') as object,lease:'new'});
    return 'revoked';
  });
  await h.tick(60000);
  expect(h.check).toHaveBeenCalledWith('one');
  expect(h.socket('pc').sent).toEqual(['peer-joined']);
  expect(h.state.alarm).toBe(120000);
});

it.each(['one','two'])('ignores a late revocation after replacement with sid %s',async sid=>{
  const h=await setup();
  await h.active('one');
  h.check.mockClear();
  let release!:(result:string)=>void;
  h.check.mockReturnValueOnce(new Promise(resolve=>{release=resolve;}));
  const pending=h.tick(60000);
  await vi.waitFor(()=>expect(h.check).toHaveBeenCalledOnce());
  h.clock.now=70000;
  expect(await h.open('pc')).toBe(200);
  expect(await h.active(sid)).toBe(200);
  release('revoked');
  await pending;
  expect(h.socket('pc').sent).toEqual(['peer-joined']);
  expect(h.state.alarm).toBe(130000);
  await h.tick(130000);
  expect(h.check).toHaveBeenLastCalledWith(sid);
});

it.each(['active','revoked','missing'])('a second native pairing lookup answers %s',async answer=>{
  const h=await setup('p');
  h.check.mockRejectedValue(new Error('offline')).mockRejectedValueOnce(new Error('slow'));
  if(answer!=='missing') h.check.mockResolvedValueOnce(answer);
  await h.open('phone','one');
  const pc=h.socket('pc');
  await h.tick(0);
  await h.tick(999);
  expect(h.check).toHaveBeenCalledOnce();
  expect(pc.sent).toEqual([]);
  h.restart();
  await h.tick(1000);
  expect(h.check).toHaveBeenCalledTimes(2);
  if(answer==='active'){
    expect(pc.sent).toEqual(['peer-joined']);
    expect(h.state.alarm).toBe(61000);
  }else if(answer==='revoked'){
    await h.tick(3000);
    expect(pc.sent).toEqual(['peer-signed-out']);
    expect(h.check).toHaveBeenCalledTimes(2);
  }else{
    await h.tick(2999);
    expect(h.check).toHaveBeenCalledTimes(2);
    await h.tick(3000);
    expect(h.check).toHaveBeenCalledTimes(3);
    expect(h.state.alarm).toBe(13000);
    await h.tick(13000);
    expect(pc.sent).toEqual([]);
    expect(h.state.alarm).toBe(23000);
  }
});
