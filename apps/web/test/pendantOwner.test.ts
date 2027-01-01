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

it('an idle tab can request the dialog only on the ready LIVE host, without sharing any fields',()=>{
  vi.stubGlobal('location',new URL('https://staging.run.synthetos.com'));
  vi.stubGlobal('window',new EventTarget());
  const sent:unknown[]=[];
  const channels=new Set<Channel>();
  class Channel {
    onmessage?:(e:{data:unknown})=>void;
    readonly name:string;
    constructor(name:string){this.name=name;channels.add(this);}
    postMessage(data:unknown){
      sent.push(data);
      for(const c of channels) if(c!==this && c.name===this.name) c.onmessage?.({data});
    }
    close(){channels.delete(this);}
  }
  vi.stubGlobal('BroadcastChannel',Channel);
  const workers:Worker[]=[];
  const spawn=()=>{
    const w=Object.assign(new EventTarget(),{postMessage:vi.fn(),terminate:vi.fn()}) as unknown as Worker;
    workers.push(w);
    return w;
  };
  accountIdentity.value=account('private-subject');
  const sample=(base:string,vel=0,job:unknown=null)=>({message:{observer:false,snapshot:{base,job,live:{vel}}}} as unknown as import('../src/workspace/model.ts').LiveView);
  const view=signal(sample('IDLE_UNHOMED'));
  const owner=mountPendant(signal(true),spawn,{view,locks:signal({own:['a']}),machine:signal({name:'Mill'})})!;
  const queued=mountPendant(signal(true),spawn)!;
  const idle=mountPendant(signal(false),spawn)!;
  const open=vi.fn(),other=vi.fn();
  const unsubscribe=owner.listen!('private-subject',open);
  queued.listen!('private-subject',other);
  const deliver=(w:Worker,data:object)=>w.onmessage!(new MessageEvent('message',{data}));
  const request=()=>{
    const change=vi.fn();
    const close=idle('private-subject',change);
    deliver(workers.at(-1)!,{ticket:1,phase:'elsewhere',secret:'never forward'});
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({phase:'elsewhere'}));
    close();
  };
  try{
    request();
    expect(open).not.toHaveBeenCalled();
    deliver(workers[0]!,{ready:true});
    request();
    expect(open).toHaveBeenCalledOnce();
    expect(sent).toEqual(['open-pairing','open-pairing']);
    expect([...channels].every(c=>c.name==='run-pendant-dialog')).toBe(true);
    for(const reading of [sample('JOGGING'),sample('RUNNING'),sample('IDLE_HOMED',3),sample('IDLE_HOMED',0,{phase:'running'})]){
      view.value=reading;
      request();
      expect(open).toHaveBeenCalledOnce();
    }
    view.value=sample('IDLE_UNHOMED');
    for(const c of channels) c.onmessage?.({data:{answer:true}});
    expect(open).toHaveBeenCalledOnce();
    deliver(workers[0]!,{restart:true});
    request();
    expect(open).toHaveBeenCalledOnce();
    unsubscribe();
    request();
    expect(open).toHaveBeenCalledOnce();
    expect(other).not.toHaveBeenCalled();
  }finally{owner.dispose();idle.dispose();queued.dispose();}
  expect(channels.size).toBe(0);
});

it.each([['the same account','a',1],['another account','b',0],['no account',null,0]] as const)(
  'labels the chip from the phone lookup only for %s',(_name,later,reports)=>{
    vi.stubGlobal('location',new URL('https://staging.run.synthetos.com'));
    vi.stubGlobal('window',new EventTarget());
    const worker={postMessage:vi.fn(),terminate:vi.fn()} as unknown as Worker;
    accountIdentity.value=account('a');
    const page=mountPendant(signal(false),()=>worker)!;
    const report=vi.fn();
    page.summary!('a',report);
    expect(worker.postMessage).toHaveBeenCalledWith({subject:'a',summary:true});
    accountIdentity.value=later===null?null:account(later);
    worker.onmessage!(new MessageEvent('message',{data:{phones:true}}));
    expect(report).toHaveBeenCalledTimes(reports);
    expect(worker.terminate).toHaveBeenCalledOnce();
    page.dispose();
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
  expect(sent.at(-1)).toMatchObject({start:true,machineName:'Mill'});
  window.dispatchEvent(new Event('visibilitychange'));
  locks.value={own:[]};
  view.value={message:null} as unknown as typeof view.value;
  expect(change).toHaveBeenLastCalledWith({phase:'opening'});
  expect(spawn).toHaveBeenCalledTimes(2);
  live.value=false;
  expect(change).toHaveBeenLastCalledWith({phase:'notSaved'});
  page.dispose();
});
it('hands the direct broker to a staging worker before opening any watch rooms',()=>{
  vi.stubGlobal('location',new URL('https://staging.run.synthetos.com'));
  vi.stubGlobal('window',new EventTarget());
  vi.stubGlobal('document',new EventTarget());
  vi.stubGlobal('navigator',{userAgent:'Chrome/130.0'});
  vi.stubGlobal('RTCPeerConnection',vi.fn());
  vi.stubGlobal('MessageChannel',function channel(){return {port1:{close(){}},port2:{}};});
  const live=signal(true);
  const worker=Object.assign(new EventTarget(),{postMessage:vi.fn(),terminate:vi.fn()});
  const view=signal({message:{observer:false,snapshot:{base:'IDLE_UNHOMED'}}} as unknown as import('../src/workspace/model.ts').LiveView);
  accountIdentity.value=account('device');
  mountPendant(live,()=>worker as unknown as Worker,{
    worker:()=>({postMessage:vi.fn()} as unknown as Worker),
    view,locks:signal({own:['a']}),machine:signal({name:'Mill'}),
  });
  try{
    expect(worker.postMessage.mock.calls.map(([msg])=>msg)).toEqual([
      {kind:'pendant-port'},{kind:'direct-page'},{subject:'device',watch:true},
    ]);
  }finally{live.value=false;}
});

it('clears the control indicator on host retirement and ignores stale worker messages',()=>{
  vi.stubGlobal('location',new URL('https://staging.run.synthetos.com'));
  vi.stubGlobal('window',new EventTarget());
  const live=signal(true);
  accountIdentity.value=account('device');
  const worker=Object.assign(new EventTarget(),{postMessage:vi.fn(),terminate:vi.fn()});
  const view=signal({message:{observer:false,snapshot:{base:'IDLE_UNHOMED'}}} as unknown as import('../src/workspace/model.ts').LiveView);
  const page=mountPendant(live,()=>worker as unknown as Worker,{
    view,locks:signal({own:['a']}),machine:signal({name:'Mill'}),
  },true)!;
  const indicate=(owner:string|null,needsFirmware=false)=>worker.dispatchEvent(
    new MessageEvent('message',{data:{kind:'phoneControl',owner,needsFirmware}}));
  try{
    for(const owner of ['0',null,'1']){
      indicate(owner);
      expect(page.control?.value).toEqual({owner,needsFirmware:false});
    }
    indicate(null,true);
    expect(page.control?.value.needsFirmware).toBe(true);
    live.value=false;
    indicate('1');
    expect(page.control?.value).toEqual({owner:null,needsFirmware:false});
  }finally{page.dispose();}
});
