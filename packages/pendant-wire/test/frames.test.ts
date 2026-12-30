import { it, expect } from 'vitest';
import { Sender, counterOf, nonce, header } from '../src/frames.ts';
const ctx = {from:'phone',channel:'relay',features:0,axes:7} as const;
const keep = {id:1,probe:4660,tickSeq:1,challenge:[0,1]};
it('reserves across paths before awaiting seal and refuses exhaustion', async () => {
  const key = await crypto.subtle.importKey('raw',new Uint8Array(32),'AES-GCM',false,['encrypt']);
  const tx = new Sender(async (iv,additionalData,data) =>
    new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},key,data)));
  expect(await tx.send(ctx,[])).toBe('InvalidFrame');
  const [first,second] = await Promise.all([tx.send(ctx,[keep]),tx.send({...ctx,channel:'rt'},[keep])]);
  expect(first).toEqual(Uint8Array.from(Buffer.from('02200000000000000000cca6742f4c606b6e074ec5d3bbf39d18726003ca37a62a74d1a2f58e7506358edd4ab1284d4ae17b41e85924470c36f74741cbe181bb7f30617c1de3ab0c3a1f098fa7fe9ef42ebcdb0c7053b00838e1','hex')));
  expect(typeof second !== 'string' && counterOf(second)).toBe(1);
  const last=header(0xffffffff);
  expect(typeof last!=='string' && counterOf(new Uint8Array([...last,...new Uint8Array(80)]))).toBe(0xffffffff);
  expect([...nonce(0xabcd1234)]).toEqual([0,0,0,0,0,0,0,0,171,205,18,52]);
  expect(header(2**32)).toBe('RekeyRequired');
  expect(nonce(2**32)).toBe('RekeyRequired');
});
it('converts seal failures into one typed session end',async()=>{
  const ends:string[]=[];
  const tx=new Sender(async()=>{throw new Error();},reason=>ends.push(reason));
  expect(await tx.send(ctx,[keep])).toBe('SealFailed');
  expect(await tx.send(ctx,[keep])).toBe('SealFailed');
  expect(ends).toEqual(['SealFailed']);
});
it('checks header type, high limb and sealed size',()=>{
  const good=Uint8Array.from(Buffer.from('02200000000000000000cca6742f4c606b6e074ec5d3bbf39d18726003ca37a62a74d1a2f58e7506358edd4ab1284d4ae17b41e85924470c36f74741cbe181bb7f30617c1de3ab0c3a1f098fa7fe9ef42ebcdb0c7053b00838e1','hex'));
  for(const at of [0,1,2,5])expect(counterOf(good.slice().fill(1,at,at+1))).toBeNull();
  expect(counterOf(good.slice(0,-1))).toBeNull();
});
