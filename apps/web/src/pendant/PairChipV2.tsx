/** @jsxImportSource preact */
import {useLayoutEffect,useRef,useState} from 'preact/hooks';
import {useDialogDismiss} from '../workspace/dialogs/useDialogDismiss.ts';
import {PairPopover} from './PairPopover.tsx';
import type {PageState} from './pairPage.ts';
import type {PairTicket} from './owner.ts';

function Dialog({state,close,trigger}:{state:PageState;close:()=>void;trigger:HTMLButtonElement|null}){
  const {ref}=useDialogDismiss(close,false,trigger);
  return <div class="dialog-wrap pendant-wrap" role="presentation" ref={ref}>
    <PairPopover state={state} act={close} v2/>
  </div>;
}

export function PairChipV2({subject,pair}:{subject:string;pair:PairTicket}){
  const [state,setState]=useState<PageState|null>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const pending=useRef<(()=>void)|null>(null);
  function close(){
    pending.current?.();
    pending.current=null;
    setState(null);
    trigger.current?.focus();
  }
  useLayoutEffect(()=>{
    window.addEventListener('pagehide',close);
    return ()=>{
      window.removeEventListener('pagehide',close);
      pending.current?.();
    };
  },[subject,pair]);
  function toggle(){
    if(pending.current) return close();
    pending.current=pair(subject,setState);
  }
  return <div class="pendant" data-phase={state?.phase??'idle'}>
    <button type="button" class="pendant-chip" ref={trigger} onClick={toggle}
      aria-expanded={!!state} aria-controls={state?'pendant-panel':undefined}
      aria-label="Pair a pendant" title="Pair a pendant">
      {pairLabel()}
    </button>
    {state && <Dialog state={state} close={close} trigger={trigger.current}/>}
  </div>;
}

export function PairSpace(){
  return <div class="pendant pair-space" aria-hidden="true">
    <button type="button" class="pendant-chip" disabled>{pairLabel()}</button>
  </div>;
}

function pairLabel(){
  return <>
      <svg class="pair-icon" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
        <rect x="3.5" y="1.5" width="9" height="13" rx="2"/>
        <path d="M6 6h4M8 4v4M6.5 12h3"/>
      </svg>
      <span>Pair a pendant</span>
  </>;
}
