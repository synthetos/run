/**
 * Review and apply (Board settings spec §5.2): the pending changes as a diff
 * (setting, on the board, new value, what changes, risk), then C5
 * (`ApplyConfirm`) before anything is written, then the run's progress. Apply
 * and Revert are the only controls that write, through the model's
 * `applySettings` and `revertSettings` (live/settingsApply.ts: backup first,
 * one setting at a time, each read back).
 */
import { h, type ComponentChild } from 'preact';
import type { PlannedChange } from '@synthetos/schema';
import { CHECK_BOARD } from '../../machine-worker/settingGuard.ts';
import { draftSource, draftStore, plainValue, setDraft } from '../boardFacts.ts';
import { uiLevel } from '../jobWorkflow.ts';
import type { LiveView, WorkspaceModel } from '../model.ts';
import { ApplyProgress, riskTag } from './ApplyProgress.tsx';
import { boardBuild } from './defs.ts';
import { editBlocked, readOnlyNotice } from './editGate.ts';
import { pendingPlan, settingsWriteBlocked } from './pending.ts';
import { confirmMissingSwitch } from './missingSwitch.ts';
import { confirming, focusOpened, reviewOpen } from './reviewState.ts';
import { ApplyConfirm } from './SettingsUi.tsx';
import { stepsChange } from './stepsChange.ts';

/** The steps-per-unit result of a scale change, so it is seen before Apply. */
export function StepsLine({ k, view, reverse }: { readonly reverse: Record<string, number> | undefined; readonly k: string; readonly view: LiveView | null }): ComponentChild {
  const line = stepsChange(k, view, reverse);
  return line === null ? null : h('strong', { class: 'block steps-change', 'data-steps-change': '' }, line);
}

function DiffTable({ changes, view, running }: { readonly changes: readonly PlannedChange[]; readonly view: LiveView | null; readonly running: boolean }): ComponentChild {
  const dialect = view?.readout.dialectId ?? null;
  const fb = boardBuild(view);
  const reversing = typeof confirming.value === 'object';
  const reverse = reversing ? Object.fromEntries(changes.map(c => [c.key, c.to])) : undefined;
  return h(
    'table',
    { class: 'cfg-table pending-table' },
    h('thead', null, h('tr', null, ...['Setting', 'On the board', 'New value', 'What changes', ''].map((t) => h('th', { scope: 'col', key: t }, t)))),
    h(
      'tbody',
      null,
      changes.map((c) =>
        h(
          'tr',
          { key: c.key, 'data-pending-key': c.key, 'data-source': reversing ? 'stored' : draftSource(c.key, c.to), class: c.risk.highRisk ? 'high-risk' : undefined },
          h('th', { scope: 'row' }, c.label, h('code', { class: 'raw-key' }, c.key)),
          h('td', null, plainValue(c.key, c.from ?? undefined, dialect, fb) ?? 'Not read'),
          h('td', { class: 'new-value' }, plainValue(c.key, c.to, dialect, fb) ?? String(c.to)),
          h('td', { class: 'change-words' }, riskTag(c), h(StepsLine, { k: c.key, view, reverse }), c.risk.consequence === null ? null : h('small', { class: 'block' }, c.risk.consequence)),
          h('td', null, reversing ? null : h('button', { type: 'button', class: 'icon-button quiet', 'data-action': 'remove-pending', 'aria-label': `Remove the change to ${c.label}`, disabled: running, onClick: () => setDraft(c.key, null) }, '×')),
        ),
      ),
    ),
  );
}

export function confirmDialog(model: WorkspaceModel | null, view: LiveView | null, changes: readonly PlannedChange[]): ComponentChild {
  const selected = confirming.value;
  const reverse = typeof selected === 'object' ? selected.plan : null;
  const state = view?.apply;
  if (reverse && !((state?.kind === 'done' || state?.kind === 'failed') && state.revert === reverse)) return null;
  return h(ApplyConfirm, {
    changes: reverse?.changes ?? changes,
    view,
    onCancel: () => { confirming.value = false; },
    onConfirm: () => {
      confirming.value = false;
      if (reverse) model?.actions.value?.revertSettings(reverse);
      else {
        confirmMissingSwitch(changes, view?.message?.snapshot);
        model?.actions.value?.applySettings(changes);
      }
    },
  });
}

function applyWords(running: boolean, count: number): string {
  if (running) return 'Writing…';
  return count === 0 ? 'Apply' : `Apply ${count} ${count === 1 ? 'change' : 'changes'}`;
}

