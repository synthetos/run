import { agree, digest, type Bytes } from './crypto.ts';
import { start } from './noise.ts';
export class InvalidOffer extends Error {}
import type { Local, Pair } from './pairStore.ts';

const label=(text:string)=>new TextEncoder().encode('run-pendant '+text);
const hmac={name:'HMAC',hash:'SHA-256',length:256};

async function rendezvous(local:Local,peer:Pair) {
  const z=await agree(local.key,peer.pub);
  try {
    const material=await crypto.subtle.importKey('raw',z,'HKDF',false,['deriveKey']);
    return await crypto.subtle.deriveKey({
      name:'HKDF',hash:'SHA-256',salt:peer.h,info:label('v2 rendezvous'),
    },material,hmac,false,['sign']);
  } finally { z.fill(0); }
}

// The caller loads this peer from the live account's PairBook. The room
// identifier is computed locally and is never taken from a relay notice.
export async function watchRoom(local:Local,stored:Pair) {
  const peer=structuredClone(stored);
  if (peer.state!=='confirmed' || peer.h.length!==32 || !Number.isInteger(peer.n) ||
    peer.n<1 || peer.n>=0xffffffff) throw new RangeError();
  const key=await rendezvous(local,peer);
  const counter=new Uint8Array(4);
  new DataView(counter.buffer).setUint32(0,peer.n);
  const proof=new Uint8Array(await crypto.subtle.sign(hmac,key,new Uint8Array([...label('v2 join'),...counter])));
  const hash=await digest(proof);
  proof.fill(0);
  const id=(await digest(new Uint8Array([...label('room'),...hash]))).slice(0,16);
  const room=btoa(String.fromCharCode(...id)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
  let used=false;
  async function accept(first:Bytes,direct=false,control=false) {
    if (used) throw new Error('Already opened');
    used=true;
    const handshake=await start({pc:true,mode:'session',local,room,remote:peer.pub,kind:peer.kind});
    let features=0;
    try {
      const data=await handshake.read(first);
      if(direct && peer.kind!==1) features=data[4]! & 4;
      if(features && control) features|=data[4]! & 1;
      if(peer.kind!==1) features|=data[4]! & 32;
    }
    catch {throw new InvalidOffer();}
    const sid=crypto.getRandomValues(new Uint8Array(16));
    const response=await handshake.write(new Uint8Array([2,0,0,0,features,0,0,0,...sid]));
    return {response,features,session:Array.from(sid,b=>b.toString(16).padStart(2,'0')).join(''),keys:await handshake.finish(),nonce:sid.slice(0,8)};
  }
  return {hash,accept};
}

export async function confirmWatch(n:number,hello:{id:number;probe?:unknown},
  commit:(next:number)=>Promise<void>,send:(row:{id:82;n:number})=>Promise<void>) {
  if (!Number.isInteger(n) || n<1 || n>=0xffffffff || hello.id!==35 || typeof hello.probe!=='number' ||
    !Number.isInteger(hello.probe) || hello.probe<0 || hello.probe>65535) throw new RangeError();
  await commit(n+1);
  await send({id:82,n:n+1});
  return hello.probe;
}
