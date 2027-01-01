import {pack,unpack} from '../../../packages/pendant-wire/src/packing.ts';
import {accepts} from '../src/cloud/pendantV2/peerGrants.ts';
import {relayStops} from '../src/pendant-worker/relayStops.ts';
import {MachineStopService} from '../src/machine-worker/stopService.ts';
import {workerJobRun} from '../src/machine-worker/pendant/jobRun.ts';
import {runningBoard} from './qr/firstReport.ts';
import {JobProjection} from '../../../packages/pendant-wire/src/jobInfo.ts';
import {afterEach,expect,it,vi} from 'vitest';
import {hostRooms} from '../src/cloud/pendantV2/host.ts';
import {generate,aes,type Bytes} from '../src/cloud/pendantV2/crypto.ts';
import {start} from '../src/cloud/pendantV2/noise.ts';
import {PairBook} from '../src/cloud/pendantV2/pairBook.ts';
import type {Snapshot} from '../src/cloud/pendantV2/pairStore.ts';
import {watchHost} from '../src/pendant-worker/watchHost.ts';
import {counterOf,Sender} from '../../../packages/pendant-wire/src/frames.ts';
import {Receiver} from '../../../packages/pendant-wire/src/receiver.ts';
import {firstReport} from './qr/firstReport.ts';

function signal(){
  let resolve!:()=>void;
  const ready=new Promise<void>(done=>{resolve=done;});
  return {ready,resolve};
}
const sockets:Socket[]=[];
let dialed=signal();
class Socket {
  protocol='run-pendant.v2';
  frames:Bytes[]=[];
  room:string;
  onopen?:()=>void;
  onclose?:()=>void;
  onmessage?:(e:{data:string|ArrayBuffer})=>void;
  path:string;
  constructor(url:string,offers:string[]=['run-pendant.v2']){
    this.protocol=offers[0]!;
    this.path=new URL(url).pathname;
    this.room=new URL(url).pathname.split('/').at(-2)!;
    sockets.push(this);
    dialed.resolve();
  }
  arrived=signal();
  send(bytes:Bytes){
    this.frames.push(bytes);
    this.arrived.resolve();
    this.arrived=signal();
  }
  close(){}
  async read(){
    if(!this.frames.length) await this.arrived.ready;
    return this.frames.shift()!;
  }
}
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();sockets.length=0;});

async function phone(socket:Socket,local:Awaited<ReturnType<typeof generate>>,remote:Bytes,
  {features=0,offer=features,candidate}:{features?:number;offer?:number;candidate?:string}={}){
  socket.onopen!();
  const noise=await start({pc:false,mode:'session',room:socket.room,local,remote,kind:2});
  const first=await noise.write(new Uint8Array([2,2,2,0,offer,0,0,0]));
  socket.onmessage!({data:first.buffer});
  const reply=await socket.read();
  const prefix=new TextEncoder().encode('reply:'+candidate+':');
  if(candidate) expect(reply.slice(0,prefix.length)).toEqual(prefix);
  const selection=await noise.read(candidate?reply.slice(prefix.length):reply);
  expect(selection[4]).toBe(features);
  const keys=await noise.finish();
  const tx=new Sender((await aes(keys.sendKey)).seal);
  let rows:unknown[]=[];
  const rx=new Receiver((await aes(keys.receiveKey)).open,{
    deliver:batch=>{rows=[...batch];},end:()=>{throw new Error('unexpected end');},
  });
  const ctx={axes:7,features,channel:'relay' as const};
  async function write(row:unknown){
    const bytes=await tx.send({...ctx,from:'phone'},[row]);
    if(typeof bytes==='string') throw new Error(bytes);
    socket.onmessage!({data:bytes.buffer});
  }
  async function read(bytes?:Bytes){
    rows=[];
    await rx.receive({...ctx,from:'pc'},1,bytes??await socket.read());
    return rows;
  }
  await write({id:35,probe:42});
  return {read,write,first,tx,rx,rows:()=>rows};
}

