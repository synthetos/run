/** @jsxImportSource preact */
import { QrSvg } from '../qr/QrSvg.tsx';
import type { PairState } from './pcPairing.ts';

export function PairPopover({ state, act }: { state: PairState; act: () => void }) {
  const connected = state.phase === 'connected';
  const lost = state.phase === 'disconnected';
  const action = connected ? 'Disconnect pendant' : lost || state.phase==='notSaved' ? 'Pair pendant' : 'Cancel';
  return <div class="dialog pendant-panel" id="pendant-panel" role="dialog" aria-modal="true" aria-labelledby="pendant-title">
    <strong id="pendant-title">{connected ? 'Pendant connected' : lost ? 'Pendant disconnected' : 'Pair pendant'}</strong>
    {state.phase === 'qr' && <>
      <QrSvg matrix={state.matrix} />
      <div class="pendant-scan"><span>Scan to watch</span><span>{state.seconds} s</span></div>
    </>}
    {(state.phase === 'opening' || state.phase === 'pairing') && <span role="status">Pairing…</span>}
    {state.phase==='compare' && <>
      <span>Run app on Android</span>
      <strong class="pair-number">{state.code.slice(0,3)} {state.code.slice(3)}</strong>
      <span>Do both screens show this number?</span>
      <button type="button" onClick={()=>state.answer(false)}>No</button>
      <button type="button" onClick={()=>state.answer(true)}>Yes</button>
    </>}
    {state.phase==='paired' && <span role="status">Paired</span>}
    {state.phase==='notSaved' && <span role="status">Pairing not saved.</span>}
    {'refused' in state && state.refused && <span role="status">Pendant already paired</span>}
    {state.phase!=='paired' && <button type="button" onClick={act}>{action}</button>}
  </div>;
}
