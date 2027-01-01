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
  | {phase:'list';rows:{createdAt?:number;name:string;lastUsedAt:number;phone?:string}[];full:boolean;select:(index:number)=>void}
  | {phase:'digits';name?:string;left:number;seconds:number;answer:(digits:string)=>void}
  | {phase:'opening'|'pairing'|'notSaved'|'twice'|'wrong'|'expired'|'full'|'elsewhere'}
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
    pair(change:(state:PageState)=>void,machineName?:string){
      cancel?.();

      if(!worker){change({phase:'notSaved'});return ()=>{};}
      const current=worker;
      const request=requestPair({ticket:++ticket,machineName},current,change,data=>system(current,data));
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

function requestPair({ticket,machineName}:{ticket:number;machineName:string|undefined},
  worker:Worker,change:(state:PageState)=>void,system:(data:object)=>void){
  let timer:ReturnType<typeof setInterval>|undefined;
  let closed=false;
  let answering=false;
  let until=0,typing=0;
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
  const answer=(digits:string)=>{
    if(closed || !answering) return;
    if(!/^[0-9]{6}$/.test(digits)) return;
    answering=false;
    clearInterval(timer);
    change({phase:'pairing'});
    worker.postMessage({ticket,digits});
  };
  worker.onmessage=({data})=>{
    if(data?.restart || data?.ready) return system(data);
    if(closed || data?.ticket!==ticket) return;
    clearInterval(timer);
    answering=false;

    if(data.phase==='qr'){
      until=performance.now()+120000;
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
    }else if(data.phase==='digits'){
      answering=true;
      const tick=()=>{
        const seconds=Math.ceil((typing-performance.now())/1000);
        if(seconds<=0) return finish({phase:'expired'});
        change({phase:'digits',name:data.name,left:data.left,seconds,answer});
      };
      timer=setInterval(tick,1000);
      tick();
    }else if(data.phase==='pairing'){
      typing=Math.min(until,performance.now()+60000);
      change({phase:'pairing'});
    }
    else if(['saved','expired','twice','wrong','full','elsewhere'].includes(data.phase)) finish(data);
    else finish({phase:'notSaved'});
  };
  change({phase:'opening'});
  worker.postMessage({ticket,start:true,...(machineName?{machineName}:{})});
  return {stop,fail:()=>finish({phase:'notSaved'})};
}

export function pairOnce(subject:string,spawn:()=>Worker,change:(state:PageState)=>void){
  const page=livePage(subject,spawn);
  page.pair(state=>{
    if(['saved','expired','twice','wrong','full','notSaved','elsewhere'].includes(state.phase)) page.close();
    change(state);
  });
  return ()=>page.close();
}
