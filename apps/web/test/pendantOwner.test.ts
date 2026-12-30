import {signal} from '@preact/signals';
import {afterEach,expect,it,vi} from 'vitest';
import {accountIdentity} from '../src/live/account.ts';
import {mountPendant} from '../src/live/pendantOwner.ts';

function account(subject:string){
  return {subject,canConnect:true,pendantV2:true} as NonNullable<typeof accountIdentity.value>;
}
afterEach(()=>{accountIdentity.value=null;vi.unstubAllGlobals();});

it('owns one host even without a chip and cancels tickets on account, LIVE and page changes',()=>{
  vi.stubGlobal('location',new URL('https://staging.run.synthetos.com'));
  vi.stubGlobal('window',new EventTarget());
  const live=signal(false);
  const workers:{postMessage:ReturnType<typeof vi.fn>;terminate:ReturnType<typeof vi.fn>}[]=[];
  const page=mountPendant(live,()=>{
    const w={postMessage:vi.fn(),terminate:vi.fn()};
    workers.push(w);
    return w as unknown as Worker;
  })!;
  accountIdentity.value=account('a');
  expect(workers).toHaveLength(0);
  live.value=true;
  expect(workers).toHaveLength(1);
  page('a',vi.fn())();
  accountIdentity.value=account('a');
  expect(workers[0]!.terminate).not.toHaveBeenCalled();
  let subject='a';
  for(const transition of ['change','signout','disconnect','hide']){
    const old=workers.at(-1)!;
    page(subject,vi.fn());
    if(transition==='change') accountIdentity.value=account(subject='b');
    if(transition==='signout') accountIdentity.value=null;
    if(transition==='disconnect') live.value=false;
    if(transition==='hide') window.dispatchEvent(new Event('pagehide'));
    expect(old.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({cancel:true}));
    expect(old.terminate).toHaveBeenCalledOnce();
    const stale=vi.fn();
    page('a',stale);
    expect(stale).toHaveBeenCalledWith({phase:'notSaved'});
    accountIdentity.value=account(subject);
    live.value=true;
    window.dispatchEvent(new Event('pageshow'));
    expect(workers.at(-1)!.postMessage).toHaveBeenCalledWith({subject});
  }
  expect(workers).toHaveLength(5);
  page.dispose();
  expect(workers.at(-1)!.terminate).toHaveBeenCalledOnce();
});

it('pairs without a board but only a LIVE owner gets a watch worker',()=>{
  vi.stubGlobal('location',new URL('https://staging.run.synthetos.com'));
  vi.stubGlobal('window',new EventTarget());
  const live=signal(false);
  const locks=signal({own:[] as string[]});
  const view=signal({message:{observer:false,snapshot:{base:'IDLE_UNHOMED'}}} as
    unknown as import('../src/workspace/model.ts').LiveView);
  const sent:unknown[]=[];
  const spawn=vi.fn(()=>Object.assign(new EventTarget(),{
    postMessage:(message:unknown)=>sent.push(message),terminate:vi.fn(),
  }) as unknown as Worker);
  accountIdentity.value=account('a');
  const page=mountPendant(live,spawn,{locks,view,machine:signal({name:'Mill'})})!;
  const close=page('a',vi.fn());
  expect(sent).toEqual([{subject:'a'},{ticket:1,start:true}]);
  live.value=true;
  expect(spawn).toHaveBeenCalledOnce();
  close();
  locks.value={own:['synthetos-machine:one']};
  expect(sent.at(-1)).toEqual({subject:'a',watch:true});
  const change=vi.fn();
  page('a',change);
  window.dispatchEvent(new Event('visibilitychange'));
  locks.value={own:[]};
  view.value={message:null} as unknown as typeof view.value;
  expect(change).toHaveBeenLastCalledWith({phase:'opening'});
  expect(spawn).toHaveBeenCalledTimes(2);
  live.value=false;
  expect(change).toHaveBeenLastCalledWith({phase:'notSaved'});
  page.dispose();
});
