import { setupView } from './cloud/setupSync.ts';
import { selectedMachineStore } from './library.ts';
/**
 * Homing, set machine position, and the ways out of "state unknown" (owner 2026-11-02; SAFETY §3 and §4.5b as
 * amended, H65-H67, C4, C26).
 *
 * - `HomeSection` (the Run inspector's Home tab): Home all and Home per axis with G28.2, only for the axes whose
 *   switch and homing settings are configured; C4 first, naming the axes and that the machine moves to its
 *   switches. When homing is not configured it says why per axis and offers "Set machine position here (G28.3)"
 *   behind C26, for machines without switches.
 * - After Later, the Position card offers Home through HomeQuick. The UNKNOWN question itself
 *   offers verification where allowed and Set position, without starting motion.
 *
 * The session decides every request again; this only shows what will be allowed. Confirmations are inline, never a
 * modal over the stop controls (SAFETY §4.1 UI rules); Cancel has the focus.
 */
import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { stalledHomeReport } from './interruptedSearch.ts';
import { answered, remember } from '../live/motionAnswers.ts';
import { c4, c26, RESET_AFTER_INTERRUPTED_HOME } from '@synthetos/safety';
import type { MotionAxis, MotionCommand } from '../machine-worker/rpc.ts';
import { settingsOf } from './boardFacts.ts';
import { connected, type LiveView, type WorkspaceModel } from './model.ts';
import { axesText, homingView, type HomingView } from './motion.ts';
import { ConfirmCard } from './ui.ts';
import { homeButtons, homeTable, quickButtons } from './homeControls.ts';
import { HomingOffNote } from './homingNote.tsx';

type Send = (command: MotionCommand) => Promise<string | null>;

interface Hooks {
  state<T>(initial: T): [T, (v: T) => void];
}
const LIVE: Hooks = { state: <T,>(initial: T) => useState<T>(initial) as [T, (v: T) => void] };
const STATIC: Hooks = { state: <T,>(initial: T): [T, (v: T) => void] => [initial, () => undefined] };

function isLive(model: WorkspaceModel | null | undefined): boolean {
  return model?.actions.value?.motion !== undefined;
}

export type Asking = { readonly kind: 'home' | 'position'; readonly axes: readonly MotionAxis[] } | { readonly kind: 'verify' } | null;

/** The C4 text for the axes asked (the search distance from the controller's settings). */
function homeText(hv: HomingView, axes: readonly MotionAxis[]): string {
  const searches = axes.map((a) => hv.axes[a].searchMm).filter((v): v is number => v !== null);
  return c4({ axes: axesText(axes.map((a) => a)), searchMm: searches.length === 0 ? 0 : Math.max(...searches) });
}

/** The confirmation in progress, or null. */
/** Dispatch from a user action only. Verification always keeps its own question. */
export function requestHome(action: Asking, ask: (a: Asking) => void, run: (c: MotionCommand) => void): void {
  if (action?.kind === 'home' && answered('C4')) run({ op: 'home', axes: action.axes });
  else if (action?.kind === 'position' && answered('C26')) run({ op: 'setPosition', axes: action.axes });
  else ask(action);
}

/** The confirmation for a homing action (C4, C26, W6); also asked from the Run step's list. */
export function confirmFor(asking: Asking, hv: HomingView, run: (c: MotionCommand) => void, cancel: () => void): ComponentChild {
  if (asking === null) return null;
  if (asking.kind === 'verify') {
    return h(ConfirmCard, {
      text: 'Check that nothing is moving and that the machine is where you expect it. Run then trusts the position the board reports; it does not verify it. Home the machine before relying on soft limits.',
      confirm: 'I’ve checked the machine',
      safety: 'W6',
      onCancel: cancel,
      onConfirm: () => run({ op: 'positionVerify' }),
    });
  }
  if (asking.kind === 'home') return h(ConfirmCard, { text: homeText(hv, asking.axes), confirm: 'Home', safety: 'C4', onCancel: cancel, onConfirm: () => { remember('C4'); run({ op: 'home', axes: asking.axes }); } });
  return h(ConfirmCard, { text: c26(), confirm: 'Set machine position', safety: 'C26', onCancel: cancel, onConfirm: () => { remember('C26'); run({ op: 'setPosition', axes: asking.axes }); } });
}

function homeState({ model }: HomeProps, hk: Hooks) {
  const view = model?.live.value ?? null;
  const send: Send | undefined = model?.actions.value?.motion;
  const hv = homingView(view, settingsOf(view));
  const [asking, setAsking] = hk.state<Asking>(null);
  const [note, setNote] = hk.state<string | null>(null);
  const enabled = hv.enabled && send !== undefined;
  const run = (command: MotionCommand): void => {
    setAsking(null);
    setNote(null);
    void send?.(command).then(setNote);
  };
  return { view, hv, asking, setAsking: (a: Asking) => requestHome(a, setAsking, run), note, enabled, run };
}

