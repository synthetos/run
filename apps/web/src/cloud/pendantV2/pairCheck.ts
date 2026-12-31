import {localPair} from './ice.ts';

function selectedRemote(stats:RTCStatsReport){
  let type:unknown;
  stats.forEach(row=>{
    if(row.type!=='transport' || !row.selectedCandidatePairId) return;
    const pair=stats.get(row.selectedCandidatePairId);
    const remote=pair && stats.get(pair.remoteCandidateId);
    if(remote?.type==='remote-candidate') type=remote.candidateType;
  });
  return type;
}

export function pairCheck(pc:RTCPeerConnection,port:MessagePort,fail:()=>void){
  let version=0,waiting=false,until=0,lastSignal=0;
  let poll:ReturnType<typeof setTimeout>|undefined;
  let timeout:ReturnType<typeof setTimeout>|undefined;
  function cancel(){
    version++;
    waiting=false;
    clearTimeout(poll);
    clearTimeout(timeout);
  }
  function deadline(start:number){
    until=start+2000;
    clearTimeout(timeout);
    timeout=setTimeout(fail,Math.max(0,until-performance.now()));
  }
  async function read(id:number){
    try{
      const stats=await pc.getStats();
      if(id!==version) return;
      if(performance.now()>=until) return fail();
      const type=selectedRemote(stats);
      if(type==='host'){
        cancel();
        port.postMessage({pairOk:true});
      }else if(type===undefined || type==='prflx'){
        poll=setTimeout(()=>void read(id),100);
      }else fail();
    }catch{if(id===version) fail();}
  }
  function check(){
    cancel();
    port.postMessage({pairOk:false});
    const ice=pc.sctp?.transport.iceTransport;
    if(!ice || !localPair(ice.getSelectedCandidatePair())) return fail();
    ice.onselectedcandidatepairchange=check;
    waiting=true;
    deadline(lastSignal || performance.now());
    lastSignal=0;
    void read(version);
  }
  return {
    check,
    candidate(){
      if(waiting) deadline(performance.now());
      else if(pc.connectionState!=='connected') lastSignal=performance.now();
    },
    close(){
      cancel();
      const ice=pc.sctp?.transport.iceTransport;
      if(ice) ice.onselectedcandidatepairchange=null;
      pc.onconnectionstatechange=null;
    },
  };
}
