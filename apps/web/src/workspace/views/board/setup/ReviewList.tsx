/** @jsxImportSource preact */
import type { PlannedChange } from '@synthetos/schema';
import { draftSource, plainValue } from '../../../boardFacts.ts';
import type { LiveView, WorkspaceModel } from '../../../model.ts';
import { riskTag } from '../../../settings/ApplyProgress.tsx';
import { boardBuild } from '../../../settings/defs.ts';
import { pendingPlan } from '../../../settings/pending.ts';
import { confirming, focusOpened, reviewOpen } from '../../../settings/reviewState.ts';
import { confirmDialog, PlanNotes, reviewBlock, reviewSelection, StepsLine } from '../../../settings/ReviewPanel.tsx';
import type { Editor } from './editor.ts';
import { describeChange } from './words.ts';
import { WriteMoment } from './WriteMoment.tsx';

type Props = { editor: Editor | null; view: LiveView; model: WorkspaceModel | null };
type Row = { change: PlannedChange; reverse: Record<string,number> | undefined };

function Change({change:c, editor, view, reverse}: Omit<Props,'model'> & Row) {
  const words = editor && describeChange(editor, editor.read, reverse ?? editor.draft, c.key);
  const plain = (n: number) => plainValue(c.key,n,view.readout.dialectId,boardBuild(view)) ?? String(n);
  const from = typeof c.from === 'number' ? plain(c.from) : 'Not read';
  return <li data-pending-key={c.key} data-source={reverse ? 'stored' : draftSource(c.key,c.to)}>
    <div><span>{words ? <><b>{words.part}</b> {words.what}</> : c.label}</span>
      <strong>{words?.from ?? from} → {words?.to ?? plain(c.to)}</strong></div>
    <StepsLine k={c.key} view={view} reverse={reverse}/>
    {riskTag(c)} {c.risk.consequence && <small>{c.risk.consequence}</small>}
  </li>;
}

function back() {
  if (typeof confirming.value === 'object') confirming.value = false;
  else reviewOpen.value = false;
}

function ask() {
  const selected = confirming.value;
  confirming.value = typeof selected === 'object' ? { plan:selected.plan,stage:'confirm' } : true;
}

export function ReviewList({editor,view,model}:Props) {
  const plan = pendingPlan(view);
  const {changes,reversing,confirm} = reviewSelection(plan,view.apply);
  const {gate,blocked} = reviewBlock(view,changes);
  if (!reversing && view.apply.kind !== 'idle') return <WriteMoment state={view.apply} model={model} blocked={gate}/>;
  const reverse = reversing ? Object.fromEntries(changes.map(c=>[c.key,c.to])) : undefined;
  return <>
    <div class="bs-body" data-region="pending-review" tabIndex={-1} ref={focusOpened}>
      <h2 id="review-title">Write {changes.length} {changes.length===1?'change':'changes'}
        <button type="button" aria-label="Close" onClick={back}>×</button></h2>
      {!reversing && <PlanNotes plan={plan}/>}
      <ul class="bs-list">{changes.map(change=><Change key={change.key} {...{change,editor,view,reverse}}/>)}</ul>
    </div>
    <footer class="bs-foot">
      {blocked && <small>{blocked}</small>}
      <button type="button" data-action="close-review" onClick={back}>Back</button>
      <button type="button" data-machine-control="settings-write" data-action="apply-settings" class="bs-write"
        disabled={!!blocked || !changes.length} onClick={ask}>Back up and write</button>
    </footer>
    {confirm && !blocked && changes.length > 0 && confirmDialog(model,view,changes)}
  </>;
}
