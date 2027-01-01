/** @jsxImportSource preact */
import type { ComponentChild } from 'preact';
import { WriteReason } from '../../../settings/WriteReason.tsx';
import { clearDraft } from '../../../boardFacts.ts';
import { pendingPlan, settingsWriteBlocked } from '../../../settings/pending.ts';
import { openReview } from '../../../settings/reviewState.ts';
import type { LiveView } from '../../../model.ts';
import { applyRunning, editBlocked, plannedDrafts } from '../../../settings/editGate.ts';

export function SetupFoot({view,link,inlineIssues,dragging=false}: {view:LiveView;link?:ComponentChild;dragging?:boolean;inlineIssues?:boolean}) {
  const plan = pendingPlan(view);
  const n = plan?.ok ? plan.changes.length : Object.keys(plannedDrafts(view)).length;
  if (!n) return <footer class="bs-foot" data-dragging={dragging}>{link}</footer>;
  const reason = editBlocked(view) ?? settingsWriteBlocked(view);
  return <footer class="bs-foot" data-dragging={dragging}>
    {reason && <small><WriteReason view={view} reason={reason}/></small>}
    {link}
    <button type="button" disabled={dragging||applyRunning(view)} onClick={()=>clearDraft()}>Discard</button>
    <button type="button" class="bs-write" disabled={dragging||(inlineIssues && plan?.ok===false)||!!reason||view.apply.kind!=='idle'} onClick={openReview}>
      Write {n} {n===1?'change':'changes'}</button>
  </footer>;
}
