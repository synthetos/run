import {signal} from '@preact/signals';
import {afterEach,expect,it,vi} from 'vitest';
import {accountIdentity} from '../src/live/account.ts';
import {mountPendant} from '../src/pendant/owner.ts';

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
