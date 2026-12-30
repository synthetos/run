import {watchRoom,confirmWatch} from '../../src/cloud/pendantV2/watchSession.ts';
import type {PairBook} from '../../src/cloud/pendantV2/pairBook.ts';
import {aes,type Bytes} from '../../src/cloud/pendantV2/crypto.ts';
import {Receiver} from '../../../../packages/pendant-wire/src/receiver.ts';
import {Sender} from '../../../../packages/pendant-wire/src/frames.ts';
import {firstReport} from './firstReport.ts';

// A single read-only simulator exchange. No motion or grant path.
export async function watchOnce(book:PairBook,id:string) {
  const data=await book.load(Date.now());
  const peer=data?.peers.find(row=>row.id===id);
  if(!data || !peer || peer.n!==1) throw new Error('Pair not stored');
  const offer=await watchRoom(data.local,peer);
  const label=new TextEncoder().encode('run-pendant room');
  const bytes=await crypto.subtle.digest('SHA-256',new Uint8Array([...label,...offer.hash]));
  const token=(b:Bytes)=>btoa(String.fromCharCode(...b)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
  const room=token(new Uint8Array(bytes).slice(0,16));
  const ws=new WebSocket('ws://127.0.0.1:39727/api/pendant/s/'+room+'/pc',['run-pendant.v2',token(offer.hash)]);
  ws.binaryType='arraybuffer';
  const timer=setTimeout(()=>ws.close(),20000);
  const next=()=>new Promise<Bytes>((resolve,reject)=>{
    if(ws.readyState>1) return reject(new Error('Closed'));
    ws.onclose=ws.onerror=()=>reject(new Error('Closed'));
    ws.onmessage=({data})=>{
      if(data==='peer-joined') return;
      if(data instanceof ArrayBuffer && data.byteLength<=2048) resolve(new Uint8Array(data));
      else reject(new Error('Invalid input'));
    };
  });
  try {
    const accepted=await offer.accept(await next());
    const sender=new Sender((await aes(accepted.keys.sendKey)).seal);
    let row:{id:number;probe?:unknown}|undefined;
    const receiver=new Receiver((await aes(accepted.keys.receiveKey)).open,{
      deliver:rows=>{row=rows.length===1?rows[0]:undefined;},end:()=>ws.close(),
    });
    const ctx={features:0,axes:0,channel:'relay' as const};
    async function read(){
      await receiver.receive({...ctx,from:'phone'},1,await next());
      if(!row) throw new Error('Missing record');
      return row;
    }
    async function send(...rows:unknown[]) {
      const frame=await sender.send({...ctx,from:'pc'},rows);
      if(typeof frame==='string') throw new Error(frame);
      ws.send(frame);
    }
    ws.send(accepted.response);
    const probe=await confirmWatch(1,await read(),async n=>{await book.saveCounter(id,n,Date.now());},send);
    const {info,status}=await firstReport(probe);
    ctx.axes=info.axes;
    await send(info,status);
    if((await read()).id!==1) throw new Error('Missing Keep');
  }finally{clearTimeout(timer);ws.close();}
}
