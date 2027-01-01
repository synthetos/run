import {expect,it} from 'vitest';
import {generate} from '../src/cloud/pendantV2/crypto.ts';
import {start} from '../src/cloud/pendantV2/noise.ts';
import {modelName} from '../src/pendant-worker/modelName.ts';

const encode=(s:string)=>new TextEncoder().encode(s);
it.each(['','A','X'.repeat(48),'X'.repeat(49),'Pixel 5',' Pixel 5 ','é'.repeat(25),'a\u200bb','a\u202eb','a\n','a\u0001','a\u2028b','\ufeffA'])('limits the model field by bytes and refuses hidden characters: %j',model=>{
  const ok=['A','X'.repeat(48),'Pixel 5',' Pixel 5 '].includes(model);
  expect(modelName(3,encode(model))).toBe(ok?model.trim():'Android phone');
  expect(modelName(2,encode(model))).toBe('iPhone');
});
it('refuses invalid UTF-8',()=>expect(modelName(3,new Uint8Array([255]))).toBe('Android phone'));

it.each([0,7,48,49])('authenticates the optional model only in the local second flight (%i bytes)',async n=>{
  const options={room:'A'.repeat(22),mode:'pair' as const,psk:new Uint8Array(32),computerApproved:true};
  const pc=await start({...options,pc:true,local:await generate()});
  const phone=await start({...options,pc:false,local:await generate()});
  await phone.read(await pc.write(new Uint8Array([2,2,0,0,0,0,0,0])));
  const body=new Uint8Array(40+n);
  body.set([2,3]);
  body.fill(65,40);
  expect(await pc.read(await phone.write(body))).toEqual(body);
  await phone.read(await pc.write(new Uint8Array(32)));
  expect((await pc.finish()).h).toEqual((await phone.finish()).h);
});

it('a login-mode exchange still requires exactly 40 bytes',async()=>{
  const opts={room:'A'.repeat(22),mode:'pair' as const,psk:new Uint8Array(32)};
  const pc=await start({...opts,pc:true,local:await generate()});
  const mobile=await start({...opts,pc:false,local:await generate(),computerApproved:true});
  await mobile.read(await pc.write(new Uint8Array([2,2,0,0,0,0,0,0])));
  const body=new Uint8Array(41);
  body.set([2,3]);
  await expect(pc.read(await mobile.write(body))).rejects.toThrow();
});
