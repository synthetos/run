/** @jsxImportSource preact */
import { QrSvg } from '../qr/QrSvg.tsx';
import type { PageState } from './pairPage.ts';

function label(name:string){
  if(name==='Run app on iPhone') return 'iPhone';
  return name==='Run app on Android'?'Android phone':name;
}

export function PairPopover({ state, act }: { state: PageState; act: () => void }) {
  const title=state.phase==='saved'||state.phase==='list'?'Pendants':'Pair a pendant';
  const action=['notSaved','elsewhere','full','list'].includes(state.phase)?'Close':'Cancel';
  return <div class="dialog pendant-panel" id="pendant-panel" role="dialog" aria-modal="true" aria-labelledby="pendant-title">
    <strong id="pendant-title">{title}</strong>
    {state.phase==='list' && <List state={state}/>}
    {state.phase==='full' && <span role="status">Remove a pendant first.</span>}
    {state.phase==='elsewhere' && <span role="status">Pendants run in another Run tab.</span>}
    {state.phase==='saved' && <ul>{state.names.map(name=><li>{label(name)}</li>)}</ul>}
    <Body state={state} scan="Scan this code with the Run Pendant app on your phone."/>
    {state.phase==='saved' ? <button type="button" aria-label="Close" onClick={act}>×</button> :
      <button type="button" onClick={act}>{action}</button>}
  </div>;
}

function List({state}:{state:Extract<PageState,{phase:'list'}>}){
  return <>
    <ul class="pendant-list">{state.rows.map(({name,lastUsedAt},index)=>{
      const when=new Date(lastUsedAt).toLocaleString();
      return <li>
        <div>{label(name)}<small>Last used {when}</small></div>
        <button type="button" aria-label={`Remove ${label(name)} ${when}`} onClick={()=>state.select(index)}>Remove</button>
      </li>;
    })}</ul>
    {state.full?<span role="status">Remove a pendant first.</span>:
      <button type="button" onClick={()=>state.select(-1)}>Pair a pendant</button>}
  </>;
}

function Body({state,scan}:{state:PageState;scan:string}){
  return <>
    {state.phase === 'qr' && <>
      <QrSvg matrix={state.matrix} label={scan} />
      <div class="pendant-scan"><span>{scan}</span><span>{state.seconds} s</span></div>
    </>}
    {(state.phase === 'opening' || state.phase === 'pairing') && <span role="status">Pairing…</span>}
    {state.phase==='compare' && <>
      <span>{state.kind===2?'iPhone':'Android phone'}</span>
      <strong class="pair-number">{state.code.slice(0,3)} {state.code.slice(3)}</strong>
      <span>Do both screens show this number?</span>
      <button type="button" onClick={()=>state.answer(false)}>No</button>
      <button type="button" onClick={()=>state.answer(true)}>Yes</button>
    </>}
    {state.phase==='notSaved' && <span role="status">Pairing not saved.</span>}
  </>;
}
