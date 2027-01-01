/**
 * The machine strip (WORKSPACE_SPEC "Fixed machine strip"; SAFETY §4.4 as
 * amended by OD-6): the machine's state in plain words, the live readouts,
 * and Pause and Stop job in a fixed place.
 *
 * - Pause (W2, "Pause", with the canonical tooltip) and Stop job are always
 *   in the same place and the same size in every view. They are enabled
 *   whenever a machine is LIVE in this browser (SAFETY §4.1, D1: never gated
 *   by sign-in, a view or a mode), exactly as the safety bar's stop button
 *   was. Prerendered and without a machine they are disabled and say why.
 * - Quiet while the machine is at rest, prominent while anything may be
 *   moving, held or queued (`StopBarView.prominent`). Same size either way.
 * - The state band strings come from @synthetos/safety (T-S32): W7 NOT
 *   CONNECTED, W6 after a session that ended while LIVE, W30 with W10 for a
 *   hold, what a Pause has come to (Pausing…, no answer yet, idle), and STOP
 *   NOT DELIVERED.
 *
 * - Disconnect sits in the connection area (beside the state title) whenever
 *   a port is open or opening, so it is reachable from every view, not only
 *   from the Run view's Connect card. A refused Disconnect says why.
 *
 * A pure function of its props.
 */
import { h, type ComponentChild } from 'preact';
import { screenLock } from '../machine-worker/wakeLock.ts';
import { PAUSED_AT_REST, STOP_TEXT, w10, w2Label, w2Tooltip, w30, w7 } from '@synthetos/safety';
import { machineLabel, STOP_UNAVAILABLE, type StopBarView } from '../shell/SafetyBar.tsx';
import { ContextHelp } from '../shell/ContextHelp.tsx';
import { signalText } from '../shell/signal.tsx';
import type { StripStatus } from './status.ts';
import { STOP_JOB_PHASE1, STOP_JOB_PHASE2, STOP_JOB_HOLD_OUTPUTS } from './stopJobText.ts';
import { stripReadouts } from './stripReadouts.ts';
import { pressHandlers } from './pressAction.ts';

export interface MachineStripProps {
  readonly pendant?: ComponentChild;
  /** Setup keeps the stop buttons live while other machine actions remain locked. */
  readonly stopsOnly?: boolean;
  readonly gatedDisconnect?: boolean;
  readonly status: StripStatus;
  readonly stop: StopBarView | null;
  /** A program stop's own warning (W17) can be read on the job card right now (ProgramStopWarning.tsx). */
  readonly stopWarningShown?: boolean;
  readonly previousSession: boolean;
  readonly onPause?: () => void;
  readonly onStopJob?: () => void;
  /** Phase 2: shown in the held band only while this session holds its own motion (SAFETY §4.5b). */
  readonly onResume?: () => void;
  /** Phase 2: the worker's motion flag. Stop job then runs the flush sequence instead of a feedhold. */
  readonly motion?: boolean;
  /** Identified edge-next >=450.04; does not imply spph/coph are enabled. */
  readonly holdOutputs?: boolean;
  /** Present while a port is open or opening: Disconnect, and why the last one was refused. */
  readonly connection?: { readonly onDisconnect: () => void; readonly retry?: (() => void) | undefined; readonly refused: string | null } | null;
  /** While no port is open: the Connect flow (owner, 2026-11-03: Connect lives beside the state, not in the pane). */
  readonly connect?: ComponentChild;
}

// What Stop job does (stopJobText.ts, shared with the Safety view so the two never disagree).
export { STOP_JOB_PHASE1, STOP_JOB_PHASE2 };

type ResumeProps = Pick<MachineStripProps, 'gatedDisconnect' | 'onResume' | 'stopsOnly'>;

function resumeButton({ gatedDisconnect, onResume, stopsOnly }: ResumeProps): ComponentChild {
  return onResume === undefined ? null : h('button', { type: 'button', class: 'small resume', disabled: stopsOnly, title: gatedDisconnect ? 'Signed out' : stopsOnly ? 'Close setup to resume' : undefined, 'data-machine-control': 'resume', onClick: onResume }, 'Resume');
}

