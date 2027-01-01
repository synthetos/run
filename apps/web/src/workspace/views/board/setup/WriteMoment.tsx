/** @jsxImportSource preact */
import { w20 } from '@synthetos/safety';
import type { ApplyState } from '../../../../live/settingsApply.ts';
import type { WorkspaceModel } from '../../../model.ts';
import { confirming, openReview, reviewOpen } from '../../../settings/reviewState.ts';
import { DoneMark } from '../../../DoneMark.tsx';

type Props = { state: ApplyState; model: WorkspaceModel | null; blocked: string | null };

function ReceiptActions({state,model,blocked}: Props) {
  if (state.kind !== 'done' && state.kind !== 'failed') return null;
  const plan = state.revert;
  const retry = state.kind === 'failed' && state.mode === 'apply' && !state.backupName && !state.steps.length;
  function clear() {
    confirming.value = false;
    reviewOpen.value = false;
    model?.actions.value?.clearApply();
  }
  return <>
    {state.revertReason && <p>{state.revertReason}</p>}
    {plan && blocked && <p>{blocked}</p>}
    <footer class="bs-foot">
      {plan && <button type="button" data-action="revert-settings" data-machine-control="settings-write"
        disabled={!!blocked} onClick={()=>{ confirming.value = { plan, stage:'review' }; }}>Revert to the backup</button>}
      <button type="button" data-action="clear-apply" class={retry ? '' : 'bs-write'} onClick={clear}>{state.kind==='done'?'Done':'Close'}</button>
      {retry && <button type="button" class="bs-write" onClick={()=>{ clear(); openReview(); }}>Try again</button>}
    </footer>
  </>;
}

export function WriteMoment(props: Props) {
  const {state} = props;
  if (state.kind === 'idle') return null;
  if (state.kind === 'backingUp') return <div class="bs-body bs-result" role="status" data-apply="backing-up">
    <h2>Backing up every setting first…</h2>{state.done} of {state.of} groups read. Nothing is written until the backup is saved.
  </div>;
  const verified = state.steps.filter(step => step.status === 'verified');
  const count = verified.length;
  const total = state.steps.length;
  const failed = state.steps.find(step => step.status === 'failed');
  const writing = state.kind === 'writing';
  return <>
    <div class="bs-body bs-result" data-apply={state.kind} data-apply-mode={state.mode} role={state.kind==='failed'?'alert':'status'}>
      {state.kind==='done' ? <DoneMark/> : total > 0 && <svg viewBox="0 0 100 100" width="112" height="112"
        role="progressbar" aria-label="Written and read back" aria-valuenow={count} aria-valuemin={0} aria-valuemax={total}>
        <circle cx="50" cy="50" r="46" fill="none" stroke="var(--rule)" stroke-width="4"/>
        <circle cx="50" cy="50" r="46" fill="none" stroke="var(--blue)" stroke-width="4" transform="rotate(-90 50 50)"
          pathLength={total} stroke-dasharray={count+' '+total}/>
      </svg>}
      {writing && <h2>Writing… {count} of {total}</h2>}
      {state.kind==='done' && <h2>{state.mode==='revert'?'Reverted: the backed-up values were written back and read back.':
        count+(count===1?' change written':' changes written')}</h2>}
      {state.kind==='failed' && <div>{failed && <strong>{failed.label}</strong>}<p>{state.message}</p></div>}
      {!writing && verified.some(step=>step.afterWrite==='W20') && <div class="note">{w20()}</div>}
      {state.backupName && <details><summary>Details</summary>
        <p data-apply-backup={state.backupName}>Backup saved before writing: {state.backupName} (kept on this computer and downloaded).</p>
        {state.steps.map(step=><p key={step.key} data-apply-step={step.key} data-step-status={step.status}>{step.label} {step.words} {step.detail}</p>)}
      </details>}
    </div>
    <ReceiptActions {...props}/>
  </>;
}
