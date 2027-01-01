import {expect,it,vi} from 'vitest';
import {active,device} from './phoneBoardFixture.ts';
import {controlBoard,phoneBoardState} from '../src/machine-worker/pendant/controlBoard.ts';
import {machineLockName} from '../src/machine-worker/stopChannel.ts';

it.each(['vel','qr'] as const)('will not hand over using cached %s alone',async stale=>{
  const {h,b,indicator,board}=await active();
  const base=h.session.state;
  const values={...base.values,vel:{at:0,value:0,status:0},qr:{at:0,value:32,status:0}};
  const state={...base,values};
  const view=vi.spyOn(h.session,'state','get').mockReturnValue(state);
  const read=vi.spyOn(h.session,'read').mockReturnValue({allowed:true});
  try{
    expect(b.arm()?.result).toBe(5);
    board.sync();
    await Promise.resolve();
    expect(read).toHaveBeenCalledWith(['vel','qr']);
    const fresh={vel:{...values.vel},qr:{...values.qr}};
    view.mockReturnValue({...state,values:{...values,...fresh,[stale]:values[stale]}});
    board.sync();
    expect(indicator).toHaveBeenLastCalledWith(null);
    board.sync();
    await Promise.resolve();
    view.mockReturnValue({...state,values:{...values,vel:{...values.vel},qr:{...values.qr}}});
    board.sync();
    expect(indicator).toHaveBeenLastCalledWith('B');
  }finally{view.mockRestore();read.mockRestore();board.dispose();}
});

it('checks safety again immediately before issuing the rest read',async()=>{
  const {h,b,board}=await active();
  const read=vi.spyOn(h.session,'read');
  expect(b.arm()?.result).toBe(5);
  board.sync();
  const state=h.session.state;
  const view=vi.spyOn(h.session,'state','get').mockReturnValue({...state,overlays:['STALE']});
  try{
    await Promise.resolve();
    expect(read).not.toHaveBeenCalled();
  }finally{view.mockRestore();read.mockRestore();board.dispose();}
});

it('checks the machine lock again when queued control ownership arrives',async()=>{
  const h=await device();
  let held=true;
  const returned=vi.fn();
  const name=machineLockName('SIM-A','test');
  let release!:()=>void;
  const waiting=new Promise<void>(go=>{release=go;});
  const board=controlBoard(h.session,{
    locks:{query:async()=>({}),request:async(_key,_options,run)=>{await waiting;await run({});returned();}},
    lock:()=>held?{kind:'held',name}:{kind:'contended',name},machine:()=>42,now:()=>0,wall:()=>0,
    indicator:vi.fn(),result:vi.fn(),
  });
  try{
    held=false;
    release();
    await Promise.resolve();
    expect(board.host).toBeUndefined();
    await Promise.resolve();
    await Promise.resolve();
    expect(returned).toHaveBeenCalledOnce();
  }finally{board.dispose();}
});

it('retires the host on LOST while the port and both locks still exist',async()=>{
  const {h,indicator,board,locks}=await active();
  const next=vi.fn(async()=>{});
  void locks.request('synthetos-phone-control',{ifAvailable:false},next);
  const view=vi.spyOn(h.session,'state','get').mockReturnValue({...h.session.state,overlays:['LOST']});
  try{
    board.sync();
    expect(board.host).toBeUndefined();
    await h.run(1);
    expect(next).toHaveBeenCalledOnce();
    expect(indicator).toHaveBeenLastCalledWith(null);
  }finally{view.mockRestore();board.dispose();}
});

it('does not host under a held lock for another board',async()=>{
  const h=await device();
  const request=vi.fn(async()=>{});
  const board=controlBoard(h.session,{
    locks:{query:async()=>({}),request},
    lock:()=>({kind:'held',name:machineLockName('SIM-B','test')}),machine:()=>42,now:()=>0,wall:()=>0,
    indicator:vi.fn(),result:vi.fn(),
  });
  try{
    expect(request).not.toHaveBeenCalled();
    expect(board.host).toBeUndefined();
  }finally{board.dispose();}
});

it.each(['vel','qr'] as const)('bad %s status cannot prove rest and Pending expires at 3000 ms',async bad=>{
  const {h,b,indicator,board,result}=await active();
  const base=h.session.state;
  let time=h.clock.now();
  const clock=vi.spyOn(h.clock,'now').mockImplementation(()=>time);
  const view=vi.spyOn(h.session,'state','get').mockReturnValue(base);
  const read=vi.spyOn(h.session,'read').mockReturnValue({allowed:true});
  try{
    expect(b.arm()?.result).toBe(5);
    board.sync();
    await Promise.resolve();
    const values={...base.values,vel:{at:time,value:0,status:bad==='vel'?1:0},
      qr:{at:time,value:32,status:bad==='qr'?1:0}};
    view.mockReturnValue({...base,values});
    board.sync();
    for(let i=0;i<60;i++){
      time+=i===59?49:50;
      b.echo();
      b.phone.received();
    }
    expect(b.phone.query(1)).toMatchObject({result:5});
    time++;
    board.sync();
    expect(result).toHaveBeenLastCalledWith('B',expect.objectContaining({result:2,reason:4}));
    expect(indicator).not.toHaveBeenCalledWith('B');
  }finally{view.mockRestore();read.mockRestore();clock.mockRestore();board.dispose();}
});

it.each(['position','homing','job','page','zero','fault','overlay','alarm','unknown','resuming','remaining'])(
  'disarms and refuses another slide for %s alone',async label=>{
    const {h,b,board,indicator}=await active(true);
    const s=h.session.state;
    const changes:Record<string,object>={
      position:{notices:{...s.notices,positionCheckRequired:true}},
      homing:{live:{...s.live,interruptedHome:true}},
      job:{live:{...s.live,interruptedJob:true}},
      page:{motion:{op:'jog',jogOwner:'workspace'}},
      zero:{motion:{op:'goToZero'}},
      fault:{fault:{code:'W12'}},
      overlay:{overlays:['STALE']},
      alarm:{base:'ALARM'},
      unknown:{live:{...s.live,machineClass:null}},
      resuming:{job:{phase:'resuming',resumeSteps:[]}},
      remaining:{job:{phase:'paused',resumeSteps:[{}]}},
    };
    const state={...s,...changes[label]};
    const view=vi.spyOn(h.session,'state','get').mockReturnValue(state);
    try{
      expect(phoneBoardState(state).safe).toBe(false);
      board.sync();
      expect(indicator).toHaveBeenLastCalledWith(null);
      expect(b.arm()).toMatchObject({result:2,reason:15});
    }finally{view.mockRestore();board.dispose();}
  });
