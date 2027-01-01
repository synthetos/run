import { historyLine } from '../live/linkHistory.ts';
/**
 * While the position is not verified (UNKNOWN), one question on connect (W6): its words and answers are in
 * unknownQuestion.ts. The answer that trusts the position is one click where allowed; Set position… is G28.3 (C26).
 * Putting it off leaves Home (C4) in the Position card when configured. Check… reopens the question.
 * After a reload another board gets no question: its Position card shows the exits at once.
 * It is drawn inside the one machine-message modal (AppShell's banner
 * stack). A board Run could not identify is the control card's, not this.
 */
import { h, type ComponentChild } from 'preact';
import { signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { settingsOf } from './boardFacts.ts';
import { HomeQuick, confirmFor, requestHome, unknownApplies, type Asking } from './homing.ts';
import type { LiveView, WorkspaceModel } from './model.ts';
import { homingView } from './motion.ts';
import { POSITION_AXES, positionLabel } from './homeControls.ts';
import { viewWait } from './pressWait.ts';
import { displayReadouts } from './spindleReadout.ts';
import { POSITION_NOT_VERIFIED, cutShort, positionQuestion, type PositionQuestion } from './unknownQuestion.ts';

/** The connection (snapshot epoch) the question was put off for, or null. */
const laterFor = signal<number | null>(null);

const requested = signal<number | null>(null);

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

/** After a reload, a board that was not the one connected then: the last session says nothing about its position. */
function otherBoard(view: LiveView | null): boolean {
  const s = view?.message?.snapshot;
  return s?.notices.reloadBoard === 'different' && view?.lostHere !== true && !cutShort(s);
}

/** The Position card shows the exits at once, and the question waits until it is asked for. */
function directExits(view: LiveView | null): boolean {
  return afterUpdate(view) || otherBoard(view);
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
  return laterFor.value === epoch || (directExits(view) && requested.value !== epoch);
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
  const question = positionQuestion(s, view ?? {});
  const available = question.setPosition && hv.enabled;
  const wait = viewWait(view);
  const history = historyLine(view);
  const { reading, status } = positionStatus(s, question, note);
  // Inside the one machine-message modal (AppShell's banner stack), so it never stacks on another dialog.
  return h(
    'div',
    { class: 'unknown-exits unknown-question', 'data-region': 'unknown-exits', role: 'group', 'aria-labelledby': 'unknown-question-title' },
    h('h2', { id: 'unknown-question-title', class: 'choice-title' }, question.title),
    status,
    history === null ? null : h('p', null, history),
    h(
      'div',
      { class: 'notice-actions' },
      question.verify === null ? null : h('button', { type: 'button', class: 'small primary', 'data-action': 'unknown-verify', 'data-machine-control': 'verify', onClick: () => run({ op: 'positionVerify' }) }, question.verify),
      available ? h('button', { type: 'button', class: 'small', 'data-action': 'unknown-position', disabled: reading || wait !== null, title: wait ?? undefined,'data-machine-control': 'home', onClick: () => requestHome({ kind: 'position', axes: POSITION_AXES }, setAsking, run) }, positionLabel('Set position…')) : null,
      spindleOff(s, () => run({ op: 'spindleOff' })),
      h('button', { type: 'button', class: 'small', 'data-action': 'unknown-later', onClick: () => { laterFor.value = s.epoch; } }, question.later),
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
    h('strong', null, POSITION_NOT_VERIFIED), ' ',
    h('button', { type: 'button', class: 'small', 'data-action': 'unknown-ask', onClick: () => askUnknownAgain(model) }, 'Check…'),
    (laterFor.value === view?.message?.snapshot.epoch || canRetryHome(view) || directExits(view)) ? h(HomeQuick, { model }) : null);

}

function canRetryHome(view: LiveView | null): boolean {
  const s = view?.message?.snapshot;
  if (!s?.live.interruptedHome || !s.interruptedRest) return false;
  const hv = homingView(view, settingsOf(view));
  return hv.enabled && hv.configured.length > 0;
}

/** What the last press came to, unless the question's title or sentence says just that already (TN-2). */
function outcomeOf(s: NonNullable<ReturnType<typeof unknownSnapshot>>, { title, body }: PositionQuestion, note: string | null): string | null {
  const text = note ?? (s.notices.change?.unverified ? s.notices.change.text : null);
  return text === `${title}.` || text === body ? null : text;
}

function positionStatus(s: NonNullable<ReturnType<typeof unknownSnapshot>>, question: PositionQuestion, note: string | null) {
  const { body } = question;
  const reading = s.motion?.op === 'change' || s.notices.change?.kind === 'pending';
  const outcome = outcomeOf(s, question, note);
  const status = h('div', null,
    body === null ? null : h('p', null, body),
    reading || outcome ? h('p', { role: 'status' }, reading ? 'Reading…' : outcome) : null,
  );
  return { reading, status };
}