function holdBand(props: ResumeProps, { outputsOff: off = false, programStop = false, onlyHolds = false }: StopBarView): ComponentChild {
  // The program's own stop, warned of on its card or with the outputs proved off (heldView): only Resume; the state is
  // the strip's title.
  if (programStop) return h('div', { class: 'state-meta state-band', 'data-state': 'held', 'data-stop': 'program' }, resumeButton(props));
  const note = onlyHolds ? null : h('span', { class: 'state-band-note', 'data-safety': 'W10' }, ` ${w10()}`);
  return h(
    'div',
    { class: 'state-meta state-band', 'data-state': 'held', ...(off ? { role: 'status' } : { 'data-safety': 'W30', role: 'alert' }) },
    off ? h('strong', { class: 'band-text' }, STOP_TEXT.paused) : h('span', { class: 'band-text' }, h('strong', null, w30()), note),
    resumeButton(props),
  );
}

function band(props: MachineStripProps): ComponentChild {
  const { status, stop: view, previousSession, stopsOnly } = props;
  if (view?.band === 'held') return holdBand(props, view);
  if (view?.band === 'pausing') {
    return h('div', { class: 'state-meta state-band', 'data-state': 'pausing', role: 'status' }, h('span', { class: 'band-text' }, h('strong', null, STOP_TEXT.pausing)));
  }
  if (view?.band === 'pause-no-answer') {
    return h('div', { class: 'state-meta state-band warn', 'data-state': 'pause-no-answer', role: 'alert' }, h('span', { class: 'band-text' }, h('strong', null, STOP_TEXT.pauseNoAnswer)));
  }
  if (view?.band === 'paused-idle') {
    return h('div', { class: 'state-meta state-band', 'data-state': 'paused-idle', role: 'status' }, h('span', { class: 'band-text' }, h('strong', null, idleText(view))));
  }
  if (!status.connected) {
    // Owner, 2026-11-04: W6 is asked once, after connecting (the "state unknown" choice), not printed here first.
    return h('div', { class: 'state-meta', 'data-state': previousSession ? 'previous-session' : 'not-connected' },
      stopsOnly ? h('span', { class: 'sr-only', 'data-safety': 'W7' }, w7()) : h(ContextHelp, { id: 'connection-help', label: 'About the disconnected state', safety: 'W7', below: true }, ...signalText(w7())));
  }
  return connectedMeta(status, stopsOnly);
}

/**
 * The machine and board under the state title, one part per " · " piece. Like the read-only text (owner 149), a part
 * that does not fit wraps out of sight whole instead of being cut mid-word (workspace.css `.name-parts`); the full
 * line is the title.
 */
function nameLine(name: string): ComponentChild {
  const parts = name.split(' · ');
  return h('small', { class: 'name-parts', 'data-strip': 'name', title: name, 'aria-label': name }, parts.map((part, i) => h('span', { class: 'name-part', key: i }, i === 0 ? part : `· ${part}`)));
}

/**
 * A connected board's pill and text. A pill with help (a read-only board, owner 2026-11-18, picture 149): its words
 * open the details, and the text beside it shows only when it fits whole (workspace.css `.state-meta[data-fit]`).
 */
function connectedMeta(status: StripStatus, stopsOnly?: boolean): ComponentChild {
  const pill = status.pill;
  const pillBody = pill === null ? null : stopsOnly || pill.help === undefined ? pill.text : h(ContextHelp, { id: 'strip-pill-help', label: `${pill.text}: details`, trigger: pill.text, below: true }, pill.help);
  return h(
    'div',
    { class: 'state-meta', 'data-state': 'connected', ...(pill?.help === undefined ? {} : { 'data-fit': '' }) },
    pill === null ? null : h('span', { class: `pill ${pill.tone}` }, pillBody),
    status.text === null ? null : h('span', { class: 'meta-text', title: status.text }, status.text),
  );
}

/** A Pause at rest: "nothing changed" only while no change was on its way to the board. */
const idleText = (view: StopBarView | null): string => view?.changeOut === true ? PAUSED_AT_REST : STOP_TEXT.pausedIdle;

