/** @jsxImportSource preact */
import { QrSvg } from '../qr/QrSvg.tsx';
import type { PageState } from './pairPage.ts';

function wording(state:PageState,v2:boolean){
  const title=state.phase==='saved'?'Pendants':v2?'Pair a pendant':'Pair pendant';
  const connected = state.phase === 'connected';
  const lost = state.phase === 'disconnected';
  if(v2 && ['notSaved','elsewhere','full'].includes(state.phase)) return {title,action:'Close'};
  const action = connected ? 'Disconnect pendant' : lost || (!v2 && state.phase==='notSaved') ? 'Pair pendant' : 'Cancel';
  return {title:connected?'Pendant connected':lost?'Pendant disconnected':title,action};
}

export function PairPopover({ state, act, v2=false }: { state: PageState; act: () => void; v2?:boolean }) {
  const {title,action}=wording(state,v2);
  return <div class="dialog pendant-panel" id="pendant-panel" role="dialog" aria-modal="true" aria-labelledby="pendant-title">
    <strong id="pendant-title">{title}</strong>
    {state.phase==='full' && <span role="status">Remove a pendant first.</span>}
    {state.phase==='elsewhere' && <span role="status">Pendants run in another Run tab.</span>}
    {state.phase==='saved' && <ul>{state.names.map(name=><li>{name}</li>)}</ul>}
    <Body state={state} scan={v2?'Scan this code with your pendant.':'Scan to watch'}/>
    {state.phase==='saved' ? <button type="button" aria-label="Close" onClick={act}>×</button> :
      state.phase!=='paired' && <button type="button" onClick={act}>{action}</button>}
  </div>;
}

function Body({state,scan}:{state:PageState;scan:string}){
  return <>
    {state.phase === 'qr' && <>
      <QrSvg matrix={state.matrix} label={scan} />
      <div class="pendant-scan"><span>{scan}</span><span>{state.seconds} s</span></div>
    </>}
    {(state.phase === 'opening' || state.phase === 'pairing') && <span role="status">Pairing…</span>}
    {state.phase==='compare' && <>
      <span>{state.kind===2?'Run app on iPhone':'Run app on Android'}</span>
      <strong class="pair-number">{state.code.slice(0,3)} {state.code.slice(3)}</strong>
      <span>Do both screens show this number?</span>
      <button type="button" onClick={()=>state.answer(false)}>No</button>
      <button type="button" onClick={()=>state.answer(true)}>Yes</button>
    </>}
    {state.phase==='paired' && <span role="status">Paired</span>}
    {state.phase==='notSaved' && <span role="status">Pairing not saved.</span>}
    {'refused' in state && state.refused && <span role="status">Pendant already paired</span>}
  </>;
}
