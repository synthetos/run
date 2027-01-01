import {expect,it,vi} from 'vitest';
import {admission} from '../src/pendant-worker/admission.ts';

it('ignores an older left notice and rejects an outstanding confirmation on retirement',async()=>{
  const retire:()=>void=vi.fn(()=>gate.clear());
  const gate=admission(retire);
  const send=vi.fn();
  gate.message('candidate:one',send);
  const old=expect(gate.confirm()).rejects.toThrow('Candidate retired');
  gate.message('left:one',send);
  await old;
  gate.message('candidate:two',send);
  gate.message('left:one',send);
  expect(retire).toHaveBeenCalledOnce();
  const current=gate.confirm();
  expect(send.mock.calls).toEqual([['confirm:one'],['confirm:two']]);
  gate.joined();
  await expect(current).resolves.toBeUndefined();
});
