import {signal} from '@preact/signals';
import {afterEach,expect,it,vi} from 'vitest';
import {watchFeed,type Feed} from '../src/pendant/watchFeed.ts';

afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();});
async function setup(){
  vi.useFakeTimers();
  vi.spyOn(crypto.subtle,'digest').mockResolvedValue(new ArrayBuffer(32));
  const worker=Object.assign(new EventTarget(),{postMessage:vi.fn()});
  const message={
    observer:false,revision:1,jobRun:3,lag:{redMs:3000},
    dro:{marker:{units:'mm',ageMs:20,lag:'fresh',x:1,y:2,z:3}},
    snapshot:{epoch:1,link:{silenceMs:3000},identity:{id:'one'},base:'IDLE_UNHOMED',overlays:[],
      live:{machineClass:'running',posAt:1},overrides:{feed:100},
      job:{startedAt:20,phase:'running',total:4,executing:{n:1,line:1},name:'test.nc'}},
  };
  const view=signal({message,staleSince:null,receivedAt:0,now:0,readout:{settings:{xam:1},phase:{kind:'match'}}});
  const locks=signal({own:['one']});
  const feed={view,locks,machine:signal({name:'Shop'})} as unknown as Feed;
  const close=watchFeed(feed,id=>id)(worker as unknown as Worker);
  const mark=(n:number)=>worker.dispatchEvent(new MessageEvent('message',{data:{mark:n}}));
  const flush=()=>vi.advanceTimersByTimeAsync(0);
  const redraw=async()=>{
    view.value={...view.value,now:performance.now()};
    await flush();
  };
  mark(1);
  await flush();
  expect(worker.postMessage.mock.calls[0]![0].sample.status.posAge).toBe(20);
  return {close,redraw,flush,mark,locks,view,calls:worker.postMessage.mock.calls};
}

it('skips clock-only redraws but recaptures the true age at a second and drops stale coordinates',async()=>{
  const f=await setup();
  try{
    for(let i=1;i<=4;i++){
      await vi.advanceTimersByTimeAsync(250);
      await f.redraw();
    }
    expect(f.calls).toHaveLength(2);
    expect(f.calls[1]![0].sample.status.posAge).toBe(1020);
    await vi.advanceTimersByTimeAsync(1000);
    await f.redraw();
    await vi.advanceTimersByTimeAsync(400);
    await f.redraw();
    expect(f.calls.at(-1)![0].sample.status.trust).toBe(1);
    await vi.advanceTimersByTimeAsync(600);
    await f.redraw();
    expect(f.calls.at(-1)![0].sample.status.valid&1).toBe(0);
  }finally{f.close();}
});

it.each(['position','lock','trust','state','job','override','mark'])('publishes %s immediately after a redraw',async kind=>{
  const f=await setup();
  try{
    await vi.advanceTimersByTimeAsync(250);
    await f.redraw();
    expect(f.calls).toHaveLength(1);
    const message=structuredClone(f.view.value.message);
    const snap=message.snapshot;
    if(kind==='mark') f.mark(2);
    else if(kind==='lock') f.locks.value={own:[]};
    else{
      if(kind==='position') snap.live.posAt++;
      if(kind==='trust') message.dro.marker.lag='red';
      if(kind==='state') snap.live.machineClass='idle';
      if(kind==='job') snap.job.executing.n++;
      if(kind==='override') snap.overrides.feed++;
      f.view.value={...f.view.value,message};
    }
    await f.flush();
    expect(f.calls).toHaveLength(2);
    if(kind==='lock') expect(f.calls[1]![0].sample).toBeNull();
    if(kind==='mark') expect(f.calls[1]![0]).toMatchObject({mark:2,sample:{status:{posAge:270}}});
  }finally{f.close();}
});
