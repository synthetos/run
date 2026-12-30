import { expect } from 'vitest';
import { start } from '../../src/cloud/pendantV2/noise.ts';
import { aes, digest, generate, type Bytes } from '../../src/cloud/pendantV2/crypto.ts';
import { watchRoom, confirmWatch } from '../../src/cloud/pendantV2/watchSession.ts';
import { PairBook } from '../../src/cloud/pendantV2/pairBook.ts';
import type { Snapshot } from '../../src/cloud/pendantV2/pairStore.ts';
import type { localRelay } from './relay.ts';
import { fresh, hmac } from './primitives.ts';
import { Sender } from '../../../../packages/pendant-wire/src/frames.ts';
import { Receiver } from '../../../../packages/pendant-wire/src/receiver.ts';
import type { decodeStructure } from '../../../../packages/pendant-wire/src/index.ts';

type Row = NonNullable<ReturnType<typeof decodeStructure>>;
type Keys = Awaited<ReturnType<Awaited<ReturnType<typeof start>>['finish']>>;
type Local = Awaited<ReturnType<typeof generate>>;
const label = (s:string, ...data:Bytes[]) =>
  new Uint8Array([...new TextEncoder().encode('run-pendant '+s), ...data.flatMap(b=>Array.from(b))]);

async function room(key:Bytes, session=0) {
  const j = await hmac(key,label('v2 join',new Uint8Array(session?[0,0,0,session]:[])));
  return Buffer.from(await digest(label('room',await digest(j)))).subarray(0,16).toString('base64url');
}

// Node's built-in WebSocket connects only to the Dart test listener (adb forward on Android).
async function socket() {
  const ws = new WebSocket('ws://127.0.0.1:39726/');
  ws.binaryType = 'arraybuffer';
  const queue:Bytes[] = [];
  let wake: (()=>void) | undefined;
  let closed = false;
  ws.onmessage = e => {
    if (!(e.data instanceof ArrayBuffer) || e.data.byteLength > 2048 || queue.length >= 16) {
      closed = true;
      ws.close();
    } else queue.push(new Uint8Array(e.data));
    wake?.();
  };
  ws.onclose = ws.onerror = () => { closed=true; wake?.(); };
  await new Promise<void>((resolve,reject)=>{
    ws.onopen = () => resolve();
    wake = () => reject(new Error('Dart listener unavailable'));
  });
  async function next(timeoutMs=10000) {
    if (!queue.length && !closed) {
      await new Promise<void>((resolve,reject)=>{
        const timer = setTimeout(()=>reject(new Error('Dart timeout')),timeoutMs);
        wake = () => { clearTimeout(timer); resolve(); };
      });
    }
    const b = queue.shift();
    if (!b) throw new Error('Dart closed');
    return b;
  }
  return {next, write:(b:Bytes)=>ws.send(b), close:()=>ws.close()};
}
type Wire = Awaited<ReturnType<typeof socket>>;

export async function channel(w:Wire, keys:Keys, relay?:Awaited<ReturnType<typeof localRelay>>) {
  const sender = new Sender((await aes(keys.sendKey)).seal);
  const batch:Row[] = [];
  const copies:Row[] = [];
  const rx = new Receiver((await aes(keys.receiveKey)).open,{
    deliver(records){
      for(const row of records){
        if(!relay) batch.push(row);
        else relay.dispatchRelay(row,value=>batch.push(value),value=>batch.push(value));
      }
    }, end:w.close,
    reply(record,kind){ if (kind==='copy') copies.push(record); },
  });
  const ctx = {channel:'relay',features:0,axes:7} as const;
  async function read(id?:number) {
    await rx.receive({...ctx,from:'phone'},1,await w.next());
    const record = batch.shift();
    if (!record || (id!==undefined && record.id !== id) || batch.length) throw new Error('Expected single record '+id);
    return record;
  }
  async function readCopy() {
    await rx.receive({...ctx,from:'phone'},1,await w.next());
    const copy=copies.shift();
    if (copy?.id!==4 || copies.length || batch.length) throw new Error('Expected a repeated stop request');
    return copy;
  }
  async function send(...records:unknown[]) {
    const frame = await sender.send({...ctx,from:'pc'},records);
    if (typeof frame === 'string') throw new Error(frame);
    w.write(frame);
  }
  return {read,readCopy,send,close:w.close};
}

async function pair(w:Wire,local:Local,psk:Bytes) {
  const noise = await start({pc:true,mode:'pair',room:await room(psk),local,psk});
  w.write(await noise.write(new Uint8Array([2,2,0,0,0,0,0,0])));
  const answer = await noise.read(await w.next());
  expect(answer[1]).toBe(3);
  const nonce = fresh(32);
  w.write(await noise.write(nonce));
  const keys = await noise.finish();
  const c = await channel(w,keys);
  const reveal = await c.read(32);
  const phone = new Uint8Array(reveal.nonce as number[]);
  expect(await digest(label('v2 sas commit',phone))).toEqual(answer.slice(8));
  const hash = await digest(label('v2 sas',keys.h,nonce,phone));
  // Test-only out-of-band comparator stands in for the two matching screens.
  expect(await w.next()).toEqual(new Uint8Array([ ...new TextEncoder().encode(
    String(new DataView(hash.buffer).getUint32(0)%1000000).padStart(6,'0')) ]));
  await c.send({id:80,answer:1});
  expect((await c.read(33)).answer).toBe(1);
  await c.send({id:81,length:3,pcName:'Mac'});
  await c.read(34);
  await c.send({id:83,reason:1});
  return keys;
}

async function pairedBook(local:Local,keys:Keys) {
  let stored:Snapshot|null=null;
  const book=new PairBook({
    async read(){return structuredClone(stored);},
    async commit(_,data){stored=structuredClone(data);},
  },'pc',()=> 'local');
  await book.create(local);
  const peer=await book.pair({kind:3,pub:keys.remote,h:keys.h,name:'sim'},Date.now());
  await book.confirm(peer.id,Date.now());
  return book;
}

export async function connect(key:string,dialFirst?:typeof localRelay) {
  const w = await socket();
  try {
    const local = await generate();
    const paired = await pair(w,local,new Uint8Array(Buffer.from(key,'hex')));
    const book=await pairedBook(local,paired);
    async function establish(dial?:typeof localRelay) {
      const saved=(await book.load(Date.now()))!;
      const peer=saved.peers[0]!;
      const session=await watchRoom(saved.local,peer);
      const relay=dial ? await dial(session.hash) : undefined;
      const wire=relay ?? (peer.n===1 ? w : await socket());
      try {
        const first=await wire.next(45000);
        const accepted=relay?await relay.handshake(()=>session.accept(first)):await session.accept(first);
        wire.write(accepted.response);
        const c=await channel(wire,accepted.keys,relay);
        const probe=await confirmWatch(peer.n,await c.read(35),async n=>{
          await book.saveCounter(peer.id,n,Date.now());
        },c.send);
        return {...c,relay,probe,nonce:Buffer.from(accepted.nonce).toString('hex')};
      } catch(error){wire.close();throw error;}
    }
    const first=await establish(dialFirst);
    if (dialFirst) w.close();
    return {...first,reconnect:establish};
  } catch (error) {
    w.close();
    throw error;
  }
}
