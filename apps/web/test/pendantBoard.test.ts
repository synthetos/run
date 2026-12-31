import {pageGeneration} from '../src/machine-worker/pendant/pageGeneration.ts';
import {PHONE_CONTROL} from '../src/machine-worker/pendant/controlSwitch.ts';
import {workspaceRole} from '../src/machine-worker/workspaceRole.ts';
import {stopPort} from '../src/machine-worker/pendant/stops.ts';
import {PhoneWrites} from '../src/machine-worker/pendant/phoneWrites.ts';
import {StopHistory} from '../src/machine-worker/stopHistory.ts';
import {pack} from '../../../packages/pendant-wire/src/packing.ts';
import {expect,it,vi} from 'vitest';
import {machineLockName} from '../src/machine-worker/stopChannel.ts';
import {controlBoard,phoneBoardState} from '../src/machine-worker/pendant/controlBoard.ts';
import {device,exclusive,active,wired} from './phoneBoardFixture.ts';
it('keeps the live installation off',()=>expect(PHONE_CONTROL).toBe(false));
it('only the first eligible machine hosts, even with a second tab on another board',async()=>{
  const a=await device(),b=await device('SIM-B');
  const locks=exclusive();
  function install(h:typeof a,machine:number){
    const name=machineLockName(h.session.state.identity!.id,'test');
    const options={locks,lock:()=>({kind:'held' as const,name}),machine:()=>machine,
      now:()=>h.clock.now(),wall:()=>h.clock.now(),indicator:vi.fn(),result:vi.fn()};
    return controlBoard(h.session,options);
  }
  const first=install(a,1),second=install(b,2);
  await a.run(100);
  expect(first.host).toBeDefined();
  expect(second.host).toBeUndefined();
  first.dispose();
  await b.run(100);
  expect(first.host).toBeUndefined();
  expect(second.host).toBeDefined();
  second.dispose();
});
it('accepts the EN board at rest, never a stale, unknown or orphaned position',async()=>{
  const h=await device();
  expect(h.session.read(['x','y','z']).allowed).toBe(true);
  await h.run(100);
  const s=h.session.state;
  expect(phoneBoardState(s)).toEqual({axes:7,safe:true});
  for(const flag of ['STALE','UNKNOWN','ORPHANED_MOTION'] as const)
    expect(phoneBoardState({...s,overlays:[flag]}).safe).toBe(false);
  expect(phoneBoardState({...s,live:{...s.live,pos:{}}}).safe).toBe(false);
});

it('requires fresh velocity and planner replies before the new owner appears',async()=>{
  const {h,b,board,indicator,result}=await active();
  const read=vi.spyOn(h.session,'read');
  expect(b.arm()?.result).toBe(5);
  board.sync();
  expect(indicator.mock.calls).toEqual([['A'],[null]]);
  await h.run(7);
  expect(read).toHaveBeenCalledWith(['vel','qr']);
  expect(indicator).toHaveBeenLastCalledWith(null);
  await h.run(50);
  expect(indicator).toHaveBeenLastCalledWith('B');
  expect(result).toHaveBeenLastCalledWith('B',expect.objectContaining({result:1}));
  board.dispose();
});
it.each(['lock','freeze','resume','discarded','late'] as const)('retires control on %s',async cause=>{
  const {board,h,indicator,lose}=await active();
  if(cause==='lock') lose();
  else if(cause==='late') board.sync(h.clock.now()-51);
  else board.lapse(cause);
  expect(indicator).toHaveBeenLastCalledWith(null);
  if(cause==='lock') expect(board.host).toBeUndefined();
  board.dispose();
});

