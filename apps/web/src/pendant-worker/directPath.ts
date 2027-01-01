import {localStream,answerStream,type Signal} from './signals.ts';
import type {Bytes} from '../cloud/pendantV2/crypto.ts';

export type DirectChannel='rt'|'cmd'|'bulk';
type Hooks={
  state:(gen:number,direct:boolean,relay:boolean)=>void;
  failed:()=>void;
  input:(channel:DirectChannel,gen:number,bytes:Bytes)=>Promise<void>;
  signal:(row:Signal)=>Promise<void>;
};
type Timer=ReturnType<typeof setTimeout>;

function correctOptions(c:RTCDataChannel){
  if(c.maxPacketLifeTime!==null) return false;
  return c.label==='rt'?c.ordered===false && c.maxRetransmits===0:
    c.ordered===true && c.maxRetransmits===null;
}

class Path {
  readonly #page:()=>MessagePort;
  readonly #hooks:Hooks;
  readonly #channels=new Map<DirectChannel,RTCDataChannel>();
  #port:MessagePort|undefined;
  #receive?:ReturnType<typeof answerStream>;
  #gen=0;
  #id=0;
  #relay=true;
  #ready=false;
  #up=false;
  #pairOk=false;
  #closed=false;
  #probe:number|undefined;
  #timer:Timer|undefined;
  #until=0;
  #retryAt=0;
  #early=true;
  #immediateAt=0;
  constructor(page:()=>MessagePort,hooks:Hooks){
    this.#page=page;
    this.#hooks=hooks;
    this.#start();
  }
  up(){return this.#up;}
  current(gen:number){return this.#ready && gen===this.#gen;}
  generation(){return this.#gen;}
  network(retry=false){
    if(this.#port || !this.#relay || this.#closed) return;
    if(retry){
      const now=performance.now();
      if(now<this.#immediateAt) return;
      this.#immediateAt=now+30000;
    }
    this.#start();
  }
  relayActivity(){
    if(!this.#early || this.#port || performance.now()<this.#retryAt) return;
    this.#early=false;
    this.network();
  }
  relayLost(){
    if(!this.#up) return false;
    this.#relay=false;
    this.#hooks.state(this.#gen,true,false);
    return true;
  }
  close(){
    this.#closed=true;
    clearTimeout(this.#timer);
    this.#drop();
  }
  #drop(){
    if(!this.#port) return;
    clearTimeout(this.#timer);
    const port=this.#port;
    this.#port=undefined;
    this.#pairOk=this.#up=this.#ready=false;
    this.#probe=undefined;
    this.#hooks.state(++this.#gen,false,this.#relay);
    for(const c of this.#channels.values()) c.close();
    this.#channels.clear();
    port.postMessage({close:true});
    port.close();
    if(this.#closed) return;
    if(!this.#relay) return this.#hooks.failed();
    this.#retryAt=performance.now()+5000;
    this.#timer=setTimeout(()=>this.network(),30000);
  }
  #start(){
    clearTimeout(this.#timer);
    if(++this.#id>65535) return this.#hooks.failed();
    const gen=++this.#gen;
    const port=this.#port=this.#page();
    const fail=()=>{if(gen===this.#gen) this.#drop();};
    this.#receive=answerStream(this.#id,m=>port.postMessage(m));
    let tail=Promise.resolve();
    const stream=localStream(this.#id,row=>{
      tail=tail.then(async()=>{
        if(gen!==this.#gen) return;
        await this.#hooks.signal(row);
        if(gen===this.#gen && row.kind===1 && row.part===0) this.#deadline(fail);
      }).catch(fail);
    });
    this.#deadline(fail);
    const pair=(ok:boolean)=>{
      this.#pairOk=ok;
      if(!ok && this.#up){
        // Retire the generation before retrying. The machine worker disarms on path loss.
        this.#drop();
        this.network(true);
      }
    };
    port.onmessageerror=fail;
    port.onmessage=({data})=>{
      if(gen!==this.#gen) return;
      try{
        if(data?.channels) this.#attach(data.channels,gen,fail);
        else if(typeof data?.pairOk==='boolean') pair(data.pairOk);
        else if(typeof data?.offer==='string') stream.offer(data.offer);
        else if(typeof data?.candidate==='string') stream.candidate(data.candidate);
        else{
          const retry=this.#up && data?.failed===true;
          fail();
          if(retry) this.network(true);
        }
      }catch{fail();}
    };
  }
  #deadline(fail:()=>void){
    clearTimeout(this.#timer);
    this.#until=performance.now()+5000;
    if(!this.#up) this.#timer=setTimeout(fail,5000);
  }
  #attach(channels:RTCDataChannel[],gen:number,fail:()=>void){
    const ready=()=>{
      if(gen!==this.#gen || this.#ready) return;
      if(channels.every(c=>c.readyState==='open')){
        this.#ready=true;
        this.#hooks.state(gen,true,this.#relay);
      }
    };
    if(this.#channels.size || !channels.every(correctOptions) || channels.map(c=>c.label).join(',')!=='rt,cmd,bulk'){
      for(const c of channels) c.close();
      return fail();
    }
    for(const channel of channels){
      const label=channel.label as DirectChannel;
      this.#channels.set(label,channel);
      channel.binaryType='arraybuffer';
      channel.onopen=ready;
      channel.onclose=channel.onerror=fail;
      channel.onmessage=({data})=>{
        if(this.#closed) return;
        if(!(data instanceof ArrayBuffer) || data.byteLength>2048) return fail();
        // Authentication can finish after retirement. Only a Stop can pass then.
        const received=this.#hooks.input(label,gen,new Uint8Array(data));
        if(label==='bulk') void received.then(fail,fail);
      };
    }
    ready();
  }
  answer(row:Signal){
    if(!this.#port) return;
    try{
      const result=this.#receive?.(row);
      if(result==='superseded'){
        this.#id=row.negotiation;
        this.#drop();
        this.network(true);
      }else if(result==='declined') this.#drop();
    }catch{this.#hooks.failed();}
  }
  keep(gen:number,probe:number,seq:number){
    if(!this.#up && this.current(gen) && seq===0) this.#probe=probe;
  }
  tick(gen:number,probe:number,bytes:Bytes){
    if(!this.current(gen) || !this.#pairOk) return false;
    if(!this.#up && performance.now()>=this.#until){
      this.#drop();
      return false;
    }
    if(!this.#up && this.#probe!==probe) return false;
    if(!this.send('rt',gen,bytes)) return false;
    this.#up=true;
    this.#early=true;
    clearTimeout(this.#timer);
    return true;
  }
  send(label:DirectChannel,gen:number,bytes:Bytes){
    if(!this.current(gen) || !this.#pairOk) return false;
    const channel=this.#channels.get(label)!;
    try{
      if(channel.readyState!=='open' || channel.bufferedAmount>65536) throw Error('Unavailable');
      channel.send(bytes);
      return true;
    }catch{this.#drop();return false;}
  }
}
export function directPath(page:()=>MessagePort,hooks:Hooks){return new Path(page,hooks);}
export type DirectPath=ReturnType<typeof directPath>;
