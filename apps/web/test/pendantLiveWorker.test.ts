import {expect,it,vi} from 'vitest';

const attachPhone=vi.hoisted(()=>vi.fn());
vi.mock('../src/machine-worker/stopService.ts',()=>({
  MachineStopService:vi.fn(function(){return {attachPhone};}),
}));
vi.mock('../src/machine-worker/transport.ts',()=>({createTransportSource:vi.fn()}));
vi.mock('../src/machine-worker/stopChannel.ts',()=>({browserLocks:vi.fn(),openStopChannel:vi.fn()}));
vi.mock('../src/machine-worker/host.ts',()=>({
  realClock:vi.fn(),workerPlatform:vi.fn(),
  MachineWorkerHost:class {session={watchPage:vi.fn()};pendantLimits={};},
}));

it('the staging worker installs only the stop service even when the board has a limits reader',async()=>{
  const listen=vi.fn();
  vi.stubGlobal('addEventListener',listen);
  vi.stubGlobal('location',new URL('https://staging.run.synthetos.com'));
  try{
    await import('../src/machine-worker/machine.worker.ts');
    const receive=listen.mock.calls.find(([event])=>event==='message')![1];
    const port={postMessage:vi.fn()};
    receive({data:{kind:'pendant-port'},ports:[port]});
    expect(attachPhone).toHaveBeenCalledExactlyOnceWith(port,undefined);
  }finally{vi.unstubAllGlobals();}
});
