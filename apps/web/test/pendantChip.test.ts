import { afterEach, expect, it, vi } from 'vitest';
import { PairChipV2 } from '../src/pendant/PairChipV2.tsx';
import { pairOnce } from '../src/pendant/pairPage.ts';
import { h } from 'preact';
import { PairPopover } from '../src/pendant/PairPopover.tsx';
import { qr } from '../src/qr/matrix.ts';
import { all, root, text } from './tree.ts';

vi.mock('../src/workspace/dialogs/useDialogDismiss.ts', () => ({
  useDialogDismiss() { return { ref: null }; },
}));

const slots: unknown[] = [];
let index = 0;
const cleanup: (() => void)[] = [];
vi.mock('preact/hooks', () => ({
  useLayoutEffect(effect:()=>()=>void){if(!cleanup.length) cleanup.push(effect());},
  useState(value: unknown) {
    const i = index++;
    if (i >= slots.length) slots.push(value);
    return [slots[i], (next: unknown) => { slots[i] = next; }];
  },
  useRef() { return slots[index++] ??= { current: null }; },
  useEffect(effect: () => (() => void) | undefined, deps: unknown[]) {
    if (!deps.length && cleanup.length) return;
    const dispose = effect();
    if (dispose) cleanup.push(dispose);
  },
}));
afterEach(() => {
  cleanup.splice(0).forEach(fn => fn());
  slots.length = 0;
  vi.unstubAllGlobals();
});

it.each([true,false])('releases the v2 worker as soon as answer %s finishes',yes=>{
  vi.stubGlobal('window',new EventTarget());
  const worker={postMessage:vi.fn(),terminate:vi.fn()} as unknown as Worker;
  const buttons=()=>{
    index=0;
    return all(root(h(PairChipV2,{subject:'a',pair:(id,change)=>pairOnce(id,()=>worker,change)})),e=>e.tag==='button');
  };
  const click=(n:number)=>(buttons()[n]!.props.onClick as ()=>void)();
  const deliver=(data:object)=>worker.onmessage!(new MessageEvent('message',{data:{...data,ticket:1}}));
  expect(buttons()[0]!.props['aria-label']).toBe('Pair a phone');
  click(0);
  deliver({phase:'pairing'});
  deliver({phase:'compare',kind:3,code:'012345'});
  expect(buttons().map(text)).toEqual(['Pair a phone','No','Yes']);
  click(yes?2:1);
  expect(worker.postMessage).toHaveBeenLastCalledWith({ticket:1,answer:yes});
  deliver(yes?{phase:'saved',names:['Run app on Android']}:{phase:'notSaved'});
  expect(buttons().map(text)).toEqual(yes?['Phones','Close']:['Pair a phone','Close','New code']);
  expect(worker.terminate).toHaveBeenCalledOnce();
  click(1);
  expect(buttons()).toHaveLength(1);
  window.dispatchEvent(new Event('pagehide'));
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(buttons()).toHaveLength(1);
});

it.each([true,false])('hands the store setting %s to the dialog',available=>{
  vi.stubGlobal('window',new EventTarget());
  index=0;
  slots.push({phase:'opening'});
  const links=all(root(h(PairChipV2,{subject:'a',pair:vi.fn(),available})),e=>e.tag==='a');
  expect(links.map(text)).toEqual(available?['How to get Run Pendant']:[]);
});

it('opens once on a tab request and never replaces a live dialog',()=>{
  vi.stubGlobal('window',new EventTarget());
  const start=vi.fn(()=>vi.fn());
  let ask!:()=>void;
  const pair=Object.assign(start,{listen:(_id:string,open:()=>void)=>{
    ask=open;
    return ()=>{};
  }});
  index=0;
  root(h(PairChipV2,{subject:'a',pair}));
  ask();
  ask();
  expect(start).toHaveBeenCalledOnce();
  expect(start.mock.results[0]!.value).not.toHaveBeenCalled();
});

it('renders modules only and preserves a four-module quiet zone', () => {
  const url = 'https://staging.run.synthetos.com/p/#2.' + 'A'.repeat(43);
  const panel = root(h(PairPopover, {
    state: { phase: 'qr', matrix: qr(url), seconds: 119 },
    act() {},
  }));
  expect(JSON.stringify(panel)).not.toContain(url.split('#')[1]);
  expect(text(panel)).toContain('Open Run Pendant on your phone and tap Scan.');
  expect(text(panel)).toContain('Ends in 1:59');
  expect(panel.props.role).toBe('dialog');
  expect(all(panel, el => el.props.role === 'img')[0]?.props.viewBox).toBe('0 0 81 81');
  expect(all(panel, el => el.props.viewBox === '0 0 81 81')).toHaveLength(1);
  expect(all(panel, el => el.tag === 'button').map(text)).toEqual(['Cancel']);
});

it('opens the staging QR with no board and keeps it across board changes',async()=>{
  const {pendantSlot}=await import('../src/workspace/pendantSlot.ts');
  const {accountIdentity}=await import('../src/live/account.ts');
  vi.stubGlobal('window',new EventTarget());
  vi.stubGlobal('location',new URL('https://staging.run.synthetos.com'));
  const worker={postMessage:vi.fn(),terminate:vi.fn()} as unknown as Worker;
  const spawnPair=vi.fn(()=>worker);
  const previous=accountIdentity.value;
  accountIdentity.value={subject:'a',canConnect:true,pendantV2:true} as typeof previous;
  const pair:import('../src/pendant/pairPage.ts').PairTicket=(id,change)=>pairOnce(id,spawnPair,change);
  function draw(live:boolean){
    index=0;
    return root(pendantSlot({model:{live:{value:{message:live?{observer:false}:null}}},
      role:{value:{own:live?['board']:[]}},liveTab:{value:live},stopsOnly:false,pairTicket:pair
    } as unknown as Parameters<typeof pendantSlot>[0]));
  }
  try{
    const button=all(draw(false),el=>el.tag==='button')[0]!;
    expect(button.props.disabled).toBeFalsy();
    expect(spawnPair).not.toHaveBeenCalled();
    (button.props.onClick as ()=>void)();
    expect(worker.postMessage).toHaveBeenLastCalledWith({ticket:1,start:true});
    worker.onmessage!(new MessageEvent('message',{data:{ticket:1,phase:'qr',matrix:[[true]]}}));
    for(const live of [false,true,false]){
      expect(all(draw(live),el=>el.props.role==='img')).toHaveLength(1);
    }
    expect(spawnPair).toHaveBeenCalledOnce();
    expect(worker.terminate).not.toHaveBeenCalled();
  }finally{accountIdentity.value=previous;}
});
