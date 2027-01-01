type Account={subject:string;canConnect?:boolean;pendantV2?:true};
export function pairAccount(host:string,account:Account|null){
  return host==='staging.run.synthetos.com' && account?.canConnect && account.pendantV2
    ? account.subject:null;
}

export type PhoneControl={owner:string|null;needsFirmware:boolean};
export type PairTicket={
  control?:import('@preact/signals').ReadonlySignal<PhoneControl>|undefined;
  (subject:string,change:(state:PageState)=>void):()=>void;
  summary?:(id:string,report:(phones:boolean)=>void)=>()=>void;
  listen?:(subject:string,open:()=>void)=>()=>void;
};
export type PageState=
  | {phase:'list';rows:{name:string;lastUsedAt:number;phone?:string}[];full:boolean;select:(index:number)=>void}
  | {phase:'compare';kind:2|3;code:string;answer:(yes:boolean)=>void}
  | {phase:'opening'|'pairing'|'notSaved'|'declined'|'expired'|'full'|'elsewhere'}
  | {phase:'qr';matrix:boolean[][];seconds:number}
  | {phase:'saved';names:string[]};

export function livePage(subject:string,spawn:()=>Worker,attach?:(worker:Worker)=>()=>void){
  let detach:(()=>void)|undefined;
  let worker:Worker|undefined;
  let ticket=0;
  let cancel:(()=>void)|undefined;
  let ended=false;
  let retry:ReturnType<typeof setTimeout>|undefined;
  let delay=1000;
  let ready=false;
  let failed:(()=>void)|undefined;
  function system(current:Worker,data:{ready?:boolean;restart?:boolean}|null){
    if(worker!==current) return;
    if(data?.ready){delay=1000;ready=true;}
    if(data?.restart) restart();
  }
  function restart(){
    if(ended || retry!==undefined) return;
    ready=false;
    detach?.();
    detach=undefined;
    worker?.terminate();
    worker=undefined;
    failed?.();
    failed=undefined;
    if(!ended) retry=setTimeout(start,delay);
    delay=Math.min(delay*2,30000);
  }
  function start(){
    retry=undefined;
    if(ended) return;
    try{
      const current=worker=spawn();
      current.onerror=()=>{if(worker===current) restart();};
      current.onmessage=({data})=>system(current,data);
      detach=attach?.(current);
      current.postMessage(attach?{subject,watch:true}:{subject});
    }catch{restart();}
  }
  start();
  return {
    get ready(){return ready && !ended;},
    pair(change:(state:PageState)=>void){
      cancel?.();

      if(!worker){change({phase:'notSaved'});return ()=>{};}
      const current=worker;
      const request=requestPair(++ticket,current,change,data=>system(current,data));
      failed=request.fail;
      cancel=request.stop;
      return cancel;
    },
    close(){
      if(ended) return;
      ended=true;
      if(attach) failed?.();
      clearTimeout(retry);
      cancel?.();
      detach?.();
      detach=undefined;
      worker?.terminate();
      worker=undefined;
    },
  };
}

function requestPair(ticket:number,worker:Worker,change:(state:PageState)=>void,system:(data:object)=>void){
  let timer:ReturnType<typeof setInterval>|undefined;
  let closed=false;
  let answering=false;
  let declined=false;
  let activeList=0;
  const stop=()=>{
    if(closed) return;
    closed=true;
    clearInterval(timer);
    worker.postMessage({ticket,cancel:true});
  };
  const finish=(state:PageState)=>{
    if(closed) return;
    stop();
    change(state);
  };
  const answer=(yes:boolean)=>{
    if(closed || !answering) return;
    answering=false;
    declined=!yes;
    change({phase:'pairing'});
    worker.postMessage({ticket,answer:yes});
  };
  worker.onmessage=({data})=>{
    if(data?.restart || data?.ready) return system(data);
    if(closed || data?.ticket!==ticket) return;
    clearInterval(timer);
    answering=false;
    if(declined) return finish({phase:'declined'});
    if(data.phase==='qr'){
      const until=performance.now()+120000;
      const tick=()=>{
        const seconds=Math.ceil((until-performance.now())/1000);
        if(seconds<=0) return finish({phase:'expired'});
        change({phase:'qr',matrix:data.matrix,seconds});
      };
      timer=setInterval(tick,1000);
      tick();
    }else if(data.phase==='list'){
      const {rows,full,revision}=data;
      activeList=revision;
      change({phase:'list',rows,full,select(index){
        if(closed || activeList!==revision) return;
        activeList=0;
        worker.postMessage({ticket,revision,index});
      }});
    }else if(data.phase==='compare'){
      if(![2,3].includes(data.kind)) return finish({phase:'notSaved'});
      answering=true;
      change({phase:'compare',kind:data.kind,code:data.code,answer});
    }else if(data.phase==='pairing') change({phase:'pairing'});
    else if(['saved','expired','declined','full','elsewhere'].includes(data.phase)) finish(data);
    else finish({phase:'notSaved'});
  };
  change({phase:'opening'});
  worker.postMessage({ticket,start:true});
  return {stop,fail:()=>finish({phase:declined?'declined':'notSaved'})};
}

export function pairOnce(subject:string,spawn:()=>Worker,change:(state:PageState)=>void){
  const page=livePage(subject,spawn);
  page.pair(state=>{
    if(['saved','expired','declined','full','notSaved','elsewhere'].includes(state.phase)) page.close();
    change(state);
  });
  return ()=>page.close();
}
