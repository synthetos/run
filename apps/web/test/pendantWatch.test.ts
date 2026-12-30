import { expect,it } from 'vitest';
import { generate, agree, digest, hkdf } from '../src/cloud/pendantV2/crypto.ts';
import { watchRoom, confirmWatch, InvalidOffer } from '../src/cloud/pendantV2/watchSession.ts';
import { hmac } from './loopback/primitives.ts';

it('uses the entire big-endian session counter and only confirmed peers',async()=>{
  const local=await generate();
  const peer={pub:(await generate()).pub,h:new Uint8Array(32),name:'phone',kind:3 as const,
    state:'confirmed' as const,id:'peer',n:0x01020304,createdAt:1,lastUsedAt:1};
  const text=(s:string)=>new TextEncoder().encode('run-pendant v2 '+s);
  const rk=await hkdf(await agree(local.key,peer.pub),peer.h,text('rendezvous'),32);
  const hash=await digest(await hmac(rk,new Uint8Array([...text('join'),1,2,3,4])));
  expect((await watchRoom(local,peer)).hash).toEqual(hash);
  await expect((await watchRoom(local,peer)).accept(new Uint8Array())).rejects.toBeInstanceOf(InvalidOffer);
  await expect(watchRoom(local,{...peer,state:'pending'})).rejects.toThrow();
  await expect(watchRoom(local,{...peer,n:0xffffffff})).rejects.toThrow();
});

it('confirms only a Hello and only after the next counter commits',async()=>{
  const order:number[]=[];
  const send=async(row:{n:number})=>{order.push(row.n);};
  const save=async(n:number)=>{order.push(-n);};
  await expect(confirmWatch(1,{id:1,probe:8},save,send)).rejects.toThrow();
  await expect(confirmWatch(1,{id:35,probe:8},async()=>{throw Error();},send)).rejects.toThrow();
  expect(order).toEqual([]);
  expect(await confirmWatch(1,{id:35,probe:8},save,send)).toBe(8);
  expect(order).toEqual([-2,2]);
});