function showSetup(hv: HomingView): boolean {
  const record = setupView.value.record;
  const noSwitches = record?.homing === 'none' && record.machineId !== null && record.machineId === selectedMachineStore.value.value;
  return !noSwitches && hv.read && hv.configured.length === 0;
}

function homeBody(props: HomeProps, hk: Hooks): ComponentChild {
  const controls = homeState(props, hk);
  const { view, hv, asking, setAsking, note, enabled, run } = controls;
  const change = hv.reason === RESET_AFTER_INTERRUPTED_HOME ? hv.reason : view?.message?.snapshot.notices.change?.text || null;
  return h(
    'section',
    { class: 'insp sec-home', 'aria-labelledby': 'home-title' },
    h('header', null, h('h2', { id: 'home-title' }, 'Home'), hv.read ? null : h('span', { class: 'tag', 'data-home': 'unread' }, 'Settings not read yet')),
    homeTable(controls, view),
    homeButtons(controls),
    enabled && showSetup(hv) ? h(HomingOffNote, null) : null,
    enabled ? confirmFor(asking, hv, run, () => setAsking(null)) : null,
    note === null && change === null ? null : h('p', { class: 'motion-note', role: 'status', 'data-home': 'note' }, note ?? change),
  );
}

type HomeProps = { readonly model?: WorkspaceModel | null; readonly zeroOnly?: boolean };

/** Simple (OD-13): Home all and Set machine zero here on one row, with their confirmations in place. */
function homeQuickBody(props: HomeProps, hk: Hooks): ComponentChild {
  const controls = homeState(props, hk);
  const { hv, asking, setAsking, enabled, run } = controls;
  const s = controls.view?.message?.snapshot;
  if (s && stalledHomeReport(s)) return null;
  const note = quickNote(controls);
  return h(
    'div',
    { class: 'home-quick', 'data-region': 'home-quick' },
    quickButtons(controls, props.zeroOnly),
    !props.zeroOnly && enabled && showSetup(hv) ? h(HomingOffNote, null) : null,
    enabled ? confirmFor(asking, hv, run, () => setAsking(null)) : null,
    note === null ? null : h('p', { class: 'motion-note', role: 'status', 'data-home': 'note' }, note),
  );
}

function HomeQuickLive(props: HomeProps): ComponentChild {
  return homeQuickBody(props, LIVE);
}

export function HomeQuick(props: HomeProps = {}): ComponentChild {
  return isLive(props.model) ? h(HomeQuickLive, props) : homeQuickBody(props, STATIC);
}

function HomeLive(props: HomeProps): ComponentChild {
  return homeBody(props, LIVE);
}

export function HomeSection(props: HomeProps = {}): ComponentChild {
  return isLive(props.model) ? h(HomeLive, props) : homeBody(props, STATIC);
}

/**
 * True when the UNKNOWN question applies: connected, classified, UNKNOWN the highest overlay, nothing moving, and
 * not READ_ONLY. READ_ONLY allows reads and stops only (SAFETY §4.1), so the session refuses "It hasn't moved" and
 * the question could never close (owner 164). There the card's Update firmware is the way out; the update restarts
 * the board, so UNKNOWN and the question come back on a board that can answer it.
 */
export function unknownApplies(view: LiveView | null): boolean {
  const s = view !== null && connected(view) ? (view.message?.snapshot ?? null) : null;
  return s !== null && s.primaryOverlay === 'UNKNOWN' && s.base === 'CONNECTED_UNKNOWN' && s.classification !== null && !s.overlays.includes('READ_ONLY');
}

function searchFailure(view: LiveView | null | undefined): string | null {
  const s = view?.message?.snapshot;
  const notices = s?.notices;
  if (s?.live.interruptedHome && notices?.change?.kind === 'failed') {
    return stalledHomeReport(s) ? RESET_AFTER_INTERRUPTED_HOME : notices.change.text;
  }
  return notices?.motion?.kind === 'failed' && notices.change?.at === notices.motion.at ? notices.motion.text : null;
}

function quickNote(controls: ReturnType<typeof homeState>): string | null {
  const notices = controls.view?.message?.snapshot.notices;
  const change = notices?.change;
  const manual = change?.kind === 'done' && notices?.position?.by === 'hand' && notices.position.at === change.at;
  return controls.note ?? (manual ? change.text : searchFailure(controls.view));
}
