import {afterEach, expect, it, vi} from 'vitest';
import {Sender} from '../../../packages/pendant-wire/src/frames.ts';
import {Receiver} from '../../../packages/pendant-wire/src/receiver.ts';
import {aes, digest, generate, type Bytes} from '../src/cloud/pendantV2/crypto.ts';
import {start} from '../src/cloud/pendantV2/noise.ts';
import {PairBook} from '../src/cloud/pendantV2/pairBook.ts';
import type {Snapshot} from '../src/cloud/pendantV2/pairStore.ts';
import {pairAndroid} from '../src/pendant-worker/pairAndroid.ts';
import * as qr from '../src/pendant-worker/pairCode.ts';

const context = {channel:'relay',features:0,axes:7} as const;
const room = 'A'.repeat(22);

class Relay {
  protocol = 'run-pendant.v2';
  onopen?:()=>void;
  onmessage?:(event:{data:unknown})=>void;
  onclose?:()=>void;
  close = vi.fn();
  private queue:Bytes[] = [];
  private wake?:()=>void;

  constructor() {
    queueMicrotask(()=>{
      this.onopen?.();
      this.onmessage?.({data:'peer-joined'});
    });
  }

  send(bytes:Bytes) {
    this.queue.push(bytes.slice());
    this.wake?.();
  }

  async next() {
    if(!this.queue.length) await new Promise<void>(resolve=>{this.wake=resolve;});
    return this.queue.shift()!;
  }

  reply(bytes:Bytes) { this.onmessage?.({data:bytes.slice().buffer}); }
}

async function identify(socket:Relay,psk:Bytes,kind:number) {
  const noise=await start({mode:'pair',pc:false,room,local:await generate(),psk});
  await noise.read(await socket.next());
  const nonce=crypto.getRandomValues(new Uint8Array(32));
  const label=new TextEncoder().encode('run-pendant v2 sas commit');
  const commitment=await digest(new Uint8Array([...label,...nonce]));
  socket.reply(await noise.write(new Uint8Array([2,kind,0,0,0,0,0,0,...commitment])));
  return {noise,nonce};
}

async function phone(socket:Relay,psk:Bytes) {
  const {noise,nonce}=await identify(socket,psk,2);
  await noise.read(await socket.next());
  const keys=await noise.finish();
  const tx=new Sender((await aes(keys.sendKey)).seal);
  const received:Record<string,unknown>[]=[];
  const rx=new Receiver((await aes(keys.receiveKey)).open,{
    end:()=>{throw new Error('Invalid PC record');},
    deliver:rows=>{received.push(...rows);},
  });
  async function send(record:unknown) {
    const frame=await tx.send({...context,from:'phone'},[record]);
    if(typeof frame==='string') throw new Error(frame);
    socket.reply(frame);
  }
  async function read() {
    await rx.receive({...context,from:'pc'},1,await socket.next());
    return received.shift();
  }
  await send({id:32,nonce:[...nonce]});
  return {send,read};
}

function storage(failRead:boolean) {
  let stored:Snapshot|null=null;
  let failed=false;
  const book=new PairBook({
    async commit(_,next){stored=structuredClone(next);},
    async read(){
      if(failRead && !failed && stored?.peers[0]?.state==='pending'){
        failed=true;
        return null;
      }
      return structuredClone(stored);
    },
  },'pc',()=> 'trial');
  return {book,failed:()=>failed};
}

async function respond(fault:string,peer:Awaited<ReturnType<typeof phone>>,socket:Relay,book:PairBook) {
  if(fault==='timeout') return vi.advanceTimersByTimeAsync(60000);
  if(fault==='early close') return socket.onclose!();
  if(fault==='PC No') return;
  await peer.send({id:33,answer:fault.startsWith('phone No')?2:1});
  // The app closes its socket right after a No, while the answer is still being decrypted.
  if(fault==='phone No and close'){
    // A browser empties its microtasks between two socket events; decryption takes longer than that.
    for(let i=0;i<10;i++) await null;
    return socket.onclose!();
  }
  if(fault!=='lost ack' && fault!=='slow confirm') return;
  expect(await peer.read()).toMatchObject({id:81,pcName:'Mac'});
  if(fault==='lost ack') return socket.onclose!();
  const save=book.confirm.bind(book);
  vi.spyOn(book,'confirm').mockImplementation(async(id,now)=>{
    socket.onclose!();
    return save(id,now);
  });
  await peer.send({id:34,ok:1});
}

afterEach(()=>{
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each(['PC No','phone No','phone No and close','timeout','read-back','early close','lost ack','slow confirm','kind 1'])(
  'PC pairing through the phone exchange: %s',async fault=>{
    vi.useFakeTimers({toFake:['setTimeout','clearTimeout']});
    const db=storage(fault==='read-back');
    let ready!:(socket:Relay)=>void;
    const opened=new Promise<Relay>(resolve=>{ready=resolve;});
    let secret!:Bytes;
    vi.spyOn(qr,'pairCode').mockImplementation(async(_,key)=>{
      secret=key.slice();
      return {room,hash:'trial',matrix:[[true]]};
    });
    vi.stubGlobal('WebSocket',function Socket(){
      const socket=new Relay();
      ready(socket);
      return socket;
    });
    const compare=vi.fn(async(_code:string,_kind:2|3)=>fault!=='PC No');
    const result=pairAndroid(db.book,{
      signal:new AbortController().signal,origin:'https://run.example',pcName:'Mac',
      compare,show:vi.fn(),
    });
    const outcome=fault==='slow confirm'
      ? expect(result).resolves.toMatchObject({state:'confirmed',kind:2})
      : expect(result).rejects.toThrow(/ No/.test(fault)?'Declined':/^(?!Declined)/);
    const socket=await opened;
    if(fault==='kind 1'){
      await identify(socket,secret,1);
      await outcome;
      expect(compare).not.toHaveBeenCalled();
      expect((await db.book.load(Date.now()))?.peers).toEqual([]);
      expect(socket.close).toHaveBeenCalledOnce();
      return;
    }
    const peer=await phone(socket,secret);
    expect(await peer.read()).toMatchObject({id:80,answer:fault==='PC No'?2:1});
    expect(compare).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^\d{6}$/),2);
    await respond(fault,peer,socket,db.book);
    await outcome;
    expect(db.failed()).toBe(fault==='read-back');
    expect(socket.close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    const current=await db.book.load(Date.now());
    if(fault==='slow confirm') expect(current?.peers[0]?.state).toBe('confirmed');
    else {
      expect(current?.peers.some(p=>p.state==='confirmed')).toBe(false);
      if(fault!=='read-back') expect(current?.peers).toEqual([]);
      expect((await db.book.load(Date.now()+10001))?.peers).toEqual([]);
    }
  });
