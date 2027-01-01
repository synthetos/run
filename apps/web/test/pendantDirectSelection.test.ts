import {expect,it,vi} from 'vitest';
import {aes,digest,generate} from '../src/cloud/pendantV2/crypto.ts';
import {start} from '../src/cloud/pendantV2/noise.ts';
import {watchRoom} from '../src/cloud/pendantV2/watchSession.ts';
import {traffic} from '../src/pendant-worker/watchTraffic.ts';

const direct=vi.hoisted(()=>vi.fn());
vi.mock('../src/pendant-worker/directPath.ts',()=>({
  directPath:()=>({up:()=>true,generation:()=>1,send:direct,close:vi.fn()}),
}));

it.each([[2,255,36,false],[2,37,37,true],[3,33,32,true],[3,32,32,false],[2,0,0,false],[1,37,0,true],[3,5,4,false],[1,4,0,false],[2,5,5,true],[3,1,0,true],[1,5,0,true]] as const)(
  'kind %i offering %i selects only %i with direct enabled',async(kind,offer,expected,control)=>{
    const local=await generate(),peer=await generate();
    const pc=await watchRoom(local,{kind,pub:peer.pub,h:new Uint8Array(32),name:'phone',
      state:'confirmed',n:1,id:'peer',createdAt:1,lastUsedAt:1});
    const label=new TextEncoder().encode('run-pendant room');
    const id=(await digest(new Uint8Array([...label,...pc.hash]))).slice(0,16);
    const room=btoa(String.fromCharCode(...id)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
    const remote=await start({pc:false,mode:'session',room,local:peer,remote:local.pub,kind});
    const result=await pc.accept(await remote.write(new Uint8Array([2,2,kind,0,offer,0,0,0])),true,control);
    expect(result.features).toBe(expected);
    const selected=await remote.read(result.response);
    expect([...selected.slice(4,8)]).toEqual([expected,0,0,0]);
  });

async function send(row:unknown,delivered:boolean){
  const key=await aes(crypto.getRandomValues(new Uint8Array(32)));
  const relay=vi.fn(()=>true);
  const room={send:relay} as unknown as Parameters<typeof traffic>[0];
  const wire=traffic(room,{...key,features:4,session:vi.fn(),fail:vi.fn(),control:vi.fn()});
  direct.mockReset().mockReturnValue(delivered);
  wire.start({page:vi.fn(),direct:{}} as unknown as Parameters<typeof wire.start>[0]);
  try{
    await wire.send(row);
    expect(direct).toHaveBeenCalledTimes(1);
    expect(relay).toHaveBeenCalledExactlyOnceWith(direct.mock.calls[0]![2]);
  }finally{wire.close();}
}

it.each([1,2,3,4,5,6])('duplicates StopAck phase %i on the relay after a successful direct send',
  phase=>send({id:66,opId:1,phase,applied:0},true));

it('falls back to the relay in the same send when direct fails',
  ()=>send({id:70,seq:1,code:6,arg:1},false));
