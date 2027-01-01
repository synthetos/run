import {expect,it,vi} from 'vitest';
import {h} from 'preact';
import {render} from 'preact-render-to-string';
import {PairPopover} from '../src/pendant/PairPopover.tsx';
import {pairAccount,livePage,pairOnce} from '../src/pendant/pairPage.ts';

const staging='staging.run.synthetos.com';
it('restarts a failed worker with backoff and cancels restart on shutdown',()=>{
  vi.useFakeTimers();
  try{
    const spawn=vi.fn(()=>({postMessage:vi.fn(),terminate:vi.fn()}) as unknown as Worker);
    const host=livePage('a',spawn);
    spawn.mock.results[0]!.value.onerror(new Event('error'));
    vi.advanceTimersByTime(999);
    expect(spawn).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1);
    expect(spawn).toHaveBeenCalledTimes(2);
    spawn.mock.results[1]!.value.onmessage(new MessageEvent('message',{data:{restart:true}}));
    vi.advanceTimersByTime(1999);
    expect(spawn).toHaveBeenCalledTimes(2);
    host.close();
    expect(vi.getTimerCount()).toBe(0);
  }finally{vi.useRealTimers();}
});
const grant={subject:'a',canConnect:true,pendantV2:true as const};
it('permits account pairing on staging before a board connects',()=>{
  expect(pairAccount(staging,null)).toBeNull();
  expect(pairAccount(staging,grant)).toBe('a');
  expect(pairAccount('run.synthetos.com',grant)).toBeNull();
  expect(pairAccount(staging,{...grant,canConnect:false})).toBeNull();
  expect(pairAccount(staging,{subject:'a',canConnect:true})).toBeNull();
});
it.each(['elsewhere','notSaved','full'] as const)('offers Close after %s',phase=>{
  const html=render(h(PairPopover,{state:{phase},act:vi.fn()}));
  expect(html).toContain('>Close<');
  expect(html).not.toContain('Cancel');
});

it('uses the approved PC words for the app',()=>{
  const state={phase:'qr' as const,matrix:[[true]],seconds:100};
  const act=vi.fn();
  const markup=render(h(PairPopover,{state,act}));
  expect(markup).toContain('Pair a phone');
  expect(markup).toContain('Open Run Pendant on your phone and tap Scan.');
  expect(markup).not.toContain('Scan to watch');
});
it('offers Remove by last use, keeps pairing closed when full, and ignores a stale selection',()=>{
  const worker={postMessage:vi.fn(),terminate:vi.fn()} as unknown as Worker;
  const change=vi.fn();
  const close=pairOnce('a',()=>worker,change);
  const data={phase:'list',rows:[{name:'Run app on iPhone',lastUsedAt:1000}],full:true,ticket:1,revision:1};
  worker.onmessage!(new MessageEvent('message',{data}));
  const state=change.mock.calls.at(-1)![0];
  const markup=render(h(PairPopover,{state,act:close}));
  for(const word of ['Phones','Last used','Remove a phone first.','>Remove<','>Close<']) expect(markup).toContain(word);
  expect(markup).toContain('Remove iPhone');
  expect(markup).not.toContain('Run app on');
  const saved=render(h(PairPopover,{state:{phase:'saved',names:['Run app on Android']},act:vi.fn()}));
  expect(saved).toContain('Paired with Android phone');
  expect(markup).not.toContain('Pair a phone');
  expect(worker.postMessage).toHaveBeenCalledTimes(2);
  state.select(0);
  state.select(0);
  expect(worker.postMessage).toHaveBeenCalledTimes(3);
  expect(worker.postMessage).toHaveBeenLastCalledWith({ticket:1,revision:1,index:0});
  close();
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it('retires the QR, accepts one answer and ignores events after dismissal',()=>{
  vi.useFakeTimers();
  try{
    const postMessage=vi.fn(),terminate=vi.fn(),change=vi.fn();
    const worker={postMessage,terminate} as unknown as Worker;
    const host=livePage('a',()=>worker);
    expect(postMessage).toHaveBeenCalledWith({subject:'a'});
    const cancel=host.pair(change);
    const deliver=(event:MessageEvent)=>worker.onmessage!(new MessageEvent('message',{data:{...event.data,ticket:1}}));
    deliver(new MessageEvent('message',{data:{phase:'qr',matrix:[[true]]}}));
    vi.advanceTimersByTime(1000);
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({phase:'qr',seconds:119}));
    deliver(new MessageEvent('message',{data:{phase:'pairing'}}));
    deliver(new MessageEvent('message',{data:{phase:'digits',left:3}}));
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({left:3,seconds:60}));
    const answer=change.mock.calls.at(-1)![0].answer;
    answer('001234');answer('000000');
    expect(postMessage.mock.calls.slice(1)).toEqual([[{ticket:1,start:true}],[{ticket:1,digits:'001234'}]]);
    cancel();
    change.mockClear();
    expect(terminate).not.toHaveBeenCalled();
    host.pair(change);
    change.mockClear();
    deliver(new MessageEvent('message',{data:{phase:'saved',names:['one']}}));
    vi.advanceTimersByTime(130000);
    expect(change).not.toHaveBeenCalled();
    host.close();
    host.close();
    expect(terminate).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  }finally{vi.useRealTimers();}
});