/** The last stop request's result, in plain words (SAFETY §4.3; OD-6). */
export function outcomeText(view: StopBarView | null, motion = false): { readonly kind: 'delivered' | 'not-delivered'; readonly text: string; readonly feedhold?: true } | null {
  const outcome = view?.outcome;
  if (outcome === null || outcome === undefined) return null;
  if (outcome.kind === 'delivered' && outcome.action === 'pause' && outcome.idle === true && outcome.machines.length === 1) return { kind: 'delivered', text: idleText(view) };
  if (outcome.kind === 'not-delivered') {
    const missing = outcome.machines.filter((m) => !m.delivered).map((m) => machineLabel(m.machine));
    const failure = missing.length > 0 ? `${STOP_TEXT.notDelivered} (${missing.join(', ')})` : STOP_TEXT.notDelivered;
    const sent = outcome.machines.filter(m => m.delivered).map(m => machineLabel(m.machine));
    const receipt = sent.length ? delivery(outcome, sent.join(', '), motion).text : '';
    return { kind: 'not-delivered', text: receipt ? failure + ' ' + receipt : failure };
  }
  return delivery(outcome, outcome.machines.map(m => machineLabel(m.machine)).join(', '), motion);
}

function delivery(outcome: NonNullable<StopBarView['outcome']>, machines: string, motion: boolean): { kind: 'delivered'; text: string; feedhold?: true } {
  if (outcome.action === 'pause') return { kind: 'delivered', text: `${w2Label()} went out to ${machines}` };
  // Phase 2: the session runs the flush sequence and reports "Stopped: …" in the strip from polled state.
  if (motion && outcome.holdOnly !== true) return { kind: 'delivered', text: `${outcome.action === 'stopJob' ? STOP_TEXT.stopJob : 'Spindle off'} delivered to ${machines}.` };
  // Phase 1, and any board in a state without the full stop: only `!` went out (machine reducer, SAFETY §4.4), so
  // "delivered" alone would read as "the job is stopped, spindle off". Say what the machine actually got.
  return { kind: 'delivered', feedhold: true, text: `${outcome.action === 'stopJob' ? STOP_TEXT.stopJob : 'Spindle off'} went out as ${w2Label()} (feedhold) to ${machines}. Use your E-stop to remove power.` };
}

function stopButtons({ stop: view, onPause, onStopJob, motion, holdOutputs }: MachineStripProps): ComponentChild {
  const available = view?.available === true;
  const prominent = available && view?.prominent === true ? 'true' : 'false';
  const pause = available && onPause !== undefined;
  const stop = available && onStopJob !== undefined;
  return h(
    'div',
    { class: 'stop-group', 'data-region': 'stop-controls', 'data-prominent': prominent },
    h(
      'button',
      {
        type: 'button',
        class: 'stop-button pause',
        'data-safety': 'W2',
        'data-machine-control': 'stop',
        'data-prominent': prominent,
        title: pause ? w2Tooltip() : STOP_UNAVAILABLE,
        // On the press, not the release (pressAction.ts): never behind a frame of the 3D view.
        ...(pause ? pressHandlers('pause', onPause) : { disabled: true, 'aria-describedby': 'stop-unavailable' }),
      },
      h('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true', class: 'pause-icon' }, h('rect', { x: '3.5', y: '2.5', width: '3', height: '11', rx: '.5' }), h('rect', { x: '9.5', y: '2.5', width: '3', height: '11', rx: '.5' })),
      h('span', null, w2Label()),
    ),
    h(
      'button',
      {
        type: 'button',
        class: 'stop stop-job',
        'data-action': 'stop-job',
        'data-machine-control': 'stop',
        'data-prominent': prominent,
        title: stop ? (motion ? STOP_JOB_PHASE2 : holdOutputs ? STOP_JOB_HOLD_OUTPUTS : STOP_JOB_PHASE1) : STOP_UNAVAILABLE,
        ...(stop ? pressHandlers('stop-job', onStopJob) : { disabled: true, 'aria-describedby': 'stop-unavailable' }),
      },
      h('span', { class: 'stop-mark', 'aria-hidden': 'true' }),
      h('span', null, STOP_TEXT.stopJob),
    ),
    available ? null : h('span', { id: 'stop-unavailable', class: 'sr-only' }, STOP_UNAVAILABLE),
  );
}

