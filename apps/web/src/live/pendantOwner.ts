import {machineLockName} from '../machine-worker/stopChannel.ts';
import {watchFeed,type Feed} from '../pendant/watchFeed.ts';
import {effect,signal,type ReadonlySignal} from '@preact/signals';
import {accountIdentity} from './account.ts';
import {retired} from '../memberScope.ts';
import {livePage,pairOnce,pairAccount,type PairTicket} from '../pendant/pairPage.ts';


function hasBoard(feed?:Feed){
  if(!feed) return true;
  const message=feed.view.value.message;
  return feed.locks.value.own.length===1 && !!message && !message.observer &&
    message.snapshot.base!=='NOT_CONNECTED';
}

// Document lifetime. The chip can disappear while the machine is still LIVE.
export function mountPendant(live:ReadonlySignal<boolean>,spawn:(()=>Worker)|null,feed?:Feed){
  if(!spawn || location.hostname!=='staging.run.synthetos.com') return null;
  const visible=signal(true);
  const hide=()=>{visible.value=false;};
  const show=()=>{visible.value=true;};
  window.addEventListener('pagehide',hide);
  window.addEventListener('pageshow',show);
  let host:ReturnType<typeof livePage>|undefined;
  let subject:string|null=null;
  const stop=effect(()=>{
    const eligible=visible.value && live.value && !retired.value
      ? pairAccount(location.hostname,accountIdentity.value):null;
    // After the first board, keep reporting disconnection until LIVE ends.
    const next=eligible && (subject===eligible || hasBoard(feed))?eligible:null;
    if(subject===next) return;
    host?.close();
    subject=next;
    host=next?livePage(next,spawn,feed?watchFeed(feed,id=>machineLockName(id,'')):undefined):undefined;
  });
  const pair:PairTicket=(id,change)=>{
    if(host && subject===id) return host.pair(change);
    if(visible.peek() && !retired.peek() && id===pairAccount(location.hostname,accountIdentity.peek())){
      return pairOnce(id,spawn,change);
    }
    change({phase:'notSaved'});
    return ()=>{};
  };
  return Object.assign(pair,{dispose(){
    stop();
    window.removeEventListener('pagehide',hide);
    window.removeEventListener('pageshow',show);
    host?.close();
    host=undefined;
  }});
}
