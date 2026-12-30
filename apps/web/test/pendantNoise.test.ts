import { it, expect, vi } from 'vitest';
import * as adapter from '../src/cloud/pendantV2/crypto.ts';
import { Symmetric } from '../src/cloud/pendantV2/symmetric.ts';
import fixture from '../../../packages/pendant-wire/test/fixtures/noise.json' with {type:'json'};
import { start, prologue, type Mode } from '../src/cloud/pendantV2/noise.ts';
const hex = (s = '') => Uint8Array.from(Buffer.from(s,'hex'));
const text = (v:Uint8Array) => Buffer.from(v).toString('hex');

// Independent Node crypto transcript with static scalars 1,2 and ephemeral 3,4.
async function local(i:number) {
  const pub=hex(fixture.keys[i-1]);
  const b64=(v:Uint8Array)=>Buffer.from(v).toString('base64url');
  const key=await crypto.subtle.importKey('jwk',{kty:'EC',crv:'P-256',
    x:b64(pub.slice(1,33)),y:b64(pub.slice(33)),d:b64(hex(i.toString().padStart(64,'0')))},
    {name:'ECDH',namedCurve:'P-256'},false,['deriveBits']);
  return {key,pub};
}
const room = {pair:'Q8MOOTHclaSJzVCNbJvKwg',session:'kw0E5wYV19ByfY7FSyHuaw'};
async function peer(mode: Mode, pc: boolean) {
  const i=pc?1:2;
  const common={pc,room:room[mode],local:await local(i)};
  const ephemeral=await local(i+2);
  vi.spyOn(adapter,'generate').mockResolvedValueOnce(ephemeral);
  return mode==='pair'
    ?start({...common,mode,psk:Uint8Array.from({length:32},(_,i)=>i)})
    :start({...common,mode,remote:hex(fixture.keys[2-i]),kind:2});
}

it('tags malformed input and subsequent use of a closed handshake separately',async()=>{
  const p=await peer('pair',false);
  await expect(p.read(new Uint8Array())).rejects.toMatchObject({code:'ProtocolError'});
  await expect(p.finish()).rejects.toMatchObject({code:'Closed'});
});
for(const mode of ['pair','session'] as const){
  it(mode+' matches every transcript byte and directional key',async()=>{
    const f=fixture[mode];
    expect(text(prologue(mode,room[mode]))).toBe(f.prologue);
    const peers=await Promise.all([peer(mode,mode==='pair'),peer(mode,mode!=='pair')]);
    for(const [i,s] of f.payload.entries()){
      const writer=i%2?peers[1]:peers[0];
      const reader=i%2?peers[0]:peers[1];
      const wire=await writer.write(hex(s));
      expect(text(wire)).toBe(f.wire[i]);
      expect(text(await reader.read(wire))).toBe(s);
    }
    for(const [i,p] of peers.entries()){
      const result=await p.finish();
      expect(text(result.h)).toBe(f.h);
      expect(text(result.sendKey)).toBe(i===0?f.k1:f.k2);
      expect(text(result.receiveKey)).toBe(i===0?f.k2:f.k1);
      await expect(p.finish()).rejects.toThrow(Error);
    }
  });
  it(mode+' fails closed on wrong header, length or authentication',async()=>{
    for(const index of [0,1,-1,80]){
      const p=await peer(mode,mode!=='pair');
      const original=hex(fixture[mode].wire[0]);
      const bad=original.slice();
      if(index>=0)bad[index]=255;
      await expect(p.read(index<0?bad.slice(1):bad)).rejects.toMatchObject({code:'ProtocolError'});
      await expect(p.read(original)).rejects.toMatchObject({code:'Closed'});
    }
  });
}
it('rejects a noncanonical room and wrong sender, premature split and concurrent writes',async()=>{
  expect(()=>prologue('pair','?')).toThrow(Error);
  await expect((await peer('pair',false)).write(new Uint8Array())).rejects.toThrow(Error);
  await expect((await peer('session',true)).finish()).rejects.toThrow(Error);
  const p=await peer('pair',true);
  const data=hex(fixture.pair.payload[0]);
  const pending=p.write(data);
  await expect(p.write(data)).rejects.toThrow(Error);
  await expect(pending).rejects.toThrow(Error);
  await expect(p.read(hex(fixture.pair.wire[1]))).rejects.toThrow(Error);
});

it('replay, early split or wrong direction permanently ends a handshake',async()=>{
  const first=hex(fixture.pair.wire[0]);
  const reply=hex(fixture.pair.payload[1]);
  const p=await peer('pair',false);
  await p.read(first);
  await expect(p.read(first)).rejects.toThrow(Error);
  await expect(p.write(reply)).rejects.toThrow(Error);
  for(const error of ['split','direction']){
    const q=await peer('pair',false);
    await expect(error==='split'?q.finish():q.write(reply)).rejects.toThrow(Error);
    await expect(q.read(first)).rejects.toThrow(Error);
  }
});

it('concurrent splits cannot expose keys',async()=>{
  const p=await peer('session',true);
  await p.read(hex(fixture.session.wire[0]));
  await p.write(hex(fixture.session.payload[1]));
  expect((await Promise.allSettled([p.finish(),p.finish()])).map(x=>x.status)).toEqual(['rejected','rejected']);
});

it('validates PSK length, stored kind and cipher state',async()=>{
  const common={pc:true,local:await local(1),room:room.pair};
  await expect(start({...common,mode:'pair',psk:new Uint8Array()})).rejects.toThrow(Error);
  await expect(start({...common,mode:'session',kind:4,remote:hex(fixture.keys[1])})).rejects.toThrow(Error);
  await expect(new Symmetric(true).crypt(true,new Uint8Array())).rejects.toThrow(Error);
});

it('refuses wrong version, kind, reserved bits and privilege selection',async()=>{
  for (const i of [0,1,2,3]){
    const p=await peer('pair',true);
    const data=hex(fixture.pair.payload[0]);
    data[i]=255;
    await expect(p.write(data)).rejects.toThrow(Error);
  }
  for(const [i,v] of [[1,0],[1,4],[1,1],[2,1],[4,8]] as const){
    const p=await peer('pair',false);
    await p.read(hex(fixture.pair.wire[0]));
    const answer=hex(fixture.pair.payload[1]);
    answer[i]=v;
    await expect(p.write(answer)).rejects.toThrow(Error);
  }
  const p=await peer('session',true);
  await p.read(hex(fixture.session.wire[0]));
  const accept=hex(fixture.session.payload[1]);
  accept[1]=1;
  await expect(p.write(accept)).rejects.toThrow(Error);
});
