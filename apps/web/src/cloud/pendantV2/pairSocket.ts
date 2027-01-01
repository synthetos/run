import type { Bytes } from './crypto.ts';
export class CodeExpired extends Error {}
export const scannedTwice=new Error('scanned twice');
type Ui={local?:boolean;origin:string; signal:AbortSignal; show(matrix:boolean[][]|null):void};
type Offer={room:string; hash:string; matrix:boolean[][]};
export function open(ui:Ui,offer:Offer) {
  const protocol=ui.local?'run-pendant.local.v2':'run-pendant.v2';
  const url=new URL((ui.local?'/api/pendant/local/p/':'/api/pendant/p/')+offer.room+'/pc',ui.origin);
  url.protocol=url.protocol==='https:'?'wss:':'ws:';
  const ws=new WebSocket(url,[protocol,offer.hash]);
  ws.binaryType='arraybuffer';
  const end=new AbortController();
  const signal=AbortSignal.any([ui.signal,end.signal]);
  let timer:ReturnType<typeof setTimeout>;
  const timeout=(ms:number)=>{clearTimeout(timer);timer=setTimeout(()=>end.abort(),ms);};
  const expires=()=>end.abort(new CodeExpired());
  const lifetime=setTimeout(expires,120000);
  let typing:ReturnType<typeof setTimeout>;
  const queue:Bytes[]=[];
  let ready:(()=>void)|undefined;
  let joined=false;
  const close=()=>{clearTimeout(lifetime);clearTimeout(typing);clearTimeout(timer);if(!joined) ui.show(null);ws.close();ready?.();};
  signal.addEventListener('abort',close,{once:true});
  ws.onopen=()=>{
    if(signal.aborted || ws.protocol!==protocol) return end.abort();
    ui.show(offer.matrix);
  };
  ws.onmessage=({data})=>{
    if(signal.aborted) return;
    if(ui.local && data==='scanned-twice') return end.abort(scannedTwice);
    if(!joined && data==='peer-joined'){
      if(ui.local) typing=setTimeout(expires,60000);
      joined=true;
      ui.show(null);
      timeout(10000);
    } else if(joined && data instanceof ArrayBuffer && data.byteLength<=2048 && queue.length<4) {
      queue.push(new Uint8Array(data));
    } else return end.abort();
    ready?.();
  };
  ws.onerror=()=>end.abort();
  ws.onclose=event=>{
    // The relay starts its offer and entry clocks before notification reaches us.
    if(ui.local && (event.code===4001 || event.code===4003)) expires();
    else end.abort();
  };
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
    saving(){
      signal.throwIfAborted();
      clearTimeout(lifetime);
      clearTimeout(typing);
      timeout(10000);
      ws.send('saving');
    },
    send(bytes:Bytes){signal.throwIfAborted();ws.send(bytes);},
  };
}
