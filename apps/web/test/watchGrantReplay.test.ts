import {expect,it,vi} from 'vitest';
import {reports,watchLink} from '../src/pendant-worker/watchLink.ts';
import {InvalidFrame} from '../src/pendant-worker/watchTraffic.ts';
import {firstReport} from './qr/firstReport.ts';

it('a throwing grant replay cannot reject or repeat a report already delivered',async()=>{
  const rejected=vi.fn(),replay=vi.fn().mockImplementationOnce(()=>{throw new InvalidFrame();});
  const hub=reports(()=>{},rejected);
  const open=vi.spyOn(hub,'open');
  const send=vi.fn(()=>true);
  const room={send} as unknown as Parameters<typeof watchLink>[1];
  const keys={features:0,sendKey:new Uint8Array(32),receiveKey:new Uint8Array(32)};
  const link=await watchLink(keys,room,hub,()=>{throw Error('failed');});
  try{
    const {info,status}=await firstReport(0);
    const sample={...status,info,job:null,ended:null};
    link.start(1,undefined,replay);
    const write=open.mock.calls[0]![0];
    await expect(write(sample)).rejects.toThrow(InvalidFrame);
    await write(sample);
    expect(rejected).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(2);
    expect(replay).toHaveBeenCalledTimes(1);
  }finally{link.close();hub.close();}
});
