type Account={subject:string;canConnect?:boolean;pendantV2?:true};
export function pairAccount(host:string,account:Account|null){
  return host==='staging.run.synthetos.com' && account?.canConnect && account.pendantV2
    ? account.subject:null;
}

export type PageState=
  | {phase:'compare';kind:2|3;code:string;answer:(yes:boolean)=>void}
  | {phase:'opening'|'pairing'|'notSaved'|'full'|'elsewhere'}
  | {phase:'qr';matrix:boolean[][];seconds:number}
  | {phase:'saved';names:string[]};

export function livePage(subject:string,spawn:()=>Worker){
  let worker:Worker|undefined;
  let ticket=0;
  let cancel:(()=>void)|undefined;
  let ended=false;
  function start(){
    try{
      worker=spawn();
      worker.onerror=()=>{worker?.terminate();worker=undefined;};
      worker.postMessage({subject});
    }catch{worker?.terminate();worker=undefined;}
  }
  start();
  return {
    pair(change:(state:PageState)=>void){
      cancel?.();
      if(!worker && !ended) start();
      if(!worker){change({phase:'notSaved'});return ()=>{};}
      const current=worker;
      cancel=requestPair(++ticket,current,change);
      current.onerror=()=>{
        if(current!==worker) return;
        cancel?.();
        current.terminate();
        worker=undefined;
        change({phase:'notSaved'});
      };
      return cancel;
    },
    close(){
      ended=true;
      cancel?.();
      worker?.terminate();
      worker=undefined;
    },
  };
}

function requestPair(ticket:number,worker:Worker,change:(state:PageState)=>void){
  let timer:ReturnType<typeof setInterval>|undefined;
  let closed=false;
  let answering=false;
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
    change({phase:'pairing'});
    worker.postMessage({ticket,answer:yes});
  };
  worker.onmessage=({data})=>{
    if(closed || data?.ticket!==ticket) return;
    clearInterval(timer);
    answering=false;
    if(data.phase==='qr'){
      const until=performance.now()+120000;
      const tick=()=>{
        const seconds=Math.ceil((until-performance.now())/1000);
        if(seconds<=0) return finish({phase:'notSaved'});
        change({phase:'qr',matrix:data.matrix,seconds});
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
  worker.postMessage({ticket,start:true});
  return stop;
}

export function pairOnce(subject:string,spawn:()=>Worker,change:(state:PageState)=>void){
  const page=livePage(subject,spawn);
  page.pair(state=>{
    if(['saved','full','notSaved','elsewhere'].includes(state.phase)) page.close();
    change(state);
  });
  return ()=>page.close();
}
