import {readFileSync} from 'node:fs';
import {h} from 'preact';
import {afterEach,expect,it,vi} from 'vitest';
import {signal} from '@preact/signals';
import {renderToString} from 'preact-render-to-string';
import {accountIdentity} from '../src/live/account.ts';
import {pairingSpawner} from '../src/pendant-worker/spawn.ts';
import {pendantSlot} from '../src/workspace/pendantSlot.ts';
import {PairChipV2} from '../src/pendant/PairChipV2.tsx';
import {PairPopover} from '../src/pendant/PairPopover.tsx';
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

it.each([
  ['a machine on this page',{},true],
  ['a page that is not live',{live:false},false],
  ['no machine of its own',{own:[]},false],
  ['two machines',{own:['one','two']},false],
  ['a page that only watches',{observer:true},false],
  ['a machine that is not connected',{base:'NOT_CONNECTED'},false],
  ['nothing reported yet',{message:null},false],
] as const)('tells the dialog about %s',(_name,change,connected)=>{
  vi.stubGlobal('location',{hostname:'staging.run.synthetos.com'});
  accountIdentity.value={subject:'one',display:'One',canConnect:true,pendantV2:true} as NonNullable<typeof accountIdentity.value>;
  const at={live:true,own:['one'] as readonly string[],observer:false,base:'IDLE_HOMED',...change};
  const message='message' in at?null:{observer:at.observer,snapshot:{base:at.base}};
  expect(pendantSlot({
    model:{live:signal({message})},liveTab:signal(at.live),role:signal({own:at.own}),stopsOnly:false,pairTicket:vi.fn(),
  } as unknown as Parameters<typeof pendantSlot>[0])).toMatchObject({type:PairChipV2,props:{subject:'one',connected,available:false}});
  const saved=renderToString(h(PairPopover,{state:{phase:'saved',names:['Run app on iPhone']},act:vi.fn(),connected}));
  expect(saved.includes('Your phone now shows this machine.')).toBe(connected);
  expect(saved.includes('Connect your machine here.')).toBe(!connected);
});

it('keeps the main button blue under the pointer, where the shared hover rule would clear it',()=>{
  const css=(path:string)=>readFileSync(new URL('../src/'+path,import.meta.url),'utf8');
  // The shared rule counts one element and two class-level parts; the dialog's own must count more.
  expect(css('styles/workspace.css')).toMatch(/^button:hover:not\(:disabled, :where\(/m);
  expect(css('pendant/pairing.css')).toMatch(
    /^\.pendant-panel button\.pair-main:hover \{[^}]*background: var\(--blue\);[^}]*color: var\(--on-blue\);/m);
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
  expect(reserved).toContain('aria-label="Pair a phone"');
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

it('labels only the confirmed phone, even with two identical names and a reordered list',()=>{
  const rows=['b','a'].map(phone=>({phone,name:'iPhone',lastUsedAt:1}));
  const list=(owner:string|null)=>renderToString(h(PairPopover,{
    owner,act:vi.fn(),state:{phase:'list',rows,full:false,select:vi.fn()},
  }));
  const controlled=()=>list('a').split('</li>').filter(row=>row.includes('>Remove</button>'))
    .map(row=>row.includes('In control'));
  for(const owner of [null,'missing','']){
    expect(list(owner)).not.toContain('In control');
    expect(list(owner).match(/>Watch</g)).toHaveLength(2);
  }
  expect(controlled()).toEqual([false,true]);
  rows.reverse();
  expect(controlled()).toEqual([true,false]);
  expect(list('a')).not.toContain('phone="a"');
});

it('keeps the Phones action while indicating the confirmed holder',()=>{
  const chip=(owner?:string|null)=>renderToString(h(PairChipV2,{subject:'one',pair:vi.fn(),owner}));
  expect(chip()).not.toContain('data-control');
  expect(chip(null)).toContain('data-control="watch"');
  expect(chip('a')).toContain('data-control="held"');
  expect(chip('a')).toContain('aria-label="A phone has control."');
  expect(chip('a')).toContain('>A phone has control.</span>');
  expect(chip('a')).toContain('aria-expanded="false"');
});
