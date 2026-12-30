import {expect,it,vi} from 'vitest';
import {StopHistory} from '../src/machine-worker/stopHistory.ts';
import {PendantStops} from '../src/machine-worker/pendantStops.ts';
import {parseStopAck} from '../src/machine-worker/stopChannel.ts';

const pause={id:4,machine:7,opId:1,action:1,target:0};
function setup(job=10){
  const write=vi.fn(async (_intent:'feedhold'|'stopJob')=>true);
  const close=vi.fn();
  const history=new StopHistory();
  const create=(nonce:string)=>new PendantStops(history,{nonce,machine:7,lockName:'synthetos-machine:A',jobRun:()=>job,write,close});
  const send=vi.fn(async(_row:unknown)=>{});
  return {create,history,send,close,write};
}
it.each([0,10])('maps a zero target against the current job %i',async job=>{
  const {create,write,send}=setup(job);
  await create('1234567890123456').stop({...pause,action:4},send);
  expect(write).toHaveBeenCalledWith(job?'feedhold':'stopJob');
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({phase:2,applied:job?2:1}));
});
it('returns a valid machine-lock ack to a channel copy after a port write',async()=>{
  const {create,send,history}=setup();
  await create('0000000000000001').stop(pause,send);
  const channel=vi.fn();
  history.begin({v:1,kind:'stop-request',id:'p.0000000000000001.1',action:'pause'},'synthetos-machine:A',channel);
  expect(parseStopAck(channel.mock.calls[0]![0])).toMatchObject({machine:'synthetos-machine:A',accepted:true});
});
it('shares an in-flight channel write with the port',async()=>{
  const {create,write,send,history}=setup();
  const channel=vi.fn();
  const finish=history.begin({v:1,kind:'stop-request',id:'p.0000000000000001.1',action:'pause'},'7',channel)!;
  const pending=create('0000000000000001').stop(pause,send);
  finish(true);
  await pending;
  expect(write).not.toHaveBeenCalled();
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({phase:2}));
  expect(channel).toHaveBeenCalledOnce();
});
it('shares a physical receipt with the stop channel and separates nonces',async()=>{
  const {create,write,send,history}=setup();
  history.begin({v:1,kind:'stop-request',id:'p.0000000000000001.1',action:'pause'},'7',vi.fn())!(true);
  const first=create('0000000000000001');
  await first.stop(pause,send);
  expect(write).not.toHaveBeenCalled();
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({phase:2}));
  await create('0000000000000002').stop(pause,send);
  expect(write).toHaveBeenCalledOnce();
});
it('a changed repeat pauses before ending and cannot end the job',async()=>{
  const {create,write,send,close}=setup();
  const peer=create('1234567890123456');
  await peer.stop({...pause,action:4,target:10},send);
  await peer.stop({...pause,action:4,target:11},send);
  expect(write.mock.calls).toEqual([['stopJob'],['feedhold']]);
  expect(write.mock.invocationCallOrder[1]!).toBeLessThan(close.mock.invocationCallOrder[0]!);
  expect(close).toHaveBeenCalledOnce();
});
it('times out without claiming Done, then accepts a late write and board report',async()=>{
  vi.useFakeTimers();
  try{
    const {create,write,send}=setup();
    const peer=create('1234567890123456');
    let finish!:(value:boolean)=>void;
    write.mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}));
    const attempt=peer.stop(pause,send);
    await vi.advanceTimersByTimeAsync(200);
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({phase:4}));
    const duplicate=vi.fn(async()=>{});
    void create('1234567890123456').stop(pause,duplicate);
    await vi.advanceTimersByTimeAsync(1);
    expect(duplicate).toHaveBeenLastCalledWith(expect.objectContaining({phase:4}));
    finish(true);
    await attempt;
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({phase:2}));
    await peer.done(1,send);
    await peer.stop(pause,send);
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({phase:3}));
    expect(write).toHaveBeenCalledOnce();
  }finally{vi.useRealTimers();}
});
