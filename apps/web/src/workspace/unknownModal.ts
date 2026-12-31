import { historyLine } from '../live/linkHistory.ts';
/**
 * After a reconnect (UNKNOWN), one question on connect (owner, 2026-11-09; registered with W6, OD-32): "Has the machine moved since last time?",
 * with verification ("It hasn't moved", one click where allowed) and Set position… (G28.3, C26).
 * Later leaves Home (C4) in the Position card when configured. Check… reopens the question.
 * It is drawn inside the one machine-message modal (AppShell's banner
 * stack). A board Run could not identify is the control card's, not this.
 */
import { stalledHomeReport } from './interruptedSearch.ts';
import { h, type ComponentChild } from 'preact';
import { RESET_AFTER_INTERRUPTED_HOME, w6CutJobBody, w6CutJobBodySpindleOn, w6CutJobQuestion, w6LostBody, w6Question, w6QuestionBody, w6Verify } from '@synthetos/safety';
import { signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { settingsOf } from './boardFacts.ts';
import { HomeQuick, confirmFor, requestHome, unknownApplies, type Asking } from './homing.ts';
import type { LiveView, WorkspaceModel } from './model.ts';
import { homingView } from './motion.ts';
import { POSITION_AXES, positionLabel } from './homeControls.ts';
import { displayReadouts } from './spindleReadout.ts';

/** The connection (snapshot epoch) the question was put off for with Later, or null. */
const laterFor = signal<number | null>(null);

const requested = signal<number | null>(null);

/** A search or a job that was cut off did move the machine: only Home or Set position answers that. */
function cutShort({ live }: NonNullable<LiveView['message']>['snapshot']): boolean {
  return !!live.interruptedHome || !!live.interruptedJob;
}

// A completed update restarted the controller. Offer the existing UNKNOWN
// exits directly, without implying that a previous session was lost. Only on
// the connection the update itself made: a later one asks as usual.
function afterUpdate(view: LiveView | null): boolean {
  const m = view?.message;
  const s = m?.snapshot;
  return !!s?.notices.positionCheckRequired && !s.notices.previousLiveSession && !cutShort(s) &&
    s.overlays.length === 1 && m?.flash?.phase === 'done' && m.flash.versionCheck?.ok === true &&
    m.flash.checkedEpoch === s.epoch && m.postFlash?.phase === 'clear';
}

/** Opens the question again (the Position panel's button, the Run step's list). */
export function askUnknownAgain(model?: WorkspaceModel | null): void {
  requested.value = model?.live.value.message?.snapshot.epoch ?? null;
  laterFor.value = null;
}

function unknownSnapshot(view: LiveView | null) {
  const s = view?.message?.snapshot ?? null;
  return !unknownApplies(view) || s === null || s.classification?.dialectId === null ? null : s;
}

function deferred(view: LiveView | null, epoch: number) {
  return laterFor.value === epoch || (afterUpdate(view) && requested.value !== epoch);
}

export function UnknownModal({ model }: { readonly model: WorkspaceModel | null }): ComponentChild {
  const [asking, setAsking] = useState<Asking>(null);
  const [note, setNote] = useState<string | null>(null);
  const view = model?.live.value ?? null;
  const s = unknownSnapshot(view);
  if (s === null) return null;
  const send = model?.actions.value?.motion;
  const hv = homingView(view, settingsOf(view));
  const run = (command: Parameters<NonNullable<typeof send>>[0]): void => {
    setAsking(null);
    setNote(null);
    void send?.(command).then(setNote);
  };
  if (asking !== null) return confirmFor(asking, hv, run, () => setAsking(null));
  if (deferred(view, s.epoch)) return null;
  const alarm = ['alarm', 'shutdown', 'panic', 'softAlarm'].includes(s.live.machineClass ?? '');
  const available = hv.enabled && !alarm && !stalledHomeReport(s);
  const history = historyLine(view);
  const { reading, status } = positionStatus(s, alarm, note, !!view?.lostHere);
  // Inside the one machine-message modal (AppShell's banner stack), so it never stacks on another dialog.
  return h(
    'div',
    { class: 'unknown-exits unknown-question', 'data-region': 'unknown-exits', role: 'group', 'aria-labelledby': 'unknown-question-title' },
    h('h2', { id: 'unknown-question-title', class: 'choice-title' }, questionTitle(s)),
    status,
    history === null ? null : h('p', null, history),
    h(
      'div',
      { class: 'notice-actions' },
      cutShort(s) ? null : h('button', { type: 'button', class: 'small primary', 'data-action': 'unknown-verify', 'data-machine-control': 'verify', onClick: () => run({ op: 'positionVerify' }) }, w6Verify()),
      available ? h('button', { type: 'button', class: 'small', 'data-action': 'unknown-position', disabled: reading, 'data-machine-control': 'home', onClick: () => requestHome({ kind: 'position', axes: POSITION_AXES }, setAsking, run) }, positionLabel('Set position…')) : null,
      spindleOff(s, () => run({ op: 'spindleOff' })),
      h('button', { type: 'button', class: 'small', 'data-action': 'unknown-later', onClick: () => { laterFor.value = s.epoch; } }, 'Later'),
    ),
  );
}

/** The question covers the Spindle section, so its Off is here while the spindle is on. It answers nothing. */
function spindleOff(s: NonNullable<ReturnType<typeof unknownSnapshot>>, onClick: () => void): ComponentChild {
  return displayReadouts(s)?.spe === 1 ? h('button', { type: 'button', class: 'small', 'data-output-off': '', onClick }, 'Spindle off') : null;
}

/** The Position panel's small way back to the question, while UNKNOWN holds. */
export function UnknownChip({ model }: { readonly model: WorkspaceModel | null }): ComponentChild {
  const view = model?.live.value ?? null;
  if (!unknownApplies(view) || view?.message?.snapshot.classification?.dialectId === null) return null;
  return h('div', { class: 'unknown-chip', 'data-position': 'unknown' },
    h('strong', null, 'Position not verified.'), ' ',
    h('button', { type: 'button', class: 'small', 'data-action': 'unknown-ask', onClick: () => askUnknownAgain(model) }, 'Check…'),
    (laterFor.value === view?.message?.snapshot.epoch || canRetryHome(view) || afterUpdate(view)) ? h(HomeQuick, { model }) : null);

}

function canRetryHome(view: LiveView | null): boolean {
  const s = view?.message?.snapshot;
  if (!s?.live.interruptedHome || !s.interruptedRest) return false;
  const hv = homingView(view, settingsOf(view));
  return hv.enabled && hv.configured.length > 0;
}

function positionStatus(s: NonNullable<ReturnType<typeof unknownSnapshot>>, alarm: boolean, note: string | null, lostHere: boolean) {
  const reading = s.motion?.op === 'change' || s.notices.change?.kind === 'pending';
  const outcome = note ?? (s.notices.change?.unverified ? s.notices.change.text : null);
  const status = h('div', null,
    h('p', null, questionDetail(s, alarm, lostHere)),
    reading || outcome ? h('p', { role: 'status' }, reading ? 'Reading…' : outcome) : null,
  );
  return { reading, status };
}

function questionDetail(s: NonNullable<ReturnType<typeof unknownSnapshot>>, alarm: boolean, lostHere: boolean): string {
  if (stalledHomeReport(s)) return RESET_AFTER_INTERRUPTED_HOME;
  if (alarm && s.live.interruptedHome) return [s.notices.limitHit, RESET_AFTER_INTERRUPTED_HOME].filter(Boolean).join(' ');
  return s.notices.limitHit ?? questionBody(s, lostHere);
}

function questionTitle(s: NonNullable<ReturnType<typeof unknownSnapshot>>): string {
  return s.live.interruptedJob ? w6CutJobQuestion() : w6Question();
}

/** A job that was cut off says more than how the link ended, so it comes first. */
function questionBody(s: NonNullable<ReturnType<typeof unknownSnapshot>>, lostHere: boolean): string {
  if (s.live.interruptedJob) return displayReadouts(s)?.spe === 1 ? w6CutJobBodySpindleOn() : w6CutJobBody();
  if (!s.notices.previousLiveSession) return 'The machine is not homed: home again before relying on positions.';
  return lostHere ? w6LostBody() : w6QuestionBody();
}
