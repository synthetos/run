import type { Bytes } from './crypto.ts';
export class CodeExpired extends Error {}
const protocol='run-pendant.v2';
type Ui={origin:string; signal:AbortSignal; show(matrix:boolean[][]|null):void};
type Offer={room:string; hash:string; matrix:boolean[][]};
export function open(ui:Ui,offer:Offer) {
  const url=new URL('/api/pendant/p/'+offer.room+'/pc',ui.origin);
  url.protocol=url.protocol==='https:'?'wss:':'ws:';
  const ws=new WebSocket(url,[protocol,offer.hash]);
  ws.binaryType='arraybuffer';
  const end=new AbortController();
  const signal=AbortSignal.any([ui.signal,end.signal]);
  let timer:ReturnType<typeof setTimeout>;
  const timeout=(ms:number)=>{clearTimeout(timer);timer=setTimeout(()=>end.abort(),ms);};
  timer=setTimeout(()=>end.abort(new CodeExpired()),120000);
  const queue:Bytes[]=[];
  let ready:(()=>void)|undefined;
  let joined=false;
  const close=()=>{clearTimeout(timer);if(!joined) ui.show(null);ws.close();ready?.();};
  signal.addEventListener('abort',close,{once:true});
  ws.onopen=()=>{
    if(signal.aborted || ws.protocol!==protocol) return end.abort();
    ui.show(offer.matrix);
  };
  ws.onmessage=({data})=>{
    if(signal.aborted) return;
    if(!joined && data==='peer-joined'){
      joined=true;
      ui.show(null);
      timeout(10000);
    } else if(joined && data instanceof ArrayBuffer && data.byteLength<=2048 && queue.length<4) {
      queue.push(new Uint8Array(data));
    } else return end.abort();
    ready?.();
  };
  ws.onclose=ws.onerror=()=>end.abort();
  const wait=async()=>{
    signal.throwIfAborted();
    await new Promise<void>(resolve=>{ready=resolve;});
    signal.throwIfAborted();
  };
  return {
    signal,timeout,close:()=>end.abort(),
    async joined(){if(!joined) await wait();signal.throwIfAborted();},
    async next(){
      if(!queue.length) await wait();
      signal.throwIfAborted();
      return queue.shift()!;
    },
    send(bytes:Bytes){signal.throwIfAborted();ws.send(bytes);},
  };
}
