import {watchFeed,type Feed} from './watchFeed.ts';
import {effect,signal,type ReadonlySignal} from '@preact/signals';
import {accountIdentity} from '../live/account.ts';
import {retired} from '../memberScope.ts';
import {livePage,pairAccount,type PageState} from './pairPage.ts';

export type PairTicket=(subject:string,change:(state:PageState)=>void)=>()=>void;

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
    const next=visible.value && live.value && !retired.value
      ? pairAccount(location.hostname,accountIdentity.value):null;
    if(subject===next) return;
    host?.close();
    subject=next;
    host=next?livePage(next,spawn,feed?watchFeed(feed):undefined):undefined;
  });
  const pair:PairTicket=(id,change)=>{
    if(host && subject===id) return host.pair(change);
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
