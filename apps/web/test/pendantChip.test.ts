import { afterEach, expect, it, vi } from 'vitest';
import { PendantChip } from '../src/pendant/PendantChip.tsx';
import { PairChipV2 } from '../src/pendant/PairChipV2.tsx';
import { pairOnce } from '../src/pendant/pairPage.ts';
import type { PairState } from '../src/pendant/pcPairing.ts';
import { h } from 'preact';
import { PairPopover } from '../src/pendant/PairPopover.tsx';
import { qr } from '../src/qr/matrix.ts';
import { all, root, text } from './tree.ts';

let dismiss: () => void;
vi.mock('../src/workspace/dialogs/useDialogDismiss.ts', () => ({
  useDialogDismiss(close: () => void) { dismiss = close; return { ref: null }; },
}));

const slots: unknown[] = [];
let index = 0;
let change: (state: PairState) => void;
const stop = vi.fn();
const cleanup: (() => void)[] = [];
vi.mock('../src/pendant/pcPairing.ts', () => ({
  startPairing(options: { change: typeof change }) {
    change = options.change;
    change({ phase: 'opening' });
    return stop;
  },
}));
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

function render() {
  index = 0;
  cleanup.splice(1).forEach(fn => fn());
  const el = root(h(PendantChip, { subject: 'tester', subscribe: () => () => {}, read: () => {
    throw new Error('Unexpected read');
  } }));
  const buttons = all(el, e => e.tag === 'button');
  return {
    labels: buttons.map(text),
    click(i = 0) { (buttons[i]?.props.onClick as () => void)(); },
  };
}

it('dismisses a pending scan, preserves a connected link and offers a fresh retry', () => {
  vi.stubGlobal('document', new EventTarget());
  vi.stubGlobal('Node', EventTarget);
  expect(render().labels).toEqual(['Pair pendant']);
  render().click();
  expect(render().labels).toEqual(['Pairing…', 'Cancel']);
  dismiss();
  expect(render().labels).toEqual(['Pair pendant']);
  render().click();
  change({ phase: 'pairing' });
  render().click(1);
  expect(render().labels).toEqual(['Pair pendant']);
  render().click();
  change({ phase: 'connected', refused: false });
  expect(render().labels).toEqual(['Pendant connected']);
  render().click();
  change({ phase: 'connected', refused: true });
  expect(render().labels).toEqual(['Pendant connected', 'Disconnect pendant']);
  const calls = stop.mock.calls.length;
  dismiss();
  expect(stop).toHaveBeenCalledTimes(calls);
  expect(render().labels).toEqual(['Pendant connected']);
  render().click();
  change({ phase: 'disconnected' });
  expect(render().labels).toEqual(['Pendant disconnected', 'Pair pendant']);
  render().click();
  render().click();
  render().click(1);
  expect(render().labels).toEqual(['Pairing…', 'Cancel']);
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
  expect(buttons()[0]!.props['aria-label']).toBe('Pair a pendant');
  click(0);
  deliver({phase:'pairing'});
  deliver({phase:'compare',kind:3,code:'012345'});
  expect(buttons().map(text)).toEqual(['Pair a pendant','No','Yes','Cancel']);
  click(yes?2:1);
  expect(worker.postMessage).toHaveBeenLastCalledWith({ticket:1,answer:yes});
  deliver(yes?{phase:'saved',names:['Run app on Android']}:{phase:'notSaved'});
  expect(buttons().map(text)).toEqual(['Pair a pendant',yes?'×':'Close']);
  expect(worker.terminate).toHaveBeenCalledOnce();
  click(1);
  window.dispatchEvent(new Event('pagehide'));
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(buttons()).toHaveLength(1);
});

it('renders modules only and preserves a four-module quiet zone', () => {
  const url = 'https://staging.run.synthetos.com/p/#' + 'A'.repeat(43);
  const panel = root(h(PairPopover, {
    state: { phase: 'qr', matrix: qr(url), seconds: 119, refused: false },
    act() {},
  }));
  expect(JSON.stringify(panel)).not.toContain(url.split('#')[1]);
  expect(text(panel)).toContain('Scan to watch');
  expect(text(panel)).toContain('119 s');
  expect(panel.props.role).toBe('dialog');
  expect(all(panel, el => el.tag === 'svg')[0]?.props.viewBox).toBe('0 0 81 81');
  expect(all(panel, el => el.tag === 'circle')).toHaveLength(1);
  expect(all(panel, el => el.tag === 'button').map(text)).toEqual(['Cancel']);
});

it('offers only disconnect after pairing and no control even on refusal', () => {
  const panel = root(h(PairPopover, { state: { phase: 'connected', refused: true }, act() {} }));
  expect(text(panel)).toContain('Pendant already paired');
  expect(all(panel, el => el.tag === 'button').map(text)).toEqual(['Disconnect pendant']);
  expect(all(panel, el => el.tag === 'svg')).toHaveLength(0);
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
