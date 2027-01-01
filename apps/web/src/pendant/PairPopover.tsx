/** @jsxImportSource preact */
import { QrSvg } from '../qr/QrSvg.tsx';
import type { PageState } from './pairPage.ts';
import {Dial,Phone,ScanPhone} from './PairMarks.tsx';
import {device,lastUsed,words as w} from './pairWords.ts';

type Props={needsFirmware?:boolean;owner?:string|null|undefined;available?:boolean;state:PageState;act:()=>void;retry?:()=>void;connected?:boolean};
export function PairPopover(props:Props){
  const {state}=props;
  const list=state.phase==='list';
  return <div class="dialog pendant-panel" id="pendant-panel" role="dialog" aria-modal="true" aria-labelledby="pendant-title">
    <div class="pair-head"><Dial mode="icon"/><h2 id="pendant-title">{list?w.phones:w.pair}</h2>
      {list && <span>{w.count(state.rows.length)}</span>}</div>
    <div class="pair-body"><Body {...props}/></div>
    <div class="pair-foot"><Actions {...props}/></div>
  </div>;
}

function Actions({state,act,retry}:Props){
  const close=<button type="button" onClick={act}>{w.close}</button>;
  const fresh=<button type="button" class="pair-main" onClick={retry}>{w.retry}</button>;
  switch(state.phase){
    case 'compare':return <>
      <button type="button" onClick={()=>state.answer(false)}>{w.no}</button>
      <button type="button" class="pair-main" onClick={()=>state.answer(true)}>{w.yes}</button></>;
    case 'list':return <>{close}{!state.full &&
      <button type="button" class="pair-main" onClick={()=>state.select(-1)}>{w.another}</button>}</>;
    case 'expired':case 'notSaved':case 'declined':return <>{close}{fresh}</>;
    case 'saved':return <><span/><button type="button" class="pair-main" onClick={act}>{w.close}</button></>;
    case 'elsewhere':case 'full':return close;
    default:return <button type="button" class="pair-cancel" onClick={act}>{w.cancel}</button>;
  }
}

function Scan({state,available=false}:Pick<Props,'state'|'available'>){
  const qr=state.phase==='qr';
  return <>
    <div class="pair-scan"><div>
      {qr?<QrSvg matrix={state.matrix} label={w.code}/>:<div class="pair-busy"><Dial mode="busy"/></div>}
      <div class="pair-time">{qr && <>
        <progress max={120} value={state.seconds} aria-label={w.ends(state.seconds)}/>
        <span>{w.ends(state.seconds)}</span></>}</div></div>
      <ScanPhone/></div>
    <div class="pair-instructions" role="status"><p>{qr?w.lead:w.busy}</p><p>{qr?w.camera:w.next}</p></div>
    {available && state.phase!=='pairing' && <div class="pair-install">
      <Dial mode="icon"/><span>{w.need} <a href="/p/" target="_blank" rel="noopener noreferrer">{w.install}</a></span>
    </div>}
  </>;
}

function Watch(){
  return <span class="phone-watch"><svg width="16" height="12" viewBox="0 0 16 12" fill="none" stroke="currentColor" aria-hidden="true">
    <path d="M1 6Q8-4 15 6Q8 16 1 6Z"/><circle cx="8" cy="6" r="2"/>
  </svg>{w.watch}</span>;
}

function List({state,owner}:{owner:string|null|undefined;state:Extract<PageState,{phase:'list'}>}){
  return <><ul class="pendant-list">
    {state.rows.map(({phone,name,lastUsedAt},index)=>{
      const held=!!owner && owner===phone;
      const when=lastUsed(lastUsedAt);
      return <li key={index}><Phone/><div>{device(name)}<small class={held?'phone-owner':undefined}>{held?w.inControl:when}</small></div>
        {owner!==undefined && !held && <Watch/>}
        <button type="button" aria-label={[w.remove,device(name),when].join(' ')} onClick={()=>state.select(index)}>{w.remove}</button>
      </li>;
    })}
  </ul>{state.full && <p role="status">{w.full}</p>}</>;
}

function Body(props:Props){
  const {state,connected}=props;
  switch(state.phase){
    case 'list':return <><List state={state} owner={props.owner}/>
      {props.needsFirmware && <p role="status">{w.firmware}</p>}</>;
    case 'opening':case 'qr':case 'pairing':return <Scan {...props}/>;
    case 'compare':return <div class="pair-stack">
      <div class="pair-who"><Phone/>{state.kind===2?w.iphone:w.android}</div>
      <div class="pair-number">{state.code.slice(0,3)} {state.code.slice(3)}</div>
      <div class="pair-instructions"><p>{w.question}</p><p>{w.look}</p></div>
    </div>;
    case 'saved':return <Result ok title={w.paired(state.names.at(-1)!)} line={connected?w.connected:w.connect}/>;
    case 'expired':return <Result title={w.expired} line={w.again}/>;
    case 'notSaved':return <Result title={w.notSaved} line={w.hint}/>;
    case 'declined':return <Result title={w.declined}/>;
    case 'full':return <Result title={w.full}/>;
    case 'elsewhere':return <Result title={w.elsewhere}/>;
  }
}
function Result({ok,title,line}:{ok?:boolean;title:string;line?:string}){
  return <div class="pair-stack" role="status"><Dial mode={ok?'ok':'open'}/>
    <p class="pair-title">{title}</p>{line && <p class="pair-line">{line}</p>}</div>;
}
