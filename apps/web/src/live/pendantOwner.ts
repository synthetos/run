import {PHONE_CONTROL} from '../machine-worker/pendant/controlSwitch.ts';
import {directPage} from '../cloud/pendantV2/directPage.ts';
import {machineLockName} from '../machine-worker/stopChannel.ts';
import {machineLabel} from '../pendant/report.ts';
import {watchFeed,type Feed} from '../pendant/watchFeed.ts';
import {effect,signal,type ReadonlySignal} from '@preact/signals';
import {accountIdentity} from './account.ts';
import {retired} from '../memberScope.ts';
import {livePage,pairOnce,pairAccount,type PageState,type PairTicket,type PhoneControl} from '../pendant/pairPage.ts';

// Only an instruction to open the local dialog. The lock owner rechecks
// the signed-in session in its worker before showing any pairing material.
function dialogChannel(){
  try{return new BroadcastChannel('run-pendant-dialog');}
  catch{return null;}
}


function idleForDialog(feed?:Feed){
  const state=feed?.view.peek().message?.snapshot;
  if(!state || (state.base!=='IDLE_UNHOMED' && state.base!=='IDLE_HOMED')) return false;
  if(state.motion || state.live.vel!==0) return false;
  return !state.job || ['done','failed','stopped'].includes(state.job.phase);
}

function hasBoard(feed?:Feed){
  if(!feed) return true;
  const message=feed.view.value.message;
  return feed.locks.value.own.length===1 && !!message && !message.observer &&
    message.snapshot.base!=='NOT_CONNECTED';
}

// Document lifetime. The chip can disappear while the machine is still LIVE.
export function mountPendant(live:ReadonlySignal<boolean>,spawn:(()=>Worker)|null,feed?:Feed,enabled:boolean=PHONE_CONTROL){
  if(!spawn || location.hostname!=='staging.run.synthetos.com') return null;
  const control=enabled?signal<PhoneControl>({owner:null,needsFirmware:false}):undefined;
  const visible=signal(true);
  const hide=()=>{visible.value=false;};
  const show=()=>{visible.value=true;};
  window.addEventListener('pagehide',hide);
  window.addEventListener('pageshow',show);
  let host:ReturnType<typeof livePage>|undefined;
  let subject:string|null=null;
  const channel=dialogChannel();
  function listen(id:string,open:()=>void){
    const receive=({data}:MessageEvent)=>{
      if(data==='open-pairing' && host?.ready && subject===id && idleForDialog(feed)) open();
    };
    if(channel) channel.onmessage=receive;
    return ()=>{if(channel?.onmessage===receive) channel.onmessage=null;};
  }
  const stop=effect(()=>{
    const eligible=visible.value && live.value && !retired.value
      ? pairAccount(location.hostname,accountIdentity.value):null;
    // After the first board, keep reporting disconnection until LIVE ends.
    const next=eligible && (subject===eligible || hasBoard(feed))?eligible:null;
    if(subject===next) return;
    host?.close();
    subject=next;
    host=next?livePage(next,spawn,feed?watchFeed(feed,id=>machineLockName(id,''),directPage,state=>{if(control) control.value=state;}):undefined):undefined;
  });
  const pair:PairTicket=(id,change)=>{
    function show(state:PageState){
      if(state.phase==='elsewhere' && visible.peek() && !retired.peek()){
        try{channel?.postMessage('open-pairing');}
        catch{ /* Keep the local notice if the channel closed. */ }
      }
      change(state);
    }
    if(host && subject===id) return host.pair(show,feed && hasBoard(feed)?machineLabel(feed.machine.peek().name):undefined);
    if(visible.peek() && !retired.peek() && id===pairAccount(location.hostname,accountIdentity.peek())){
      return pairOnce(id,spawn,show);
    }
    change({phase:'notSaved'});
    return ()=>{};
  };
  function summary(id:string,report:(phones:boolean)=>void){
    if(!spawn || retired.peek() || id!==pairAccount(location.hostname,accountIdentity.peek())) return ()=>{};
    const worker=spawn();
    const stop=()=>{clearTimeout(timer);worker.terminate();};
    const timer=setTimeout(stop,10000);
    worker.onerror=stop;
    worker.onmessage=({data})=>{
      stop();
      if(!retired.peek() && id===pairAccount(location.hostname,accountIdentity.peek())) report(data.phones===true);
    };
    worker.postMessage({subject:id,summary:true});
    return stop;
  }
  return Object.assign(pair,{control,listen,summary,dispose(){
    channel?.close();
    stop();
    window.removeEventListener('pagehide',hide);
    window.removeEventListener('pageshow',show);
    host?.close();
    host=undefined;
  }});
}
