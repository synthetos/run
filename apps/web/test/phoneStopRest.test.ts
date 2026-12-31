import {expect,it,vi} from 'vitest';
import {pack,unpack} from '../../../packages/pendant-wire/src/packing.ts';
import {jobHarness,runUntil,start,writes} from '../../../packages/machine/test/jobHarness.ts';
import {MachineStopService,type StopSession} from '../src/machine-worker/stopService.ts';

async function fixture(){
  const h=await jobHarness();
  return {h,...await connect(h.session)};
}

async function connect(device:StopSession,onWritten?:()=>void){
  const session='13'.repeat(16);
  const stops=new MachineStopService({session:device,instance:'local',channel:null,locks:null});
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(stops.machine!));
  const machine=new DataView(hash).getUint32(0,true)||1;
  const ctx={channel:'relay',features:0,axes:7} as const;
  const receipts:{opId:number;phase:number}[]=[];
  const port={close(){},postMessage({bytes}:{bytes:Uint8Array}){
    for(const r of unpack({...ctx,from:'pc'},bytes)!){
      receipts.push({opId:Number(r['opId']),phase:Number(r['phase'])});
      if(r['phase']===2) onWritten?.();
    }
  }} as unknown as MessagePort;
  await stops.attachPhone(port);
  const send=(data:object)=>port.onmessage!({data:{session,...data}} as MessageEvent);
  send({kind:'open',pendantId:'ab'.repeat(8),n:1,clientKind:2,features:0,choices:1});
  const press=(opId:number)=>send({kind:'records',channel:'relay',pathGen:1,
    bytes:pack({...ctx,from:'phone'},[{id:4,machine,opId,action:4,target:0}])});
  const phases=(id:number)=>receipts.filter(r=>r.opId===id).map(r=>r.phase);
  return {press,phases};
}

it.each(['idle','jog'])('confirms both no-job presses after the closing answer from %s',async mode=>{
  const {h,press,phases}=await fixture();
  if(mode==='jog'){
    expect(h.session.request({intent:'jog',axes:{x:1},distanceMm:10,feed:600}).allowed).toBe(true);
    await h.run(250);
  }
  const port=h.transports[0]!.endpoint;
  const write=port.hostWrite.bind(port);
  let last:Uint8Array|undefined;
  vi.spyOn(port,'hostWrite').mockImplementation(bytes=>{
    if(new TextDecoder().decode(bytes).startsWith('G90')) last=bytes;
    else write(bytes);
  });
  const mark=writes(h).length;
  press(1);
  press(2);
  expect(await runUntil(h,()=>!!last,2000)).toBe(true);
  const lines=writes(h).slice(mark);
  expect(lines).toContain('!');
  if(mode==='jog') expect(lines).toContain('%');
  expect(lines.slice(-3)).toEqual(['M5','M9','G90']);
  await h.run(100);
  for(const id of [1,2]) expect(phases(id)).toEqual([1,2]);
  write(last!);
  await h.run(250);
  expect(h.session.snapshot.notices.motion?.kind).toBe('stopped');
  for(const id of [1,2]) expect(phases(id)).toEqual([1,2,3]);
  await start(h,'G21 G90\nG1 X20 F60\nM30');
  press(1);
  expect(phases(1).at(-1)).toBe(3);
  expect(h.session.snapshot.job?.phase).not.toBe('stopped');
});

it('a stale stopped notice or an idle snapshot cannot confirm another press',async()=>{
  const {h,press,phases}=await fixture();
  h.session.stopJob();
  await h.run(1000);
  expect(h.session.snapshot.notices.motion?.kind).toBe('stopped');
  vi.spyOn(h.session,'stopWritten').mockResolvedValueOnce(true);
  press(1);
  await h.run(500);
  expect(phases(1)).toEqual([1,2]);
  h.session.stopJob();
  press(1); // A replay of Written cannot adopt this unrelated page stop.
  await h.run(1000);
  expect(phases(1)).toEqual([1,2,2]);
});

it('a silent board never confirms a stop',async()=>{
  const {h,press,phases}=await fixture();
  vi.spyOn(h.transports[0]!.endpoint,'hostWrite').mockImplementation(()=>{});
  press(1);
  await h.run(6000);
  expect(phases(1)).toEqual([1,2]);
});

// Isolate the worker's completion checks from the machine session's own rest checks.
it.each(['confirmed','same notice','wrong base','moving','held','unknown state'])(
  'no-job Stop receipt with %s',async scenario=>{
    const h=await jobHarness();
    h.session.stopJob();
    const stopping=h.session.snapshot;
    expect(stopping.base).toBe('STOPPING_JOB');
    await h.run(1000);
    const rest=h.session.snapshot;
    expect(rest.notices.motion?.kind).toBe('stopped');
    let snapshot=scenario==='same notice'?{...stopping,notices:rest.notices}:stopping;
    let wrongBase=false;
    let changed:()=>void;
    const {press,phases}=await connect({
      get snapshot(){
        if(!wrongBase) return snapshot;
        wrongBase=false;
        return {...snapshot,base:rest.base};
      },
      subscribe(listener){changed=listener;},
      async stopWritten(){return true;},
    },()=>{
      // Only the snapshot at Written has the wrong base. A subsequent
      // stop must not be adopted for this press.
      wrongBase=scenario==='wrong base';
    });
    press(1);
    await h.run(10);
    expect(phases(1)).toEqual([1,2]);
    snapshot={...rest,live:{...rest.live,
      ...(scenario==='moving'?{vel:1}:{}),
      ...(scenario==='held'?{hold:6}:{}),
      ...(scenario==='unknown state'?{machineClass:'unknown' as const}:{}),
    }};
    changed!();
    await h.run(10);
    expect(phases(1)).toEqual(scenario==='confirmed'?[1,2,3]:[1,2]);
  });
