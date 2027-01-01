import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { PendantRoom } from '../src/pendantRoom.ts';
import { route } from '../src/routes.ts';
import { bytes, FakeState, joinPair, roomDeps } from './pendantHarness.ts';
import { pairingHarness, roomOf, type Side } from './pendantRouteHarness.ts';

it('four viewers behind one address can reconnect after ten minutes and still send frames at saturation', async()=>{
  const h=await pairingHarness();
  const states=new Map<string,FakeState>();
  let now=1800000000;
  const rooms={
    idFromName:(name:string)=>name,
    get:(id:unknown)=>{
      const state=states.get(String(id))??new FakeState();
      states.set(String(id),state);
      return new PendantRoom(state,{PENDANT_ROOMS:rooms},roomDeps(()=>now*1000));
    },
  };
  const env={...h.env,PENDANT_ROOMS:rooms};
  const links=await Promise.all([11,12,13,14].map(async n=>{
    const {join,hash}=await joinPair(n);
    const room=roomOf(hash);
    const open=(side:Side)=>{
      const token=side==='phone'?join:hash;
      const req=h.open(side,token,{'sec-websocket-protocol':'run-pendant.local.v2, '+token},
        '/api/pendant/local/s/'+room+'/'+side);
      req.headers.delete('cookie');
      if(side==='pc')req.headers.set('cookie',h.cookie);
      else req.headers.delete('origin');
      return route(req,env,undefined,()=>now);
    };
    return {open,id:'v2:s:local:'+room};
  }));
  // Set PENDANT_RETRY_PROBE to the app's tool/room_retry.dart for the joint run.
  const absent=(await links[0]!.open('phone')).status;
  const probe=process.env['PENDANT_RETRY_PROBE'];
  if(probe) execFileSync('dart',[probe,String(absent)],{timeout:10000});
  expect(absent).toBe(404);
  // Two seconds per attempt is deliberately faster than sustained backoff.
  for(let count=0;count<300;count++,now+=2){
    for(const link of links)expect((await link.open('phone')).status).toBe(404);
  }
  for(const link of links){
    expect((await link.open('pc')).ok).toBe(true);
    expect((await link.open('phone')).ok).toBe(true);
    const state=states.get(link.id)!;
    const pc=state.socket('pc')!,phone=state.socket('phone')!;
    const room=rooms.get(link.id);
    const id=String(pc.sent[0]).slice('candidate:'.length);
    await room.webSocketMessage(phone,bytes(32));
    await room.webSocketMessage(pc,new Uint8Array([...new TextEncoder().encode('reply:'+id+':'),...new Uint8Array(32)]).buffer);
    await room.webSocketMessage(phone,bytes(32));
    await room.webSocketMessage(pc,String(pc.sent[0]).replace('candidate:','confirm:'));
    expect(pc.sent.at(-1)).toBe('peer-joined');
  }
  // Reaching the edge cap cannot affect an established stop path.
  const viewer=links[0]!;
  for(let i=4;i<2000;i++)expect((await viewer.open('phone')).status).toBe(403);
  expect((await viewer.open('phone')).status).toBe(429);
  for(const {id} of links){
    const state=states.get(id)!;
    const frame=bytes(256);
    await rooms.get(id).webSocketMessage(state.socket('phone')!,frame);
    expect(state.socket('pc')!.sent.at(-1)).toBe(frame);
  }
},30000);
