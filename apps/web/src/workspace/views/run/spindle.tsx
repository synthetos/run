import { atToolChange } from '../../toolChangeControls.ts';
import { speedField, type SpeedField } from './speedField.ts';
import { c24 } from '@synthetos/safety';
import { probeControlNote, probeControlReason, probeSnapshotOf } from '../../probe/probeView.ts';
import { h, type ComponentChild } from 'preact';
import type { MotionCommand, SnapshotMessage } from '../../../machine-worker/rpc.ts';
import { ContextHelp } from '../../../shell/ContextHelp.tsx';
import { Icon } from '../../icons.ts';
import { connected, type WorkspaceModel } from '../../model.ts';
import { motionUi, type MotionUi } from '../../motion.ts';
import { answered, remember } from '../../../live/motionAnswers.ts';
import type { MachineCoolant } from '@synthetos/library';
import { coolantIsOn, coolantReadout } from '../../coolant.ts';
import { selectedCoolant } from '../../library.ts';
import { COOLANT_TITLE, displayReadouts, NOT_REPORTED, SPINDLE_TITLE, UNKNOWN } from '../../status.ts';
import { readsWait } from '../../pressWait.ts';
import { spindleLimits, spindleRanges, spindleState, startRpm } from '../../spindleReadout.ts';
import { CoolantToggle } from './coolantToggle.tsx';
import { ConfirmCard } from '../../ui.ts';
import { isLive, LIVE_HOOKS, motionNote, STATIC_HOOKS, type Hooks } from './motionHooks.tsx';

/**
 * Spindle and coolant (SAFETY §4.5b, H52). The readouts are what the board reports (edge-next `spe`, `spc`,
 * `spd`, `sps`, `cof`, `com`), from its status list or the GETs Run asks about once a second, labelled
 * commanded: TinyG measures nothing. Nothing that pauses or stops reads them. In a motion session the controls
 * send M3/M4 with S, M5, M7, M8 and M9; Spindle on asks C24 first once per browser.
 */
function spindleBody({ model, compact = false }: SpindleProps, hk: Hooks): ComponentChild {
  const { view, r, spindle, spindleLine, snapshot, coolant, kind, lost, outputStops, limits, ranges } = spindleReadouts({ model });
  const ui = motionUi(view);
  const toolChange = atToolChange(snapshot);
  const { blocked, shown } = spindleBlock(snapshot, toolChange);
  const send = model?.actions.value?.motion;
  const speed = speedField(hk, { min: 1, max: 100000, default: startRpm(ranges) }, 'Spindle speed must be 1 to 100000.', 'spindle-rpm-error');
  const [asking, setAsking] = hk.state<'cw' | 'ccw' | null>(null);
  const [note, setNote] = hk.state<string | null>(null);
  const on = ui.enabled && send !== undefined && blocked === null;
  // Spindle and coolant off are stop-class: offered whenever a motion session is connected, never gated.
  const off = send !== undefined && outputStops && ui.connected;
  const run = (command: MotionCommand): void => {
    setNote(null);
    void send?.(command).then(setNote);
  };
  const start = (direction: 'cw' | 'ccw'): void => {
    if (!on || !speed.valid) return;
    if (answered('C24')) run({ op: 'spindleOn', direction, rpm: speed.value });
    else setAsking(direction);
  };
  // One coolant toggle named by what the machine says is wired (owner 2026-11-18, 151 and 152; coolantToggle.ts).
  const coolantRow = h(CoolantToggle, { kind, pressed: coolantIsOn(r), canOn: ui.enabled && send !== undefined && !toolChange, canOff: off, wait: readsWait(snapshot), run });
  return h(
    'section',
    { class: `insp sec-spindle${compact ? ' compact' : ''}`, 'aria-labelledby': 'spindle-title' },
    // The inspector panes hide this header (workspace.css .insp-pane > .insp > header), so nothing a person needs lives in it.
    h('header', null, h('h2', { id: 'spindle-title' }, 'Spindle and coolant'), h('span', { class: 'tag' }, 'Commanded')),
    compact ? null : spindleReadout({ spindle, spindleLine, snapshot, coolant }),
    spindleControls({ blocks: snapshot?.spindleBlocks, wait: readsWait(snapshot), ui, off, run, on, start, speed, asking, setAsking, coolantRow, lost, limits }),
    speed.error,
    motionNote(shown ?? note),
  );
}

/** Why Spindle on is off, and the line under the card: a plate still out is Position's to say, with its button. */
function spindleBlock(snapshot: unknown, toolChange: boolean): { readonly blocked: string | null; readonly shown: string | null } {
  if (toolChange) return { blocked: IDLE_ONLY, shown: IDLE_ONLY };
  const probe = probeSnapshotOf(snapshot);
  return { blocked: probeControlReason(probe, 'spindle'), shown: probeControlNote(probe, 'spindle') };
}

const IDLE_ONLY = 'Only allowed while the machine is idle.';

type SpindleProps = { readonly model?: WorkspaceModel | null; readonly compact?: boolean };

function spindleReadouts({ model }: { readonly model: WorkspaceModel | null | undefined }) {
  const view = model?.live.value ?? null;
  const snapshot = view !== null && connected(view) ? view.message?.snapshot : undefined;
  const r = displayReadouts(snapshot);
  const { text: spindle, live, lost } = spindleState(snapshot);
  const spindleLine = snapshot === undefined ? 'Not connected' : spindle === UNKNOWN ? 'Unknown' : spindle;
  const kind = selectedCoolant.value;
  const coolant = coolantLine(snapshot === undefined ? null : live, kind);
  const limits = spindleLimits(view, snapshot);
  const ranges = spindleRanges(view, snapshot);
  const outputStops = (view?.message?.outputStops ?? view?.message?.motion) === true;
  return { view, r, spindle, spindleLine, snapshot, coolant, kind, lost, outputStops, limits, ranges };
}