async function reconnect(socket:Socket,backoff:boolean){
  dialed=signal();
  socket.onclose!();
  if(backoff) await vi.advanceTimersToNextTimerAsync();
  await dialed.ready;
}

function fixture(){
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout','performance','Date']});
  vi.stubGlobal('location',{origin:'https://run.example'});
  vi.stubGlobal('WebSocket',Socket);
  vi.stubGlobal('fetch',async()=>Response.json({pendantV2:true,account:{subject:'a',canConnect:true}}));
  const locks={request:(_:string,_o:unknown,run:()=>Promise<void>)=>run()} as unknown as LockManager;
  const controller=new AbortController();
  let owner!:Parameters<Parameters<typeof hostRooms>[3]>[0];
  const held=hostRooms({subject:'a',pendantV2:true},controller.signal,locks,h=>{owner=h;});
  let data:Snapshot|null=null;
  let failAfter=false;
  const book=new PairBook({read:async()=>structuredClone(data),
    commit:async(_,next)=>{data=structuredClone(next);if(failAfter) throw new Error('after commit');}},'pc',()=> 'a');
  vi.spyOn(owner,'pairings','get').mockReturnValue(book);
  return {owner,book,controller,held,fail(){failAfter=true;}};
}

/** A watching phone may ask for an action; each request is answered as refused and nothing is applied. */
async function refusesActions(client:Awaited<ReturnType<typeof phone>>){
  await client.write({id:4,opId:1,action:1,target:0,machine:7});
  expect(await client.read()).toMatchObject([{id:66,opId:1,phase:4,applied:0}]);
  for(const opId of [2,2]){
    await client.write({id:4,opId,action:4,target:1,machine:7});
    expect(await client.read()).toMatchObject([{id:66,opId,phase:4,applied:0}]);
  }
}

async function checkDelivery(host:ReturnType<typeof watchHost>,client:Awaited<ReturnType<typeof phone>>,
  sample:Awaited<ReturnType<typeof firstReport>>,mark:number){
  host.publish(sample,mark);
  await vi.advanceTimersByTimeAsync(100);
  expect(await client.read()).toMatchObject([{id:71,name:'TinyG'},{id:72,name:'part.nc'},{id:65,probe:43,state:3}]);
  for(const elapsed of [1000,999,1]){
    await vi.advanceTimersByTimeAsync(elapsed);
    if(elapsed===999) expect(sockets[0]!.frames).toHaveLength(0);
    else expect((await client.read()).map(row=>(row as {id:number}).id))
      .toEqual(elapsed===1?[71,72,65]:[71,65]);
  }
  const name='private/\u0001'+'é'.repeat(31)+'猫.nc';
  host.publish({...sample,jobName:name},mark);
  await vi.advanceTimersByTimeAsync(100);
  expect(await client.read()).toMatchObject([{id:71},{id:72,name:'é'.repeat(31),flags:1,length:62},{id:65}]);
  const file=new JobProjection().update(sample.status,'broken.nc')!;
  const mock=vi.spyOn(JobProjection.prototype,'update').mockReturnValueOnce({...file,seq:3,length:300});
  host.publish(sample,mark);
  mock.mockRestore();
  await vi.advanceTimersByTimeAsync(100);
  expect(await client.read()).toMatchObject([{id:71},{id:65,state:3}]);
}

