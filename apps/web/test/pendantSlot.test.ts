import {afterEach,expect,it,vi} from 'vitest';
import {signal} from '@preact/signals';
import {renderToString} from 'preact-render-to-string';
import {accountIdentity} from '../src/live/account.ts';
import {pairingSpawner} from '../src/pendant-worker/spawn.ts';
import {pendantSlot} from '../src/workspace/pendantSlot.ts';
import {PairChipV2} from '../src/pendant/PairChipV2.tsx';
import type {RunTrustedTypes} from '../src/security/tt.ts';

afterEach(()=>{
  accountIdentity.value=null;
  vi.unstubAllGlobals();
});
it('only starts the worker through the trusted script policy',()=>{
  expect(pairingSpawner(null)).toBeNull();
  const workerScriptUrl=vi.fn(()=>'/trusted');
  const worker=vi.fn(function(){});
  vi.stubGlobal('Worker',worker);
  pairingSpawner({workerScriptUrl} as unknown as RunTrustedTypes)!();
  expect(workerScriptUrl).toHaveBeenCalledOnce();
  expect(worker).toHaveBeenCalledWith('/trusted',{type:'module',name:'pendant-pair'});
});

it('shows v2 only on staging even without LIVE or an owned port and ignores a legacy grant',()=>{
  vi.stubGlobal('location',{hostname:'staging.run.synthetos.com'});
  const live=signal({message:{observer:false}});
  const liveTab=signal(true);
  const role=signal({own:['one']});
  const slot=()=>pendantSlot({
    model:{live},liveTab,role,stopsOnly:false,pairTicket:vi.fn(),
  } as unknown as Parameters<typeof pendantSlot>[0]);
  const account={subject:'one',display:'One',canConnect:true};
  accountIdentity.value={...account,pendantV2:true} as NonNullable<typeof accountIdentity.value>;
  expect(slot()).toMatchObject({type:PairChipV2});
  liveTab.value=false;
  expect(slot()).toMatchObject({type:PairChipV2});
  role.value={own:[]};
  expect(slot()).toMatchObject({type:PairChipV2});
  liveTab.value=true;
  expect(slot()).toMatchObject({type:PairChipV2});
  const reserved=renderToString(slot() as Parameters<typeof renderToString>[0]);
  expect(reserved).toContain('aria-label="Pair a pendant"');
  expect(reserved).not.toContain('disabled');
  expect(reserved).toContain('class="pendant-chip"');
  expect(reserved).toContain('class="pair-icon"');
  vi.stubGlobal('location',{hostname:'run.synthetos.com'});
  expect(slot()).toBeNull();
  vi.stubGlobal('location',{hostname:'staging.run.synthetos.com'});
  accountIdentity.value={...account,pendant:true} as NonNullable<typeof accountIdentity.value>;
  expect(slot()).toBeNull();
  accountIdentity.value=account as NonNullable<typeof accountIdentity.value>;
  expect(slot()).toBeNull();
});