it('ends A’s actual jog before asking for the later rest witness for B',async()=>{
  const {h,a,b,board,indicator}=await active();
  await h.run(50);
  a.press();
  await h.run(75);
  expect(h.session.state.motion?.jog?.sent).toBeGreaterThan(0);
  const read=vi.spyOn(h.session,'read');
  b.echo();
  await h.run(45);
  expect(b.arm()?.result).toBe(5);
  expect(read).not.toHaveBeenCalled();
  expect(indicator).toHaveBeenLastCalledWith(null);
  for(let i=0;i<40 && indicator.mock.calls.at(-1)?.[0]!=='B';i++){
    board.sync();
    await h.run(40);
    b.echo();
    b.phone.received();
  }
  expect(h.session.state.motion).toBeNull();
  expect(read).toHaveBeenCalledWith(['vel','qr']);
  expect(indicator).toHaveBeenLastCalledWith('B');
  board.dispose();
});

it('requires admission, uses the published grant, answers Arm and releases only the named gesture',async()=>{
  const {open,h,machine,indicator,dispose}=await wired();
  try{
    const a=open('a');
    for(let i=0;i<23;i++){a.keep();await h.run(50);}
    expect(a.last(68)).toMatchObject({caps:7});
    a.send({kind:'admission',pathGen:1,allowed:true});
    a.keep();
    expect(a.last(68)).toMatchObject({caps:23});
    a.arm();
    expect(a.last(67)).toMatchObject({cmdId:1,result:1});
    expect(indicator).toHaveBeenLastCalledWith(a.session);
    await h.run(50);
    a.keep();
    a.hold();
    await h.run(75);
    expect(h.session.state.motion?.jog?.sent).toBeGreaterThan(0);
    a.frame('relay',{id:4,opId:1,machine,action:3,target:1});
    await h.run(50);
    expect(a.last(66)).toMatchObject({opId:1,phase:expect.toBeOneOf([2,3])});
    expect(h.session.state.motion?.phase).not.toBe('feed');
    a.send({kind:'admission',pathGen:1,allowed:false});
    expect(indicator).toHaveBeenLastCalledWith(null);
    expect(a.last(68)).toMatchObject({caps:7});
  }finally{dispose();}
});

it('hands over through Pending, reports the terminal receipt, and rejects relay Arm',async()=>{
  const {open,h,machine,indicator,dispose}=await wired();
  try{
    const a=open('a'),b=open('b');
    for(const c of [a,b]) c.send({kind:'admission',pathGen:1,allowed:true});
    for(let i=0;i<23;i++){a.keep();b.keep();await h.run(50);}
    b.frame('relay',{id:16,machine,grantGen:b.last(68)?.['gen'],cmdId:1,
      tickSeq:b.last(64)?.['tickSeq'],challenge:b.last(64)?.['challenge']});
    expect(indicator).not.toHaveBeenCalled();
    a.keep();b.keep();
    a.arm();
    expect([a.last(68),a.last(67)]).toMatchObject([{caps:23},{result:1,reason:0}]);
    b.arm();
    expect(indicator.mock.calls).toEqual([[a.session],[null]]);
    expect(b.last(67)).toMatchObject({cmdId:1,result:5});
    await h.run(75);
    expect(b.last(67)).toMatchObject({cmdId:1,result:1});
    expect(indicator).toHaveBeenLastCalledWith(b.session);
    b.frame('relay',{id:17,armId:1,reason:1});
    expect(indicator).toHaveBeenLastCalledWith(null);
    b.frame('cmd',{id:6,cmdId:1});
    expect(b.last(67)).toMatchObject({cmdId:1,result:1});
    expect(indicator).toHaveBeenLastCalledWith(null);
  }finally{dispose();}
});

function expectedEvent(cause:string){
  if(cause==='timer') return {code:1,arg:10};
  if(['jog','job start','job resume'].includes(cause)) return {code:2,arg:13};
  if(['freeze','resume','discarded'].includes(cause)) return {code:1,arg:15};
  return undefined;
}