it.each(['session','commit then throw','remove during restore'])('restores only saved phones and keeps watch read-only: %s',async mode=>{
  const {owner,book,controller,held,fail}=fixture();
  const pc=await generate(),mobile=await generate();
  await book.create(pc);
  const pending=await book.pair({pub:mobile.pub,h:new Uint8Array(32),name:'phone',kind:2},Date.now());
  let last=0;
  const fresh=signal();
  const rejected=vi.fn();
  const host=watchHost(owner,n=>{last=n;if(n===2) fresh.resolve();},rejected);
  try{
    await host.restore(await book.load(Date.now()));
    expect(sockets).toHaveLength(0);
    await book.confirm(pending.id,Date.now());
    if(mode==='remove during restore'){
      const second=await book.pair({pub:(await generate()).pub,h:new Uint8Array(32),name:'other',kind:3},Date.now());
      await book.confirm(second.id,Date.now());
      const snapshot=(await book.load(Date.now()))!;
      expect(snapshot.peers.map(p=>p.id)).toEqual([pending.id,second.id]);
      const add=vi.spyOn(owner,'add');
      await Promise.all([host.restore(snapshot),host.remove(second.id)]);
      expect((await book.load(Date.now()))!.peers.map(p=>p.id)).toEqual([pending.id]);
      expect(add.mock.calls.map(([id])=>id)).toEqual([pending.id]);
      expect(sockets).toHaveLength(1);
      return;
    }
    const saved=(await book.load(Date.now()))!;
    // A legacy browser record must never dial or receive even the Watch grant.
    saved.peers.push({ ...saved.peers[0]!, id: 'legacy', kind: 1 });
    saved.peers.unshift({...saved.peers[0]!,id:'bad',n:0});
    await host.restore(saved);
    await host.restore(await book.load(Date.now()));
    expect(sockets).toHaveLength(1);
    const early=sockets.shift()!; early.onopen!();
    early.onmessage!({data:'peer-joined'});
    await reconnect(early,true);
    expect(sockets).toHaveLength(1);
    const socket=sockets[0]!;
    expect(socket.room).toBe(early.room);
    const client=await phone(socket,mobile,pc.pub);
    expect(await client.read()).toMatchObject([{id:82,n:2}]);
    socket.onmessage!({data:client.first.buffer});
    await refusesActions(client);
    socket.onmessage!({data:'peer-joined'});
    expect(await client.read()).toMatchObject([{id:68,caps:1,capX:0,capY:0,capZ:0,stepMax:0,wheelSteps:0,holdMs:0,maxHold:0,armIdle:0}]);
    const sample=await firstReport(0);
    // Keep and Hello marks are spaced by 40 ms. No wall-clock work can age the probe.
    await vi.advanceTimersByTimeAsync(40);
    await client.write({id:1,probe:43,tickSeq:0,challenge:[0,0]});
    await fresh.ready;
    host.publish({...sample,info:{...sample.info,lagMs:Infinity}},last);
    await vi.advanceTimersByTimeAsync(0);
    // With no valid MachineInfo the receiver holds the disconnected status.
    expect(await client.read()).toEqual([]);
    expect(rejected.mock.calls).toEqual([[]]);
    await checkDelivery(host,client,sample,last);
    expect(rejected).toHaveBeenCalledTimes(2);
    host.publish(null,last);
    await vi.advanceTimersByTimeAsync(100);
    expect((await client.read()).at(-1)).toMatchObject({id:65,state:0,x:0,y:0,z:0});
    await reconnect(socket,false);
    expect(sockets).toHaveLength(2);
    expect(sockets[1]!.room).not.toBe(socket.room);
    await vi.advanceTimersByTimeAsync(1000);
    const second=await phone(sockets[1]!,mobile,pc.pub);
    expect(await second.read()).toMatchObject([{id:82,n:3}]);
    expect((await book.load(Date.now()))?.peers[0]?.n).toBe(3);
    vi.spyOn(book,'remove').mockRejectedValueOnce(new Error('storage'));
    await expect(host.remove(pending.id)).rejects.toThrow('storage');
    expect(sockets[1]!.frames).toHaveLength(0);
    expect((await book.load(Date.now()))?.peers[0]?.n).toBe(3);
    if(mode==='commit then throw') fail();
    const remove=vi.spyOn(owner,'remove');
    await host.remove(pending.id);
    expect(remove).toHaveBeenCalledWith(pending.id);
    saved.peers.shift();
    await host.restore(saved);
    expect(sockets).toHaveLength(2);
    expect(await second.read()).toMatchObject([{id:83,reason:2}]);
    expect((await book.load(Date.now()))?.peers).toEqual([]);
  }finally{host.close();controller.abort();await held;}
});
it('repeats restricted grants on rejoin and delivers a relay Stop to the page session',async()=>{
  const h=await runningBoard();
  await h.run(500);
  const stops=new MachineStopService({session:h.session,instance:'local',channel:null,locks:null});
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(stops.machine!));
  const machine=new DataView(digest).getUint32(0,true)||1;
  const {port1,port2}=new MessageChannel();
  await stops.attachPhone(port1);
  const {owner,book,controller,held}=fixture();
  const pc=await generate(),mobile=await generate();
  await book.create(pc);
  const pending=await book.pair({pub:mobile.pub,h:new Uint8Array(32),name:'phone',kind:2},Date.now());
  await book.confirm(pending.id,Date.now());
  const host=watchHost(owner,()=>{},()=>{},relayStops(port2));
  try{
    await host.restore(await book.load(Date.now()));
    const client=await phone(sockets[0]!,mobile,pc.pub);
    expect(await client.read()).toMatchObject([{id:82}]);
    for(const data of ['peer-joined','peer-signed-out','peer-joined']){
      sockets[0]!.onmessage!({data});
      expect(await client.read()).toMatchObject([{id:68,caps:7,capX:0,capY:0,capZ:0,
        stepMax:0,wheelSteps:0,holdMs:0,maxHold:0,armIdle:0}]);
      for(const id of [2,16]) expect(accepts(7,'relay',id)).toBe(false);
    }
    const row={id:4,action:4,machine,target:workerJobRun(h.session),opId:1};
    await client.write(row);
    // Concurrent seals can finish out of order. Verify the sender's allocation order.
    const socket=sockets[0]!;
    const receipts=[await socket.read()];
    await h.run(2000);
    receipts.push(await socket.read(),await socket.read());
    receipts.sort((a,b)=>counterOf(a)!-counterOf(b)!);
    for(const [index,bytes] of receipts.entries()){
      expect(await client.read(bytes)).toMatchObject([{id:66,opId:1,phase:index+1}]);
    }
    expect(h.session.snapshot.job?.phase).toBe('stopped');
    await client.write(row);
    expect(await client.read()).toMatchObject([{id:66,phase:3}]);
  }finally{
    host.close();controller.abort();await held;
    port1.close();port2.close();
  }
});
it.each([1,2,3])('sends end %i once and only to a session that saw the job',async arg=>{
  const {owner,book,controller,held}=fixture();
  const pc=await generate(),mobile=await generate();
  await book.create(pc);
  const pending=await book.pair({pub:mobile.pub,h:new Uint8Array(32),name:'phone',kind:2},Date.now());
  await book.confirm(pending.id,Date.now());
  const host=watchHost(owner,()=>{},()=>{throw new Error('packing');});
  try{
    await host.restore(await book.load(Date.now()));
    const sample=await firstReport(0);
    const socket=sockets[0]!;
    const first=await phone(socket,mobile,pc.pub);
    await first.read();
    const end={info:sample.info,jobName:'',ended:{jobRun:1,arg},
      status:{...sample.status,state:2,valid:0,posAge:0,trust:0,feed:0,progress:0,jobRun:0,x:0,y:0,z:0}};
    async function report(client:typeof first,value:typeof sample|typeof end){
      host.publish(value,0);
      await vi.advanceTimersByTimeAsync(100);
      return client.read();
    }
    expect(await report(first,sample)).toMatchObject([{id:71},{id:72},{id:65,jobRun:1}]);
    expect(await report(first,end)).toMatchObject([{id:71},{id:70,code:6,arg},{id:65,jobRun:0}]);
    expect(await report(first,end)).toMatchObject([{id:71},{id:65}]);
    await reconnect(socket,false);
    await vi.advanceTimersByTimeAsync(1000);
    const second=await phone(sockets[1]!,mobile,pc.pub);
    await second.read();
    expect(await report(second,end)).toMatchObject([{id:71},{id:65}]);
    expect(await report(second,sample)).toMatchObject([{id:71},{id:72},{id:65,jobRun:1}]);
  }finally{host.close();controller.abort();await held;}
});
it.each([4,36])('keeps Direct after losing the relay with features %i',async features=>{
  const {owner,book,controller,held}=fixture();
  const pc=await generate(),mobile=await generate();
  await book.create(pc);
  const pending=await book.pair({pub:mobile.pub,h:new Uint8Array(32),name:'phone',kind:2},Date.now());
  await book.confirm(pending.id,Date.now());
  const h=await runningBoard();
  const service=new MachineStopService({session:h.session,instance:'local',channel:null,locks:null});
  const {port1,port2}=new MessageChannel();
  await service.attachPhone(port1);
  const route=relayStops(port2);
  const page={postMessage:vi.fn(),close(){}} as unknown as MessagePort;
  route.enable(()=>page);
  const host=watchHost(owner,()=>{},()=>{},route);
  try{
    await host.restore(await book.load(Date.now()));
    const socket=sockets[0]!;
    const phoneSide=await phone(socket,mobile,pc.pub,{features});
    expect(await phoneSide.read()).toMatchObject([{id:82}]);
    const rt=new Socket('https://run.example/rt');
    sockets.pop();
    const channels=['rt','cmd','bulk'].map(label=>Object.assign(label==='rt'?rt:{close(){},send(){}},{
      label,readyState:'open',ordered:label!=='rt',maxRetransmits:label==='rt'?0:null,maxPacketLifeTime:null,
    }));
    page.onmessage!({data:{channels}} as MessageEvent);
    page.onmessage!({data:{offer:'v=0\r\n'}} as MessageEvent);
    expect(await phoneSide.read()).toMatchObject([{id:84,kind:1,negotiation:1}]);
    await phoneSide.write({id:37,negotiation:1,kind:2,part:0,parts:1,text:'v=0\r\n',length:5});
    page.onmessage!({data:{pairOk:true}} as MessageEvent);
    const ctx={axes:7,features,channel:'rt' as const};
    async function keep(probe:number){
      const bytes=await phoneSide.tx.send({...ctx,from:'phone'},[{id:1,probe,tickSeq:0,challenge:[0,0]}]);
      if(typeof bytes==='string') throw Error(bytes);
      rt.onmessage!({data:bytes.buffer});
      await phoneSide.rx.receive({...ctx,from:'pc'},1,await rt.read());
      expect(phoneSide.rows()).toMatchObject([{id:64,probe}]);
    }
    await keep(11);
    socket.onclose!();
    await vi.advanceTimersByTimeAsync(1500);
    expect(sockets).toHaveLength(1);
    await keep(12);
    const sample=await firstReport(0,h);
    expect(h.session.snapshot.job?.phase).toBe('running');
    host.publish(sample,0);
    await vi.advanceTimersByTimeAsync(100);
    await phoneSide.rx.receive({...ctx,from:'pc'},1,await rt.read());
    expect(phoneSide.rows()).toMatchObject([{id:71},{id:72},{id:65,state:3}]);
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(service.machine!));
    const machine=new DataView(hash).getUint32(0,true)||1;
    const pause=await phoneSide.tx.send({...ctx,from:'phone'},[{id:4,action:1,machine,opId:1,target:0}]);
    if(typeof pause==='string') throw Error(pause);
    rt.onmessage!({data:pause.buffer});
    await phoneSide.rx.receive({...ctx,from:'pc'},1,await rt.read());
    expect(phoneSide.rows()).toMatchObject([{id:66,opId:1,phase:expect.toBeOneOf([1,2])}]);
    await h.run(1500);
    expect(h.session.snapshot.job?.phase).toBe('paused');
    expect((await book.load(Date.now()))?.peers[0]?.n).toBe(2);
  }finally{host.close();controller.abort();await held;port1.close();port2.close();}
});