function ReviewHead({ blocked, running, count, idle }: { readonly idle: boolean; readonly blocked: string | null; readonly running: boolean; readonly count: number }): ComponentChild {
  return h(
    'header',
    { class: 'review-head' },
    h('h2', { id: 'review-title' }, 'Review changes'),
    h('span', { class: 'review-why fine', 'data-settings-write': blocked === null ? 'ready' : 'blocked' }, blocked ?? 'The board is idle. Apply backs up first, then writes one setting at a time.'),
    h('span', { class: 'grow' }),
    h('button', { type: 'button', class: 'small primary', 'data-machine-control': 'settings-write', 'data-action': 'apply-settings', disabled: blocked !== null || running || count === 0, title: blocked ?? `Write ${count} settings`, onClick: () => {
      const selected = confirming.value;
      confirming.value = typeof selected === 'object' ? { plan: selected.plan, stage: 'confirm' } : true;
    } }, applyWords(running, count)),
    !idle && typeof confirming.value !== 'object' ? null : h('button', { type: 'button', class: 'small quiet', 'data-action': 'close-review', disabled: running, onClick: () => {
      if (typeof confirming.value === 'object') confirming.value = false;
      else reviewOpen.value = false;
    } }, 'Close'),
  );
}

export function PlanNotes({ plan }: { readonly plan: ReturnType<typeof pendingPlan> }): ComponentChild {
  if (plan === null) return null;
  if (!plan.ok) {
    // The reason names the setting in words; the token sits beside it at Advanced only (OD-44).
    const advanced = uiLevel.value.value === 'advanced';
    return h('div', { class: 'tray-refused', role: 'alert' }, h('strong', null, 'These changes cannot be written as they are:'), h('ul', null, plan.refused.map((i) => h('li', { key: `${i.key}${i.code}` }, advanced ? h('code', null, i.key) : null, advanced ? ` ${i.message}` : i.message))));
  }
  return plan.changes.length === 0 && Object.keys(draftStore.value.value).length > 0 ? h('p', { class: 'fine' }, 'Every pending value already matches the board.') : null;
}

export function reviewSelection(plan: ReturnType<typeof pendingPlan>, state: LiveView['apply']) {
  const selected = confirming.value;
  if (typeof selected === 'object' && !((state?.kind === 'done' || state?.kind === 'failed') && state.revert === selected.plan)) {
    return { reversing: false, changes: [], confirm: false };
  }
  if (typeof selected === 'object') return { reversing: true, changes: selected.plan.changes, confirm: selected.stage === 'confirm' };
  return { reversing: false, changes: plan?.ok ? plan.changes : [], confirm: selected };
}

export function reviewBlock(view: LiveView | null, changes: readonly PlannedChange[]) {
  const gate = editBlocked(view) ?? settingsWriteBlocked(view);
  return { gate, blocked: gate ?? (changes.some(c => typeof c.from !== 'number') ? CHECK_BOARD : null) };
}

/** The review panel: open after Review and apply…, and while a run or its result is shown. */
export function ReviewPanel({ model }: { readonly model: WorkspaceModel | null }): ComponentChild {
  const view = model?.live.value ?? null;
  const apply = view?.apply ?? { kind: 'idle' as const };
  // Nothing to review on a board Run can't change: the bar offers Discard only (review finding 4).
  if (apply.kind === 'idle' && (!reviewOpen.value || readOnlyNotice(view) !== null)) return null;
  const plan = pendingPlan(view);
  const running = apply.kind === 'backingUp' || apply.kind === 'writing';
  const { changes, reversing, confirm } = reviewSelection(plan, apply);
  const { gate, blocked } = reviewBlock(view, changes);
  return h(
    'section',
    // The bar's button goes away when the drawer opens, so the drawer takes the focus.
    { class: 'review-panel', 'data-region': 'pending-changes', 'aria-labelledby': 'review-title', tabindex: -1, ref: focusOpened },
    h(ReviewHead, { blocked, running, count: changes.length, idle: apply.kind === 'idle' }),
    reversing ? null : h(PlanNotes, { plan }),
    changes.length === 0 ? null : h(DiffTable, { changes, view, running }),
    reversing ? null : h(ApplyProgress, { state: apply, model, blocked: gate }),
    confirm && !blocked && changes.length > 0 ? confirmDialog(model, view, changes) : null,
  );
}
