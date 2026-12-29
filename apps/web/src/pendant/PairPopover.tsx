/** @jsxImportSource preact */
import { QrSvg } from '../qr/QrSvg.tsx';
import type { PairState } from './pcPairing.ts';

export function PairPopover({ state, act }: { state: PairState; act: () => void }) {
  const connected = state.phase === 'connected';
  const lost = state.phase === 'disconnected';
  const action = connected ? 'Disconnect pendant' : lost ? 'Pair pendant' : 'Cancel';
  return <div class="pendant-panel" id="pendant-panel" role="group" aria-labelledby="pendant-title">
    <strong id="pendant-title">{connected ? 'Pendant connected' : lost ? 'Pendant disconnected' : 'Pair pendant'}</strong>
    {state.phase === 'qr' && <>
      <QrSvg matrix={state.matrix} />
      <div class="pendant-scan"><span>Scan to watch</span><span>{state.seconds} s</span></div>
    </>}
    {(state.phase === 'opening' || state.phase === 'pairing') && <span role="status">Pairing…</span>}
    {'refused' in state && state.refused && <span role="status">Pendant already paired</span>}
    <button type="button" onClick={act}>{action}</button>
  </div>;
}