function connectionArea({ connection, connect, stopsOnly, gatedDisconnect }: MachineStripProps): ComponentChild {
  if (connection === undefined || connection === null) return connect === undefined ? null : h('div', { class: 'strip-connection', 'data-region': 'strip-connection', inert: stopsOnly }, connect);
  return h(
    'div',
    { class: 'strip-connection', 'data-region': 'strip-connection', inert: stopsOnly && !gatedDisconnect },
    connection.retry ? h('button', { type: 'button', class: 'small strip-disconnect', 'data-action': 'reconnect', onClick: connection.retry }, 'Reconnect') :
    h('button', { type: 'button', class: 'small strip-disconnect', 'data-action': 'disconnect', onClick: connection.onDisconnect, title: 'Close the serial port. The board keeps running what it already has.' }, 'Disconnect'),
  );
}

/**
 * A program stop is a hold like any other (W30 with W10, SAFETY §4.4 step 5) unless both outputs are proved off or the
 * job card's own warning (W17) is in sight.
 */
function heldView({ stop, stopWarningShown = false }: MachineStripProps): StopBarView | null {
  return stop?.programStop !== true || stop.outputsOff === true || stopWarningShown ? stop : { ...stop, programStop: false };
}

function stopDisplay(props: MachineStripProps) {
  const { status, motion = false } = props;
  const stop = heldView(props);
  // A retry may change the Pause band, never urgent stop advice or the space for readouts.
  // A job can also report an unanswered Pause directly, without a FAULT overlay.
  const priority = status.stopPriority === true;
  const reported = outcomeText(stop, motion);
  // Never repeat or revive "Paused: the machine was idle, nothing changed".
  const outcome = (priority || stop?.band === 'paused-idle') && reported?.text === idleText(stop) ? null : reported;
  return { stop: priority && stop?.band ? { ...stop, band: null } : stop, outcome };
}

export function MachineStrip(props: MachineStripProps): ComponentChild {
  const { status } = props;
  const { stop, outcome } = stopDisplay(props);
  const held = stop?.band === 'held';
  // "spindle still on" only when the board reports spe=1 while held; wording only, nothing decides on it.
  const title = held ? (status.spindleOn ? STOP_TEXT.pausedSpindleOn : STOP_TEXT.paused) : status.title;
  const tone = held ? 'hold' : status.tone;
  const strip = h(
    'section',
    { class: 'statebar', 'data-setup-stops': props.stopsOnly, 'data-region': 'machine-strip', 'data-tone': tone, 'data-alarm-band': status.tone === 'alarm' && !status.stopPriority ? 'replaceable' : undefined, 'aria-label': 'Machine state and stop controls' },
    h(
      'div',
      { class: 'state-title' },
      h('span', { class: 'state-dot', 'aria-hidden': 'true' }),
      h('div', null, h('strong', { 'data-strip': 'state' }, title), nameLine(status.name),
        screenLock.status.value === null ? null : h('small', { 'data-strip': 'wake' }, `Wake lock: ${screenLock.status.value}`)),
    ),
    connectionArea(props),
    props.pendant,
    band({ ...props, stop }),
    stripReadouts(status, stop),
    stopButtons(props),
  );
  return [strip,
    !props.connection?.refused ? null : h('p', { class: 'strip-disconnect-refused', role: 'alert', 'data-disconnect': 'refused' }, props.connection.refused),
    outcome === null
      ? null
      : h('p', { class: `stop-outcome ${outcome.kind}`, 'data-stop-outcome': outcome.kind,
        'data-delivery': outcome.feedhold ? 'feedhold' : undefined, role: outcome.kind === 'not-delivered' ? 'alert' : 'status' }, outcome.text),
  ];
}
