import { expect,it,vi } from 'vitest';
import { h } from 'preact';
import { render } from 'preact-render-to-string';
import { PairPopover } from '../src/pendant/PairPopover.tsx';
import { browserPairs } from '../src/cloud/pendantV2/browserPairs.ts';
import { generate } from '../src/cloud/pendantV2/crypto.ts';

it.each([3,2,1])('asks for six digits without showing the answer (%i attempts)',left=>{
  const html=render(h(PairPopover,{state:{phase:'digits',left,seconds:45,answer:vi.fn()},act:vi.fn()}));
  for(const value of ['inputmode="numeric"','Ends in 0:45','>Cancel<','>Pair phone<',
    left===3?'Enter the six digits shown on your phone.':left===2?'2 tries left':'1 try left']){
    expect(html).toContain(value);
  }
  expect(html).not.toContain('Run app on');
  expect(html).not.toContain('Pairing code');
});

it('uses the named account partition and waits for the transaction even after a successful put',async()=>{
  const row={local:await generate(),revision:1,peers:[]};
  const put=vi.fn();
  let revision=0;
  let abort=false;
  const tx={abort:()=>tx.onabort(),onabort:()=>{},oncomplete:()=>{},objectStore:()=>({
    put,get:()=>{const get={result:{revision},onsuccess:()=>{}};
      queueMicrotask(()=>{get.onsuccess();if(abort) tx.onabort();else tx.oncomplete();});
      return get;
    },
  })};
  const db={transaction:()=>tx,close:vi.fn()};
  const store=browserPairs({open:()=>{
    const req={result:db,onsuccess:()=>{}};
    queueMicrotask(()=>req.onsuccess());
    return req;
  }} as unknown as IDBFactory);
  const scope={partition:'pendant:local',side:'pc'} as const;
  abort=true;
  await expect(store.commit(scope,row)).rejects.toThrow();
  expect(put).toHaveBeenCalledWith(row,['pendant:local','pc']);
  abort=false;
  revision=1;
  await expect(store.commit(scope,row)).rejects.toThrow();
  expect(put).toHaveBeenCalledOnce();
  await store.commit(scope,{...row,revision:2});
  expect(put).toHaveBeenCalledTimes(2);
  expect(db.close).toHaveBeenCalledTimes(3);
});

it('shows four places, dates for duplicate names, and no spare when a pairing is pending',()=>{
  const peer={name:'Pixel 5',createdAt:Date.now(),lastUsedAt:Date.now()};
  const view=(n:number,full=false)=>render(h(PairPopover,{act:vi.fn(),state:{
    phase:'list',rows:Array.from({length:n},()=>peer),full,select:vi.fn()}}));
  expect(view(0).match(/pair-space/g)).toHaveLength(4);
  expect(view(0)).toContain('>Pair a phone<');
  expect(view(2).match(/<small>Paired /g)).toHaveLength(2);
  expect(view(2).match(/<\/small><small>Last used /g)).toHaveLength(2);
  expect(view(3,true)).not.toContain('pair-space');
});

it('centres the busy dial without the scan illustration while pairing',()=>{
  const html=render(h(PairPopover,{state:{phase:'pairing'},act:vi.fn()}));
  expect(html).toContain('class="pair-stack"');
  expect(html).toContain('class="dial-busy"');
  expect(html).toContain('Pairing…');
  expect(html).not.toContain('pair-scan');
});