it('starts backoff at one second again after a successful restore',()=>{
  vi.useFakeTimers();
  const spawn=vi.fn(()=>({postMessage:vi.fn()}) as unknown as Worker);
  try{
    spawn.mockImplementationOnce(()=>{throw new Error('offline');});
    const page=livePage('a',spawn);
    vi.advanceTimersByTime(1000);
    const w=spawn.mock.results.at(-1)!.value;
    w.terminate=vi.fn();
    w.onmessage({data:{ready:true}});
    w.onmessage({data:{restart:true}});
    vi.advanceTimersByTime(1000);
    expect(spawn).toHaveBeenCalledTimes(3);
    spawn.mock.results.at(-1)!.value.terminate=vi.fn();
    page.close();
  }finally{vi.useRealTimers();}
});

it('retries a busy pairing from the second tab without a reload',()=>{
  let locked=false;
  const spawn=vi.fn(()=>{
    const acquired=!locked;
    locked=true;
    const w={
      onmessage:(_event:MessageEvent)=>{},
      postMessage(data:{start?:boolean;ticket:number}){
        if(data.start) w.onmessage(new MessageEvent('message',{data:{
          ticket:data.ticket,phase:acquired?'qr':'elsewhere',matrix:[[true]],
        }}));
      },
      terminate(){if(acquired) locked=false;},
    };
    return w as unknown as Worker;
  });
  const a=vi.fn(),b=vi.fn();
  const closeA=pairOnce('a',spawn,a);
  expect(a).toHaveBeenLastCalledWith(expect.objectContaining({phase:'qr'}));
  pairOnce('a',spawn,b)();
  expect(b).toHaveBeenLastCalledWith(expect.objectContaining({phase:'elsewhere'}));
  expect(locked).toBe(true);
  closeA();
  expect(locked).toBe(false);
  const closeB=pairOnce('a',spawn,b);
  expect(b).toHaveBeenLastCalledWith(expect.objectContaining({phase:'qr'}));
  closeB();
  expect(locked).toBe(false);
});
it('separates a timed out code from a local refusal and a failed save',()=>{
  vi.useFakeTimers();
  try{
    const worker={postMessage:vi.fn(),terminate:vi.fn()} as unknown as Worker;
    const change=vi.fn();
    pairOnce('a',()=>worker,change);
    worker.onmessage!(new MessageEvent('message',{data:{ticket:1,phase:'qr',matrix:[[false]]}}));
    vi.advanceTimersByTime(120000);
    expect(change).toHaveBeenLastCalledWith({phase:'expired'});
    expect(worker.terminate).toHaveBeenCalledOnce();
    for(const phase of ['wrong','twice','expired','notSaved'] as const){
      const html=render(h(PairPopover,{state:{phase},act:vi.fn()}));
      expect(html).toContain('New code');
      expect(html.includes('same account')).toBe(false);
      expect(html.includes('This code ran out.')).toBe(phase==='expired');
      expect(html.includes('Wrong number three times.')).toBe(phase==='wrong');
      expect(html.includes('This code was scanned twice.')).toBe(phase==='twice');
    }
  }finally{vi.useRealTimers();}
});

it('offers installation help in a fresh tab only when a store is ready',()=>{
  for(const available of [true,false]){
    const html=render(h(PairPopover,{state:{phase:'opening'},act:vi.fn(),available}));
    expect(html.includes('How to get Run Pendant')).toBe(available);
    if(available) expect(html).toContain('href="/p/" target="_blank" rel="noopener noreferrer"');
  }
});