it('requires both peer-joined and a real Keep(0) exchange, then revokes on sign-out',async()=>{
  const {owner,book,controller,held}=fixture();
  const pc=await generate(),mobile=await generate();
  await book.create(pc);
  const pending=await book.pair({pub:mobile.pub,h:new Uint8Array(32),name:'phone',kind:2},Date.now());
  await book.confirm(pending.id,Date.now());
  const page={postMessage:vi.fn(),close(){}} as unknown as MessagePort;
  const post=vi.fn();
  const port={postMessage:post} as unknown as MessagePort;
  const route=relayStops(port);
  route.enable(()=>page,true);
  const host=watchHost(owner,()=>{},()=>{},route);
  try{
    await host.restore(await book.load(Date.now()));
    const socket=sockets[0]!;
    const client=await phone(socket,mobile,pc.pub,{features:5});
    expect(await client.read()).toMatchObject([{id:82}]);
    const rt=new Socket('https://run.example/rt'),cmd=new Socket('https://run.example/cmd');
    const channels=[rt,cmd,new Socket('https://run.example/bulk')].map((s,i)=>Object.assign(s,{
      label:['rt','cmd','bulk'][i],readyState:'open',ordered:i!==0,maxRetransmits:i===0?0:null,maxPacketLifeTime:null,
    }));
    page.onmessage!({data:{channels}} as MessageEvent);
    page.onmessage!({data:{pairOk:true}} as MessageEvent);
    const ctx={axes:7,features:5,channel:'rt' as const};
    const keep=await client.tx.send({...ctx,from:'phone'},[{id:1,probe:7,tickSeq:0,challenge:[0,0]}]);
    if(typeof keep==='string') throw Error(keep);
    rt.onmessage!({data:keep.buffer});
    const find=(kind:string)=>post.mock.calls.map(([m])=>m).reverse().find(m=>m.kind===kind);
    await vi.waitFor(()=>expect(find('records')).toBeDefined());
    const {session,pathGen}=find('records');
    const tick={id:64,probe:7,tickSeq:1,challenge:[1,2]};
    const bytes=pack({...ctx,from:'pc'},[tick]);
    port.onmessage!({data:{kind:'send',session,pathGen,channel:'rt',class:'state',bytes}} as MessageEvent);
    await client.rx.receive({...ctx,from:'pc'},1,await rt.read());
    expect(find('admission')).toMatchObject({allowed:false});
    const command={...ctx,channel:'cmd' as const};
    const grant={id:68,gen:73,caps:23,capX:432000,capY:0,capZ:0,maxHold:30,stepMax:10000,wheelSteps:0,armIdle:300,holdMs:250};
    port.onmessage!({data:{kind:'send',session,class:'command',channel:'cmd',bytes:pack({...command,from:'pc'},[{...grant,gen:72}])}} as MessageEvent);
    socket.onmessage!({data:'peer-joined'});
    expect(find('admission')).toMatchObject({allowed:true});
    port.onmessage!({data:{kind:'send',session,class:'command',channel:'cmd',bytes:pack({...command,from:'pc'},[grant])}} as MessageEvent);
    await client.rx.receive({...command,from:'pc'},1,await cmd.read());
    expect(client.rows()).toEqual([grant]);
    const arm={id:16,cmdId:1,machine:42,grantGen:73,tickSeq:1,challenge:[1,2]};
    const data=await client.tx.send({...command,from:'phone'},[arm]);
    if(typeof data==='string') throw Error(data);
    cmd.onmessage!({data:data.buffer});
    await vi.waitFor(()=>expect(find('records').channel).toBe('cmd'));
    expect(unpack({...command,from:'phone'},find('records').bytes)).toEqual([arm]);
    socket.onmessage!({data:'peer-signed-out'});
    socket.onmessage!({data:'peer-joined'});
    expect(find('admission')).toMatchObject({allowed:false});
  }finally{host.close();controller.abort();await held;}
});

