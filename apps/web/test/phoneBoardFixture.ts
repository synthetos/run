import {JOBS_RELEASE_NO_FI} from '../../../packages/machine/test/jobHarness.ts';
import {withSettingsWrites} from '@synthetos/safety';
import {stopPort} from '../src/machine-worker/pendant/stops.ts';
import {PhoneWrites} from '../src/machine-worker/pendant/phoneWrites.ts';
import {StopHistory} from '../src/machine-worker/stopHistory.ts';
import {pack,unpack,type Context} from '../../../packages/pendant-wire/src/packing.ts';
import {expect,vi} from 'vitest';
import {harness} from '../../../packages/machine/test/sessionHarness.ts';
import {PORT} from '../../../packages/machine/test/simTransport.ts';
import type {LockManagerLike} from '../src/machine-worker/stopChannel.ts';
import {machineLockName} from '../src/machine-worker/stopChannel.ts';
import {TickBook} from '../src/machine-worker/pendant/ticks.ts';
import {controlBoard} from '../src/machine-worker/pendant/controlBoard.ts';
export async function device(id='SIM-A'){
  const fb=450.09;
  const h=harness('en',{device:{id,start:'ready',rxm:0,build:{fb,fv:0.97,hv:8,layout:10003}},
    session:{release:withSettingsWrites(JOBS_RELEASE_NO_FI,'staging'),manifest:{environment:'staging',builds:[
      {channel:'bench',dialect:'tinyg-en',fb,fbs:null,commit:'e'.repeat(40),note:'test'},
    ]}}});
  for(const key of ['xjm','yjm','zjm']) h.device.settings.setRam(key,20);
  void h.session.connect(PORT);
  await h.run(3500);
  return h;
}
export function exclusive():LockManagerLike{
  const queues=new Map<string,Promise<void>>();
  return {query:async()=>({}),request(name,options,callback){
    const queue=(queues.get(name)??Promise.resolve()).then(async()=>{if(!options.signal?.aborted) await callback({});});
    queues.set(name,queue);
    return queue;
  }};
}
export async function active(cached=false){
  const h=await device();
  if(cached){
    h.session.read(['x','y','z']);
    await h.run(100);
  }
  const name=machineLockName('SIM-A','test');
  const indicator=vi.fn(),result=vi.fn(),now=()=>h.clock.now();
  let held=true;
  const locks=exclusive();
  const board=controlBoard(h.session,{
    ...(cached?{reads:{close:vi.fn(),forAxes:()=>({jm:20,vm:800,fr:800})}}:{}),
    locks,machine:()=>42,indicator,result,now,wall:now,
    lock:()=>held?{kind:'held',name}:{kind:'contended',name}});
  await h.run(200);
  const host=board.host!;
  function peer(session:string){
    const send=vi.fn(),ticks=new TickBook({release:vi.fn(),end:vi.fn()});
    const phone=host.open({session,pendantId:session,kind:2,features:5,n:1,admitted:()=>true,
      send,ticks,repeat:vi.fn(),event:vi.fn()});
    phone.path(1,true);
    const tick=()=>ticks.tick(1,now(),now())!;
    return {phone,send,echo:()=>ticks.echo(1,tick(),now()),
      arm:()=>phone.arm({...tick(),cmdId:1,machine:42,grantGen:send.mock.calls.at(-1)![0].gen},1),
      press:()=>phone.receive({...tick(),id:2,machine:42,gesture:1,dir:1,feed:432000},1)};
  }
  const a=peer('A'),b=peer('B');
  for(let i=0;i<20;i++){a.echo();b.echo();await h.run(50);}
  board.sync();
  expect(a.arm()?.result).toBe(1);
  return {h,a,b,board,indicator,result,locks,lose(){held=false;board.sync();}};
}

export async function wired(){
  const h=await device(),now=()=>h.clock.now();
  const name=machineLockName('SIM-A','test');
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(name));
  const machine=new DataView(hash).getUint32(0,true)||1;
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout']});
  vi.spyOn(performance,'now').mockImplementation(now);
  vi.spyOn(Date,'now').mockImplementation(now);
  const output=vi.fn();
  const port={postMessage:output,close(){}} as unknown as MessagePort;
  const indicator=vi.fn();
  const gate=stopPort(port,{session:h.session,history:new StopHistory(),lock:()=>name,writes:new PhoneWrites(h.session)},
    {device:h.session,options:{now,wall:now,indicator,result:vi.fn(),locks:exclusive(),lock:()=>({kind:'held',name})}});
  await gate.sync();
  await h.run(250);
  function open(key:string){
    const session=key.repeat(32);
    const send=(data:object)=>port.onmessage!({data:{session,...data}} as MessageEvent);
    send({kind:'open',features:5,clientKind:2,n:1,choices:0,pendantId:key.repeat(16)});
    send({kind:'path',pathGen:1,direct:true,relay:true});
    const context={features:5,axes:7};
    function frame(channel:Context['channel'],row:object){
      const bytes=pack({...context,from:'phone',channel},[row]);
      expect(bytes).toBeTruthy();
      send({kind:'records',channel,pathGen:1,bytes});
    }
    function last(id:number){
      return output.mock.calls.flatMap(([data])=>data.session===session && data.bytes?
        unpack({...context,from:'pc',channel:data.channel},data.bytes)??[]:[]).reverse().find(r=>r.id===id);
    }
    function echo(){
      const tick=last(64);
      return {challenge:tick?.['challenge']??[0,0],tickSeq:tick?.['tickSeq']??0};
    }
    let probe=0;
    const keep=()=>frame('rt',{id:1,probe:++probe,...echo()});
    const arm=(cmdId=1)=>frame('cmd',{id:16,cmdId,machine,grantGen:last(68)?.['gen'],...echo()});
    const hold=()=>frame('rt',{id:2,machine,gesture:1,dir:1,feed:432000,probe:++probe,...echo()});
    return {session,send,frame,last,keep,arm,hold,page:(event:string)=>port.onmessage!({data:{kind:'page',event}} as MessageEvent)};
  }
  return {open,h,machine,indicator,output,gate,dispose(){gate.dispose();vi.restoreAllMocks();vi.useRealTimers();}};
}
