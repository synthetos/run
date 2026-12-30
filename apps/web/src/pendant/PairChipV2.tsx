/** @jsxImportSource preact */
import {useLayoutEffect,useRef,useState} from 'preact/hooks';
import {useDialogDismiss} from '../workspace/dialogs/useDialogDismiss.ts';
import {PairPopover} from './PairPopover.tsx';
import {livePage,type PageState} from './pairPage.ts';

function Dialog({state,close,trigger}:{state:PageState;close:()=>void;trigger:HTMLButtonElement|null}){
  const {ref}=useDialogDismiss(close,false,trigger);
  return <div class="dialog-wrap pendant-wrap" role="presentation" ref={ref}>
    <PairPopover state={state} act={close} v2/>
  </div>;
}

export function PairChipV2({subject,spawn}:{subject:string;spawn:()=>Worker}){
  const [state,setState]=useState<PageState|null>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const pending=useRef<(()=>void)|null>(null);
  const host=useRef<ReturnType<typeof livePage>|null>(null);
  function close(){
    pending.current?.();
    pending.current=null;
    setState(null);
    trigger.current?.focus();
  }
  useLayoutEffect(()=>{
    const start=()=>{host.current??=livePage(subject,spawn);};
    const end=()=>{host.current?.close();host.current=null;};
    const hide=()=>{end();close();};
    start();
    window.addEventListener('pagehide',hide);
    window.addEventListener('pageshow',start);
    return ()=>{
      window.removeEventListener('pagehide',hide);
      window.removeEventListener('pageshow',start);
      pending.current?.();
      end();
    };
  },[subject,spawn]);
  function toggle(){
    if(pending.current) return close();
    pending.current=host.current?.pair(setState)??null;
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
