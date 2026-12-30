import { it, expect } from 'vitest';
import { digest, hkdf, generate, agree, aes } from '../src/cloud/pendantV2/crypto.ts';
import vectors from '../../../packages/pendant-wire/test/fixtures/crypto.json' with { type:'json' };
const hex = (s:string) => Uint8Array.from(Buffer.from(s,'hex'));
const b64 = (s:string) => Buffer.from(s,'hex').toString('base64url');
const {sha,mac,hk,ec}=vectors;
it('SHA256, RFC 4231 and RFC 5869 case 1', async () => {
  expect(await digest(hex(sha.input))).toEqual(hex(sha.out));
  const algo = { name: 'HMAC', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('raw', hex(mac.key), algo, false, ['sign']);
  expect(new Uint8Array(await crypto.subtle.sign(algo, key, hex(mac.input)))).toEqual(hex(mac.out));
  expect(await hkdf(hex(hk.key),hex(hk.salt),hex(hk.info),42)).toEqual(hex(hk.out));
  expect((await generate()).pub).not.toEqual((await generate()).pub);
});
for(const v of vectors.gcm) it(v.source,async()=>{
  const key=await aes(hex(v.key));
  const iv=hex(v.iv);
  const aad=hex(v.aad);
  expect(await key.seal(iv,aad,hex(v.input))).toEqual(hex(v.out));
  expect(await key.open(iv,aad,hex(v.out))).toEqual(hex(v.input));
  await expect(key.open(iv,new Uint8Array([...aad,0]),hex(v.out))).rejects.toMatchObject({name:'OperationError'});
  await expect(key.open(new Uint8Array(),aad,hex(v.out))).rejects.toThrow(RangeError);
  await expect(aes(iv)).rejects.toThrow(RangeError);
});
it(ec.source, async () => {
  const key = await crypto.subtle.importKey('jwk',{kty:'EC',crv:'P-256',x:b64(ec.x),y:b64(ec.y),d:b64(ec.d)},
    {name:'ECDH',namedCurve:'P-256'},false,['deriveBits']);
  expect(await agree(key,hex(ec.peer))).toEqual(hex(ec.out));
  const a = await generate();
  const b = await generate();
  expect(a.key.extractable).toBe(false);
  expect(await agree(a.key,b.pub)).toEqual(await agree(b.key,a.pub));
  await expect(agree(key,hex(ec.invalid))).rejects.toMatchObject({name:'DataError'});
  for (const p of [new Uint8Array(65),hex('04')]) await expect(agree(a.key,p)).rejects.toThrow(RangeError);
});