it.each(['path','freeze','resume','discarded','revoke','jog','job start','job resume','timer','retire'] as const)('ends a moving gesture on %s even if frames continue',async cause=>{
  const {open,h,indicator,output,gate,dispose}=await wired();
  try{
    const a=open('a');
    a.send({kind:'admission',pathGen:1,allowed:true});
    for(let i=0;i<23;i++){a.keep();await h.run(50);}
    a.arm();
    expect(a.last(67)).toMatchObject({result:1});
    a.keep();
    a.hold();
    await h.run(75);
    expect(h.session.state.motion?.jog?.sent).toBeGreaterThan(0);
    if(cause==='path') a.send({kind:'path',pathGen:2,direct:false,relay:true});
    else if(cause==='revoke') a.send({kind:'admission',pathGen:1,allowed:false});
    else if(cause==='timer') vi.advanceTimersByTime(20);
    else if(cause==='retire'){
      gate.control!.dispose();
      expect(output).toHaveBeenCalledWith({kind:'event',session:a.session,code:1,arg:15});
    }else if(cause==='jog'){
      workspaceRole.extra({v:3,kind:'motion',command:{op:'jog',axes:{x:1},feed:50,distanceMm:1}},h.session,()=>null);
    }else if(cause==='job start' || cause==='job resume'){
      const command=cause==='job start'?{op:'start',breakpoints:[],confirm:{unhomed:true,workZero:true,spindle:true,travel:null}} as const:
        {op:'resume',skip:false,spindleRestart:false} as const;
      void workspaceRole.extra({v:3,kind:'job',command},h.session,()=>null);
    }else a.page(cause);
    expect(indicator).toHaveBeenLastCalledWith(null);
    const event=expectedEvent(cause);
    if(event) expect(output).toHaveBeenCalledWith({kind:'event',session:a.session,...event});
    a.send({kind:'received'});
    a.hold();
    expect(h.session.state.motion?.phase).not.toBe('feed');
  }finally{dispose();}
});

it('withdraws Hold on the actual settings gate before the write completes',async()=>{
  const {h,board,indicator,a}=await active();
  try{
    expect(h.session.writeSetting('xvm',500).allowed).toBe(true);
    expect(h.session.state.settingWrite?.phase).toBe('gate');
    expect(phoneBoardState(h.session.state).safe).toBe(false);
    expect(indicator).toHaveBeenLastCalledWith(null);
    expect(a.send.mock.calls.at(-1)?.[0].caps).toBe(7);
    await h.run(1000);
    expect(h.session.snapshot.settingWrite?.outcome).toBe('verified');
    expect(phoneBoardState(h.session.state).safe).toBe(true);
  }finally{board.dispose();}
});

it('releases a hold and disarms on settings activity even with a cached limits sample',async()=>{
  // The reducer refuses a simultaneous write. Present a real write's gate
  // to the observer independently, without invalidating its measured limits.
  const writer=await device('SIM-B');
  expect(writer.session.writeSetting('xvm',500).allowed).toBe(true);
  const {h,board,a,indicator}=await active(true);
  try{
    await h.run(50);
    a.press();
    await h.run(75);
    expect(h.session.state.motion?.phase).toBe('feed');
    const state={...h.session.state,settingWrite:writer.session.state.settingWrite};
    const view=vi.spyOn(h.session,'state','get').mockReturnValue(state);
    try{board.sync();}finally{view.mockRestore();}
    expect(indicator).toHaveBeenLastCalledWith(null);
    expect(h.session.state.motion?.phase).not.toBe('feed');
  }finally{board.dispose();}
});

