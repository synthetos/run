import type {PairState} from './pcPairing.ts';

type Account={subject:string;canConnect?:boolean;pendantV2?:true};
export function pairSubject(host:string,account:Account|null,live:boolean,owned:number){
  return host==='staging.run.synthetos.com' && live && owned>0 && account?.canConnect && account.pendantV2
    ? account.subject:null;
}

export type PageState=PairState|{phase:'saved';names:string[]}|{phase:'full'|'elsewhere'};

export function requestPair(subject:string,spawn:()=>Worker,change:(state:PageState)=>void){
  let worker:Worker;
  try {worker=spawn();} catch {change({phase:'notSaved'});return ()=>{};}
  let timer:ReturnType<typeof setInterval>|undefined;
  let closed=false;
  let answering=false;
  const stop=()=>{
    if(closed) return;
    closed=true;
    clearInterval(timer);
    worker.terminate();
  };
  const finish=(state:PageState)=>{
    if(closed) return;
    stop();
    change(state);
  };
  const answer=(yes:boolean)=>{
    if(closed || !answering) return;
    answering=false;
    change({phase:'pairing'});
    worker.postMessage(yes);
  };
  worker.onerror=()=>finish({phase:'notSaved'});
  worker.onmessage=({data})=>{
    if(closed) return;
    clearInterval(timer);
    answering=false;
    if(data.phase==='qr'){
      const until=performance.now()+120000;
      const tick=()=>{
        const seconds=Math.ceil((until-performance.now())/1000);
        if(seconds<=0) return finish({phase:'notSaved'});
        change({phase:'qr',matrix:data.matrix,seconds,refused:false});
      };
      timer=setInterval(tick,1000);
      tick();
    }else if(data.phase==='compare'){
      if(data.kind!==2 && data.kind!==3) return finish({phase:'notSaved'});
      answering=true;
      change({phase:'compare',kind:data.kind,code:data.code,answer});
    }else if(data.phase==='pairing') change({phase:'pairing'});
    else if(['saved','full','elsewhere'].includes(data.phase)) finish(data);
    else finish({phase:'notSaved'});
  };
  change({phase:'opening'});
  worker.postMessage({subject});
  return stop;
}
