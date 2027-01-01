/** @jsxImportSource preact */
import {useLayoutEffect,useRef,useState} from 'preact/hooks';
import {useDialogDismiss} from '../workspace/dialogs/useDialogDismiss.ts';
import {words} from './pairWords.ts';
import {PairPopover} from './PairPopover.tsx';
import type {PageState,PairTicket} from './pairPage.ts';

function Dialog({state,close,trigger,retry,connected,available,owner,needsFirmware}:{needsFirmware:boolean;owner:string|null|undefined;retry:()=>void;connected:boolean;available:boolean;state:PageState;close:()=>void;trigger:HTMLButtonElement|null}){
  const {ref}=useDialogDismiss(close,false,trigger);
  return <div class="dialog-wrap pendant-wrap" role="presentation" ref={ref}>
    <PairPopover needsFirmware={needsFirmware} owner={owner} state={state} act={close} retry={retry} connected={connected} available={available}/>
  </div>;
}

// undefined until the indicator is installed. null reserves the same space
// while watching or during a handover. Only confirmed ownership supplies an id.
type Chip={needsFirmware?:boolean;owner?:string|null|undefined;subject:string;pair:PairTicket;connected?:boolean;available?:boolean};
export function PairChipV2({needsFirmware=false,owner,subject,pair,connected=false,available=false}:Chip){
  const [state,setState]=useState<PageState|null>(null);
  const [phones,setPhones]=useState(false);
  const title=owner?words.controlling:phones?words.phones:words.pair;
  const lookup=useRef<(()=>void)|null>(null);
  function open(fresh=false){
    lookup.current?.();
    pending.current?.();
    pending.current=pair(subject,next=>{
      if(next.phase==='saved') setPhones(true);
      if(next.phase==='list'){
        setPhones(next.rows.length>0);
        if(fresh && !next.full){
          fresh=false;
          next.select(-1);
          return;
        }
      }
      setState(next);
    });
  }
  const trigger=useRef<HTMLButtonElement>(null);
  const pending=useRef<(()=>void)|null>(null);
  function close(){
    pending.current?.();
    pending.current=null;
    setState(null);
    trigger.current?.focus();
  }
  useLayoutEffect(()=>{
    try{lookup.current=pair.summary?.(subject,setPhones)??null;}
    catch{ /* The label can also be populated by the first dialog. */ }
    const unsubscribe=pair.listen?.(subject,()=>{
      if(!pending.current) open();
    });
    window.addEventListener('pagehide',close);
    return ()=>{
      lookup.current?.();
      unsubscribe?.();
      window.removeEventListener('pagehide',close);
      pending.current?.();
    };
  },[subject,pair]);
  function toggle(){
    if(pending.current) return close();
    open();
  }
  return <div class="pendant" data-phase={state?.phase??'idle'}>
    <button type="button" class="pendant-chip" data-control={owner===undefined?undefined:owner?"held":"watch"} ref={trigger} onClick={toggle}
      aria-expanded={!!state} aria-controls={state?'pendant-panel':undefined}
      aria-label={title} title={title}>
      {pairLabel(title)}
    </button>
    {state && <Dialog needsFirmware={needsFirmware} owner={owner} retry={()=>open(true)} connected={connected} available={available} state={state} close={close} trigger={trigger.current}/>}
  </div>;
}

function pairLabel(title:string){
  return <>
      <svg class="pair-icon" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
        <rect x="3.5" y="1.5" width="9" height="13" rx="2"/>
        <path d="M6 6h4M8 4v4M6.5 12h3"/>
      </svg>
      <span>{title}</span>
  </>;
}
