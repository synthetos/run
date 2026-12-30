/** @jsxImportSource preact */
import {useLayoutEffect,useRef,useState} from 'preact/hooks';
import {useDialogDismiss} from '../workspace/dialogs/useDialogDismiss.ts';
import {PairPopover} from './PairPopover.tsx';
import {requestPair,type PageState} from './pairPage.ts';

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
  },[]);
  function toggle(){
    if(pending.current) return close();
    pending.current=requestPair(subject,spawn,setState);
  }
  return <div class="pendant" data-phase={state?.phase??'idle'}>
    <button type="button" class="pendant-chip" ref={trigger} onClick={toggle}
      aria-expanded={!!state} aria-controls={state?'pendant-panel':undefined}>Pair a pendant</button>
    {state && <Dialog state={state} close={close} trigger={trigger.current}/>}
  </div>;
}