it('repeats stop grants once after the first machine on pairing, reconnect and phone reopen',async()=>{
  const {owner,book,controller,held}=fixture();
  const pc=await generate(),mobile=await generate();
  await book.create(pc);
  const pending=await book.pair({pub:mobile.pub,h:new Uint8Array(32),name:'phone',kind:2},Date.now());
  await book.confirm(pending.id,Date.now());
  const {port1,port2}=new MessageChannel();
  const host=watchHost(owner,()=>{},()=>{},relayStops(port2));
  try{
    await host.restore(await book.load(Date.now()));
    const sample=await firstReport(0);
    for(let index=0;index<3;index++){
      if(index){
        await reconnect(sockets[index-1]!,false);
        await vi.advanceTimersByTimeAsync(1000);
      }
      const socket=sockets[index]!;
      const client=await phone(socket,mobile,pc.pub);
      expect(await client.read()).toMatchObject([{id:82}]);
      socket.onmessage!({data:'peer-joined'});
      const grants=await client.read();
      expect(grants).toMatchObject([{id:68,caps:7}]);
      host.publish(sample,0);
      await vi.advanceTimersByTimeAsync(100);
      expect(await client.read()).toMatchObject([{id:71},{id:72},{id:65}]);
      host.publish(sample,0);
      await vi.advanceTimersByTimeAsync(100);
      expect(await client.read()).toEqual(grants);
      expect(await client.read()).toMatchObject([{id:71},{id:65}]);
      await vi.advanceTimersByTimeAsync(100);
      expect(socket.frames).toHaveLength(0);
    }
  }finally{
    host.close();controller.abort();await held;
    port1.close();port2.close();
  }
});

