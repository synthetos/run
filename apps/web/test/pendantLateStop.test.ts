import {expect,it,vi} from 'vitest';
import {Sender} from '../../../packages/pendant-wire/src/frames.ts';
import {aes} from '../src/cloud/pendantV2/crypto.ts';
import {traffic} from '../src/pendant-worker/watchTraffic.ts';

it.each(['rt','cmd','bulk'] as const)('authenticates a stop even as %s becomes obsolete',async channel=>{
  const key=await aes(crypto.getRandomValues(new Uint8Array(32)));
  const row={id:4,action:1,opId:7,target:0,machine:77};
  const bytes=await new Sender(key.seal).send({axes:7,features:4,from:'phone',channel},[row]);
  if(typeof bytes==='string') throw Error(bytes);
  const order:string[]=[];
  const control=vi.fn(()=>order.push('stop'));
  const room={
    dispatchDirect:(_path:string,r:unknown,forward:(value:unknown)=>void)=>forward(r),
  } as unknown as Parameters<typeof traffic>[0];
  const wire=traffic(room,{...key,features:4,session:vi.fn(),fail:vi.fn(),control});
  const page={onmessage:vi.fn(),close:vi.fn(),postMessage:vi.fn()};
  const route={page:()=>page,state:(_g:number,up:boolean)=>{if(!up) order.push('down');},direct:{}};
  wire.start(route as unknown as Parameters<typeof wire.start>[0]);
  const channels=['rt','cmd','bulk'].map(label=>({
    label,ordered:label!=='rt',maxRetransmits:label==='rt'?0:null,maxPacketLifeTime:null,
    readyState:'open',close:vi.fn(),onclose:vi.fn(),onmessage:vi.fn(),
  }));
  try{
    page.onmessage({data:{channels}});
    const link=channels.find(c=>c.label===channel)!;
    link.onmessage({data:bytes.buffer});
    if(channel!=='bulk') link.onclose();
    await vi.waitFor(()=>expect(order).toEqual(channel==='bulk'?['stop','down']:['down','stop']));
    expect(control).toHaveBeenCalledWith(row);
  }finally{wire.close();}
});

it.each([5,37])('dispatches an authenticated Arm only after DirectUp (features %i)',async features=>{
  const key=await aes(crypto.getRandomValues(new Uint8Array(32)));
  const row={id:16,cmdId:1,machine:42,grantGen:1,tickSeq:1,challenge:[1,2]};
  const bytes=await new Sender(key.seal).send({axes:7,features:5,from:'phone',channel:'cmd'},[row]);
  if(typeof bytes==='string') throw Error(bytes);
  const control=vi.fn(),record=vi.fn();
  const room={
    dispatchDirect:(_path:string,r:unknown,forward:(value:unknown)=>void)=>forward(r),
  } as unknown as Parameters<typeof traffic>[0];
  const wire=traffic(room,{...key,features,session:vi.fn(),fail:vi.fn(),control});
  const page={onmessage:vi.fn(),close:vi.fn(),postMessage:vi.fn()};
  const route={page:()=>page,state:vi.fn(),direct:{},record,received:vi.fn()};
  wire.start(route as unknown as Parameters<typeof wire.start>[0]);
  const channels=['rt','cmd','bulk'].map(label=>({
    label,ordered:label!=='rt',maxRetransmits:label==='rt'?0:null,maxPacketLifeTime:null,
    readyState:'open',close:vi.fn(),onclose:vi.fn(),onmessage:vi.fn(),
  }));
  try{
    page.onmessage({data:{channels}});
    channels[1]!.onmessage({data:bytes.buffer});
    await vi.waitFor(()=>expect(control).toHaveBeenCalledWith(row));
    expect(route.received).toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  }finally{wire.close();}
});