it.each([1,4])('installs stop action %i even if the optional host throws during startup',async action=>{
  const h=await device();
  const name=machineLockName('SIM-A','test'),now=()=>h.clock.now();
  const port={postMessage:vi.fn(),close(){}} as unknown as MessagePort;
  const session='a'.repeat(32),writes=new PhoneWrites(h.session);
  const write=vi.spyOn(writes,'write');
  let bound=false;
  vi.spyOn(h.session,'subscribe').mockImplementationOnce(()=>{
    bound=typeof port.onmessage==='function';
    throw Error('control unavailable');
  });
  const gate=stopPort(port,{session:h.session,history:new StopHistory(),lock:()=>name,writes},
    {device:h.session,options:{now,wall:now,indicator:vi.fn(),result:vi.fn(),locks:exclusive(),lock:()=>({kind:'held',name})}});
  try{
    expect(bound).toBe(true);
    expect(gate.control).toBeUndefined();
    await gate.sync();
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(name));
    const machine=new DataView(hash).getUint32(0,true)||1;
    const send=(data:object)=>port.onmessage!({data:{session,...data}} as MessageEvent);
    send({kind:'open',features:5,clientKind:2,n:1,choices:0,pendantId:'b'.repeat(16)});
    const bytes=pack({channel:'relay',from:'phone',features:5,axes:7},[{id:4,machine,opId:1,action,target:0}]);
    send({kind:'records',channel:'relay',pathGen:1,bytes});
    expect(write).toHaveBeenCalledExactlyOnceWith(session.slice(0,16),action===1?'feedhold':'stopJob');
    await h.run(250);
  }finally{gate.dispose();vi.restoreAllMocks();}
});

it.each(['observed','before notification'])('answers AlreadyOver when the jog ended %s',async timing=>{
  const {open,h,machine,dispose}=await wired();
  try{
    const a=open('a');
    a.send({kind:'admission',pathGen:1,allowed:true});
    for(let i=0;i<23;i++){a.keep();await h.run(50);}
    a.arm();
    a.keep();
    a.hold();
    await h.run(75);
    expect(h.session.state.motion?.jog?.sent).toBeGreaterThan(0);
    if(timing==='observed'){
      await h.run(1300);
      expect(h.session.state.motion).toBeNull();
    }else{
      vi.spyOn(h.session,'state','get').mockReturnValue({...h.session.state,motion:null});
    }
    const sent=vi.spyOn(h.session,'stopWritten');
    a.frame('relay',{id:4,opId:2,action:3,target:1,machine});
    await h.run(10);
    expect(a.last(66)).toMatchObject({opId:2,phase:5});
    expect(sent).not.toHaveBeenCalled();
  }finally{dispose();}
});

it.each(['goToZero','setZero','spindleOff','coolantOff','clearAlarm','positionVerify','load','breakpoints','raise','take'] as const)(
  'routes page %s through the real port with the correct ownership effect',async op=>{
    const {open,h,indicator,output,dispose}=await wired();
    try{
      const a=open('a');
      a.send({kind:'admission',pathGen:1,allowed:true});
      for(let i=0;i<23;i++){a.keep();await h.run(50);}
      a.arm();
      expect(indicator).toHaveBeenLastCalledWith(a.session);
      a.keep();
      a.hold();
      await h.run(75);
      expect(h.session.state.motion?.phase).toBe('feed');
      if(op==='raise' || op==='take') pageGeneration.get(h.session)!(op==='take');
      else if(op==='load' || op==='breakpoints'){
        const command=op==='load'?{op,name:'file',text:'M30',c22:false}:{op,lines:[]};
        void workspaceRole.extra({v:3,kind:'job',command},h.session,()=>null);
      }else{
        const command=op==='goToZero' || op==='setZero'?{op,axes:['x'],safeZ:0} as const:{op};
        void workspaceRole.extra({v:3,kind:'motion',command},h.session,()=>null);
      }
      const takes=['take','goToZero','setZero'].includes(op);
      expect(indicator).toHaveBeenLastCalledWith(takes?null:a.session);
      if(takes) expect(output).toHaveBeenCalledWith({kind:'event',session:a.session,code:2,arg:13});
      if(takes || op==='raise') expect(h.session.state.motion?.phase).not.toBe('feed');
    }finally{dispose();}
  });
