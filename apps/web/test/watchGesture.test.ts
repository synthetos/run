import {afterEach,expect,it,vi} from 'vitest';
import {Receiver} from '../../../packages/pendant-wire/src/receiver.ts';
import {aes,type Bytes} from '../src/cloud/pendantV2/crypto.ts';
import {reports,watchLink} from '../src/pendant-worker/watchLink.ts';
import {firstReport} from './qr/firstReport.ts';

afterEach(()=>vi.useRealTimers());

async function capture(){
  const sample=await firstReport(0);
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout','performance']});
  const key=crypto.getRandomValues(new Uint8Array(32));
  let rows:unknown[]=[];
  const fail=vi.fn(),rejected=vi.fn();
  const rx=new Receiver((await aes(key)).open,{deliver:batch=>{rows=batch;},end:fail});
  const hub=reports(()=>{},rejected);
  let sent!:(bytes:Bytes)=>void;
  const room={send(bytes:Bytes){sent(bytes);return true;}} as unknown as Parameters<typeof watchLink>[1];
  const link=await watchLink({features:5,sendKey:key,receiveKey:new Uint8Array(32)},room,hub,fail);
  let current={gate:1,gesture:0};
  link.start(0,{status:()=>current,direct:{},close(){}} as Parameters<typeof link.start>[1]);
  async function read(gate:number,gesture:number){
    current={gate,gesture};
    const message=new Promise<Bytes>(resolve=>{sent=resolve;});
    rows=[];
    hub.publish(sample,0);
    vi.advanceTimersByTime(100);
    await rx.receive({from:'pc',channel:'relay',features:5,axes:sample.info.axes},1,await message);
    expect(fail).not.toHaveBeenCalled();
    return rows.at(-1);
  }
  return {read,sample,rejected,close(){link.close();hub.close();rx.close();}};
}

it('encodes the gesture validity bit independently of gate and preserves the other fields',async()=>{
  const link=await capture();
  try{
    for(const gate of [1,2,3,4]){
      for(const gesture of [42,0]){
        const valid=(link.sample.status.valid & ~256) | (gesture?16:0);
        expect(await link.read(gate,gesture)).toMatchObject({id:65,gate,gesture,valid});
      }
    }
  }finally{link.close();}
});

it('keeps the real machine report throughout phone motion without a disconnected fallback',async()=>{
  const link=await capture();
  try{
    for(const gesture of [0,17,17,0]){
      const {machine,x,state}=link.sample.status;
      expect(await link.read(gesture?3:2,gesture)).toMatchObject({id:65,machine,x,state});
      expect(link.rejected).not.toHaveBeenCalled();
    }
  }finally{link.close();}
});