/** The card's coolant line: "Flood on", "Coolant off", "Coolant: not reported"; none when nothing is wired and it is off. */
function coolantLine(r: ReturnType<typeof displayReadouts> | null, kind: MachineCoolant | null): string | null {
  if (r === null) return kind === 'none' ? null : 'Coolant: not connected';
  const text = coolantReadout(r, kind);
  if (text === 'Not used') return null;
  return text === NOT_REPORTED || text === 'Unknown' ? `Coolant: ${text === 'Unknown' ? 'unknown' : text}` : text;
}

function spindleControls({ blocks, wait, ui, off, run, on, start, speed, asking, setAsking, coolantRow, lost, limits }: { readonly blocks: SessionSnapshot['spindleBlocks']; readonly wait: string | null; readonly limits: string | null; readonly lost: boolean; readonly ui: MotionUi; readonly off: boolean; readonly run: (command: MotionCommand) => void; readonly on: boolean; readonly start: (direction: "cw" | "ccw") => void; readonly speed: SpeedField; readonly asking: "cw" | "ccw" | null; readonly setAsking: (v: "cw" | "ccw" | null) => void; readonly coolantRow: ComponentChild }): ComponentChild {
  return h(
    'div',
    { class: 'spindle-controls', title: ui.reason ?? speed.reason ?? undefined },
    spindleDirection({ blocks, off, run, on: on && speed.valid, start, reason: wait ?? speed.reason }),
    lost ? null : h(
      'label',
      { class: 'spindle-speed' },
      h('span', { class: 'sr-only' }, 'Speed'),
      h('input', { ...speed.input(on), ...(limits && speed.valid ? { 'aria-describedby': 'spindle-limits', ...(on ? { title: limits } : {}) } : {}), 'aria-label': 'Spindle speed, rpm (commanded)', 'data-machine-control': 'spindle' }),
      h('small', null, 'rpm')
    ),
    // The readouts' meaning ("commanded, never measured; never rely on it for safety") beside the controls, visible in every pane.
    h(ContextHelp, { id: 'spindle-help', label: 'About spindle and coolant readouts', end: true }, SPINDLE_TITLE, ' ', COOLANT_TITLE),
    limits === null ? null : h('small', { id: 'spindle-limits', class: 'sr-only', 'data-spindle': 'limits' }, limits),
    asking === null || blocks?.[asking] || !on || !speed.valid
      ? null
      : spindleConfirmation({ asking, rpm: speed.value, setAsking, run }),
    coolantRow
  );
}

function spindleConfirmation({ asking, rpm, setAsking, run }: { readonly asking: "cw" | "ccw"; readonly rpm: number; readonly setAsking: (v: "cw" | "ccw" | null) => void; readonly run: (command: MotionCommand) => void }): ComponentChild {
  return h(
    ConfirmCard,
    {
      text: c24({ direction: asking === 'cw' ? 'CW' : 'CCW', rpm }),
      confirm: 'Start spindle',
      safety: 'C24',
      onCancel: () => setAsking(null),
      onConfirm: () => {
        remember('C24');
        const direction = asking;
        setAsking(null);
        run({ op: 'spindleOn', direction, rpm });
      },
    },
  );
}

function spindleDirection({ blocks, off, run, on, start, reason }: { readonly blocks: SessionSnapshot['spindleBlocks']; readonly reason: string | null; readonly off: boolean; readonly run: (command: MotionCommand) => void; readonly on: boolean; readonly start: (direction: "cw" | "ccw") => void }): ComponentChild {
  const control = (direction: 'cw' | 'ccw') => {
    const why = reason ?? blocks?.[direction];
    if (on && !why) return { onClick: () => start(direction) };
    return { disabled: true, title: why, 'aria-description': why };
  };
  return h(
    'div',
    { class: 'seg full', role: 'group', 'aria-label': 'Spindle direction' },
    h('button', { type: 'button', key: 'off', 'data-output-off': '', 'data-machine-control': 'spindle', ...(off ? { onClick: () => run({ op: 'spindleOff' }) } : { disabled: true }) }, 'Off'),
    h('button', { type: 'button', key: 'cw', 'data-machine-control': 'spindle', ...control('cw') }, 'CW'),
    h('button', { type: 'button', key: 'ccw', 'data-machine-control': 'spindle', ...control('ccw') }, 'CCW')
  );
}

function spindleReadout({ spindle, spindleLine, coolant }: { readonly spindle: string; readonly spindleLine: string; readonly snapshot: SessionSnapshot | undefined; readonly coolant: string | null }): ComponentChild {
  return h(
    'div',
    { class: 'spindle-state' },
    h('span', { class: `spindle-mark${spindle.startsWith('On') ? ' on' : ''}`, 'aria-hidden': 'true' }, Icon('spindle', 26)),
    h(
      'div',
      { class: 'spindle-text' },
      h('strong', { 'data-spindle': 'spindle', title: SPINDLE_TITLE }, spindleLine),
      coolant === null ? null : h('small', { 'data-spindle': 'coolant', title: COOLANT_TITLE }, coolant)
    )
  );
}

function SpindleLive(props: SpindleProps): ComponentChild {
  return spindleBody(props, LIVE_HOOKS);
}

export function SpindleSection(props: SpindleProps = {}): ComponentChild {
  return isLive(props.model) ? h(SpindleLive, props) : spindleBody(props, STATIC_HOOKS);
}

type SessionSnapshot = SnapshotMessage['snapshot'];