it('confirms the current candidate once after hello and waits for the room before saving',async()=>{
  const {owner,book,controller,held}=fixture();
  const pc=await generate(),mobile=await generate();
  await book.create(pc);
  const p=await book.pair({pub:mobile.pub,h:new Uint8Array(32),name:'phone',kind:2,computerApproved:true},Date.now());
  await book.confirm(p.id,Date.now());
  const host=watchHost(owner,()=>{});
  try{
    await host.restore(await book.load(Date.now()));
    const ws=sockets[0]!;
    expect(ws.protocol).toBe('run-pendant.local.v2');
    expect(ws.path).toContain('/local/s/');
    ws.onopen!();
    ws.onmessage!({data:'candidate:one'});
    ws.onmessage!({data:'left:one'});
    ws.onmessage!({data:'candidate:two'});
    const client=await phone(ws,mobile,pc.pub,{candidate:'two'});
    expect(await ws.read()).toBe('confirm:two');
    expect((await book.load(Date.now()))!.peers[0]!.n).toBe(1);
    ws.onmessage!({data:'peer-joined'});
    expect(await client.read()).toMatchObject([{id:82,n:2}]);
    expect((await book.load(Date.now()))!.peers[0]!.n).toBe(2);
  }finally{host.close();controller.abort();await held;}
});

