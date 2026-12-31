import { expect, it } from 'vitest';
import { qr } from '../src/qr/matrix.ts';
import { pairCode } from '../src/pendant-worker/pairCode.ts';
import { createHash } from 'node:crypto';
import { hmac } from './loopback/primitives.ts';

it('shows only the v2 fragment and opens the matching single-use pairing room',async()=>{
  const origin='https://staging.run.synthetos.com';
  const key=Uint8Array.from({length:32},(_,i)=>i);
  const join=await hmac(key,new TextEncoder().encode('run-pendant v2 join'));
  const hash=createHash('sha256').update(join).digest();
  const offer=await pairCode(origin,key);
  expect(offer.hash).toBe(hash.toString('base64url'));
  expect(offer.room).toBe(createHash('sha256').update('run-pendant room').update(hash).digest().subarray(0,16).toString('base64url'));
  expect(offer.matrix).toEqual(qr(origin+'/p/#L2.'+Buffer.from(key).toString('base64url')));
  expect(Object.keys(offer).sort()).toEqual(['hash','matrix','room']);
  await expect(pairCode(origin,key.slice(1))).rejects.toThrow();
});
