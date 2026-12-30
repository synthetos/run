import { expect,it,vi } from 'vitest';
import { h } from 'preact';
import { render } from 'preact-render-to-string';
import { PairPopover } from '../src/pendant/PairPopover.tsx';
import { browserPairs } from '../src/cloud/pendantV2/browserPairs.ts';
import { generate } from '../src/cloud/pendantV2/crypto.ts';

it.each([2,3] as const)('replaces the QR with the comparison for kind %i',kind=>{
  const html=render(h(PairPopover,{state:{phase:'compare',kind,code:'012345',answer:vi.fn()},act:vi.fn()}));
  const name=kind===2?'iPhone':'Android phone';
  for(const value of ['012 345',name,'Do both screens show this number?','>Yes<','>No<']){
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
