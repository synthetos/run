import {expect,it,vi} from 'vitest';
import {Sender,counterOf} from '../src/frames.ts';
import {frameLimit} from '../src/frameLimit.ts';

// Shorten the session in this module only. The sender has no caller-settable counter.
vi.mock('../src/frameLimit.ts',()=>({frameLimit:2}));
it('ends once at the exclusive limit, without another seal or a wrapped nonce',async()=>{
  const actual=await vi.importActual<typeof import('../src/frameLimit.ts')>('../src/frameLimit.ts');
  expect(actual.frameLimit).toBe(2**32);
  const ends:string[]=[],used:number[]=[];
  const tx=new Sender(async(iv,_,data)=>{
    used.push(iv[11]!);
    return new Uint8Array(data.length+16);
  },reason=>ends.push(reason));
  const send=()=>tx.send({from:'phone',channel:'rt',axes:7,features:0},
    [{id:1,probe:1,tickSeq:1,challenge:[0,1]}]);
  for(let i=0;i<frameLimit;i++){
    const frame=await send();
    expect(typeof frame!=='string' && counterOf(frame)).toBe(i);
  }
  expect(await send()).toBe('RekeyRequired');
  expect(await send()).toBe('RekeyRequired');
  expect(ends).toEqual(['RekeyRequired']);
  expect(used).toEqual([0,1]);
});
