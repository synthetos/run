import {expect,it,vi} from 'vitest';
import {controlClients} from '../src/machine-worker/pendant/controlClients.ts';
import {controlPort,type Input} from '../src/machine-worker/pendant/port.ts';
import type {TickBook} from '../src/machine-worker/pendant/ticks.ts';
import {relayStops} from '../src/pendant-worker/relayStops.ts';
import {controlBoard} from '../src/machine-worker/pendant/controlBoard.ts';
import {machineLockName} from '../src/machine-worker/stopChannel.ts';
import {device,wired} from './phoneBoardFixture.ts';

const session='ad'.repeat(16);
const opening={kind:'open',session,features:5,choices:0,pendantId:'aa'.repeat(8),clientKind:2,n:1} as const;
const echo={tickSeq:1,challenge:[1,2]};
const arm={id:16,cmdId:1,machine:42,grantGen:1,...echo};
const hold={id:2,machine:42,gesture:1,dir:1,feed:432000,probe:4,...echo};
type Host=NonNullable<ReturnType<typeof controlBoard>['host']>;

function route(features=5){
  const post=vi.fn();
  const peer={path:vi.fn(),update:vi.fn(),arm:vi.fn(),receive:vi.fn()};
  const open=vi.fn((_o:Parameters<Host['open']>[0])=>peer);
  let host={open} as unknown as Host;
  const clients=controlClients(post,()=>host);
  const send=(m:Input)=>clients.receive(m,{} as TickBook,true);
  send({...opening,features});
  const path=(pathGen:number,direct=true)=>send({kind:'path',session,pathGen,direct,relay:true});
  const admission=(allowed:boolean,pathGen=1)=>send({kind:'admission',session,pathGen,allowed});
  const records=(pathGen:number,row:typeof arm|typeof hold,channel:'rt'|'cmd')=>
    send({kind:'records',pathGen,session,channel,records:[row]});
  return {open,peer,post,path,admission,records,admitted:()=>open.mock.calls[0]![0].admitted(),
    replace(){host={open} as unknown as Host;clients.sync();}};
}

it('routes current Hold only on rt even for an admitted peer',()=>{
  const r=route();
  r.path(1);r.admission(true);
  r.records(1,hold,'cmd');
  expect(r.peer.receive).not.toHaveBeenCalled();
  r.records(1,hold,'rt');
  expect(r.peer.receive).toHaveBeenCalledOnce();
});
it('drops old generation Arm and Hold after another admission',()=>{
  const r=route();
  r.path(1);r.admission(true);
  r.path(2);
  r.admission(true,2);
  r.records(1,hold,'rt');
  r.records(1,arm,'cmd');
  expect(r.peer.receive).not.toHaveBeenCalled();
  expect(r.peer.arm).not.toHaveBeenCalled();
});
it('does not pass commands after admission was withdrawn',()=>{
  const r=route();
  r.path(1);r.admission(true);r.admission(false);
  r.records(1,arm,'cmd');
  expect(r.peer.arm).not.toHaveBeenCalled();
});
it('does not pass Arm while the path is relay',()=>{
  const r=route();
  r.path(1,false);r.admission(true);
  r.records(1,arm,'cmd');
  expect(r.peer.arm).not.toHaveBeenCalled();
});
it('an admission arriving on relay cannot set allowed',()=>{
  const r=route();
  r.path(1,false);r.admission(true);
  expect(r.admitted()).toBe(false);
});
it('requires a new admission after a path change',()=>{
  const r=route();
  r.path(1);r.admission(true);
  expect(r.admitted()).toBe(true);
  r.path(2);
  expect(r.admitted()).toBe(false);
});
it('retires a nonce exactly once across host replacements',()=>{
  const r=route();
  r.replace();r.replace();
  expect(r.post).toHaveBeenCalledExactlyOnceWith({kind:'close',session,reason:1});
  expect(r.open).toHaveBeenCalledOnce();
});
it('attaches only feature 5 and refuses web peers at the parser',()=>{
  for(const features of [0,1,4,5]) expect(route(features).open).toHaveBeenCalledTimes(Number(features===5));
  expect(controlPort(vi.fn()).accept({...opening,clientKind:1})).toBe(false);
});

function relay(enabled:boolean){
  const postMessage=vi.fn();
  const hub=relayStops({postMessage} as unknown as MessagePort);
  hub.enable(vi.fn(),enabled);
  const link=hub.open(opening,vi.fn(),vi.fn());
  postMessage.mockClear();
  return {link,postMessage};
}
it('the switch overrides feature 5',()=>{
  const {link}=relay(false);
  expect(link.status()).toBeUndefined();
  expect(link.page).toBeUndefined();
  link.close();
});
it('the disabled route forwards only Pause and Stop job',()=>{
  const {link,postMessage}=relay(false);
  try{
    for(const action of [2,3,1,4]){
      postMessage.mockClear();
      link.request({id:4,machine:42,action,opId:action,target:action===3?1:0});
      expect(postMessage).toHaveBeenCalledTimes(Number(action===1 || action===4));
    }
  }finally{link.close();}
});
it.each([false,true])('routes valid control records only with switch enabled=%s',enabled=>{
  const {link,postMessage}=relay(enabled);
  for(const row of [hold,{id:6,cmdId:1},arm,{id:17,armId:1,reason:1}]){
    postMessage.mockClear();
    link.record(row.id===2?'rt':'cmd',1,row);
    expect(postMessage).toHaveBeenCalledTimes(Number(enabled));
  }
  link.close();
});

it('never reports scoped Done while the board is still stopping',async()=>{
  const {open,h,machine,dispose,gate}=await wired();
  const unsubscribe=h.session.subscribe(()=>{void gate.sync();});
  try{
    const a=open('a');
    a.send({kind:'admission',pathGen:1,allowed:true});
    for(let i=0;i<23;i++){a.keep();await h.run(50);}
    a.arm();await h.run(50);a.keep();a.hold();await h.run(75);
    a.frame('relay',{id:4,opId:1,machine,action:3,target:1});
    await h.run(5);
    expect(h.session.snapshot.motion).toBeTruthy();
    expect(a.last(66)).toMatchObject({phase:2});
    await h.run(1000);
    expect(h.session.snapshot.motion).toBeFalsy();
    expect(a.last(66)).toMatchObject({phase:3});
  }finally{unsubscribe();dispose();}
});

it('retires a failed first sync, unsubscribes and rethrows',async()=>{
  const h=await device();
  const name=machineLockName(h.session.state.identity!.id,'test');
  const off=vi.fn();
  const subscribe=vi.spyOn(h.session,'subscribe').mockReturnValue(off);
  const error=new Error('cannot acquire');
  let signal:AbortSignal|undefined;
  const request=vi.fn((_name:string,o:{signal?:AbortSignal})=>{signal=o.signal;throw error;});
  expect(()=>controlBoard(h.session,{locks:{request,query:vi.fn()},lock:()=>({kind:'held',name}),machine:()=>7,
    indicator:vi.fn(),result:vi.fn(),now:()=>0,wall:()=>0})).toThrow(error);
  expect(off).toHaveBeenCalledOnce();
  expect(signal?.aborted).toBe(true);
  subscribe.mock.calls[0]![0](h.session.snapshot);
  expect(request).toHaveBeenCalledOnce();
});