it('keeps an existing login phone watching beside a new computer-approved pairing',async()=>{
  const {owner,book,controller,held}=fixture();
  const pc=await generate(),mobile=await generate();
  const host=watchHost(owner,()=>{});
  try{
    await book.create(pc);
    for(const local of [false,true]){
      const pub=local?(await generate()).pub:mobile.pub;
      const p=await book.pair({pub,h:new Uint8Array(32),name:'phone',kind:2,
        ...(local?{computerApproved:true as const}:{})},Date.now());
      await book.confirm(p.id,Date.now());
    }
    await host.restore(await book.load(Date.now()));
    const socket=sockets.find(s=>s.protocol==='run-pendant.v2')!;
    expect(socket.path).toMatch(/^\/api\/pendant\/s\//);
    expect(sockets.some(s=>s.protocol==='run-pendant.local.v2')).toBe(true);
    const client=await phone(socket,mobile,pc.pub);
    expect(await client.read()).toMatchObject([{id:82,n:2}]);
    socket.onmessage!({data:'peer-joined'});
    expect(await client.read()).toMatchObject([{id:68,caps:1}]);
    host.publish(await firstReport(0),0);
    await vi.advanceTimersByTimeAsync(100);
    expect(await client.read()).toMatchObject([{id:71},{id:72},{id:65,state:3}]);
  }finally{host.close();controller.abort();await held;}
});

it.each([
  {local:true,offer:5,features:0},
  {local:true,offer:37,features:32},
  {local:false,offer:5,features:5},
  {local:false,offer:37,features:37},
])('selects $features for offer $offer (computerApproved $local), and the room grant only without control',async({local,offer,features})=>{
  const {owner,book,controller,held}=fixture();
  const pc=await generate(),mobile=await generate();
  await book.create(pc);
  const pending=await book.pair({pub:mobile.pub,h:new Uint8Array(32),name:'phone',kind:2,
    ...(local?{computerApproved:true as const}:{})},Date.now());
  await book.confirm(pending.id,Date.now());
  const page=vi.fn(()=>({postMessage:vi.fn(),close(){}} as unknown as MessagePort));
  const route=relayStops({postMessage:vi.fn()} as unknown as MessagePort);
  route.enable(page,true);
  const host=watchHost(owner,()=>{},()=>{},route);
  try{
    await host.restore(await book.load(Date.now()));
    const ws=sockets[0]!;
    if(local){
      ws.onopen!();
      ws.onmessage!({data:'candidate:one'});
    }
    const client=await phone(ws,mobile,pc.pub,{offer,features,...(local?{candidate:'one'}:{})});
    if(local) expect(await ws.read()).toBe('confirm:one');
    ws.onmessage!({data:'peer-joined'});
    expect(await client.read()).toMatchObject([{id:82,n:2}]);
    expect(page).toHaveBeenCalledTimes(local?0:1);
    // A controlling phone gets its grants from the machine alone. The room's own would take jogging away again.
    host.publish(await firstReport(0),0);
    await vi.advanceTimersByTimeAsync(100);
    expect(((await client.read())[0] as {id:number}).id).toBe(features & 1?71:68);
  }finally{host.close();controller.abort();await held;}
});

it.each([0,32])('only a viewer offering stop detail gets the companion, features %i',async features=>{
  const {owner,book,controller,held}=fixture();
  const pc=await generate(),mobile=await generate();
  await book.create(pc);
  const pending=await book.pair({pub:mobile.pub,h:new Uint8Array(32),name:'phone',kind:2},Date.now());
  await book.confirm(pending.id,Date.now());
  const host=watchHost(owner,()=>{},()=>{throw Error('packing');});
  try{
    await host.restore(await book.load(Date.now()));
    const sample=await firstReport(0);
    const client=await phone(sockets[0]!,mobile,pc.pub,{features});
    await client.read();
    const report={...sample,status:{...sample.status,state:4},stopKind:{kind:2,tool:12}};
    host.publish(report,0);
    await vi.advanceTimersByTimeAsync(100);
    const rows=await client.read();
    expect(rows.at(-1)).toMatchObject({id:65,state:4});
    if(features) expect(rows.at(-2)).toEqual({id:74,statusSeq:(rows.at(-1) as {seq:number}).seq,kind:2,tool:12});
    else expect(rows).toMatchObject([{id:71},{id:72},{id:65}]);
  }finally{host.close();controller.abort();await held;}
});
