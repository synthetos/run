/**
 * Probe Z (SAFETY §4.5c, H90; owner 2026-11-07): the mount under the Position readout, at Simple and Advanced. A
 * closed row with the Probe Z button (and the plate reminder while it is out); opened, the step the session is in.
 *
 * The session owns the probe: its step, the touch test, the plan, the outcome and whether the plate is out. This
 * keeps only what the owner is typing and which card is open, and sends the session's narrow commands. Pause and
 * Stop job stay in the machine strip throughout; nothing here covers them.
 */
import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import type { MotionCommand } from '../../machine-worker/rpc.ts';
import { Icon } from '../icons.ts';
import { uiLevel } from '../jobWorkflow.ts';
import type { LiveView, WorkspaceModel } from '../model.ts';
import { motionUi, noZ } from '../motion.ts';
import { ProbeBlocked } from './ProbeBlocked.tsx';
import { positionReason } from '../manualPosition.ts';
import { viewWait } from '../pressWait.ts';
import { blockCopy } from './probeCopy.ts';
import { initialForm, type ProbeForm } from './probeForm.ts';
import { lastThickness, rememberThickness } from './probeMemory.ts';
import { ProbeSetup, type ProbeSetupPlan } from './ProbeSetup.tsx';
import { probeView, type ProbeView } from './probeView.ts';
import { sessionCard } from './sessionCard.ts';

type Send = (command: MotionCommand) => Promise<string | null>;

/** The state hooks the body uses: Preact's live, inert when prerendered, and a recording pair in the tests. */
export interface Hooks {
  state<T>(initial: T): [T, (v: T) => void];
}
const LIVE: Hooks = { state: <T,>(initial: T) => useState<T>(initial) as [T, (v: T) => void] };
const STATIC: Hooks = { state: <T,>(initial: T): [T, (v: T) => void] => [initial, () => undefined] };

export interface ProbeZProps {
  readonly model?: WorkspaceModel | null;
}

export function probeZBody({ model }: ProbeZProps, hk: Hooks): ComponentChild {
  const view = model?.live.value ?? null;
  const send: Send | undefined = model?.actions.value?.motion;
  const pv = probeView(view);
  const probe = pv.probe;
  const ui = motionUi(view);
  const advanced = uiLevel.value.value === 'advanced';
  const system = probe?.system ?? 'G54';
  const [open, setOpen] = hk.state(false);
  const [form, setForm] = hk.state<ProbeForm | null>(null);
  const [continued, setContinued] = hk.state(false);
  const [note, setNote] = hk.state<string | null>(null);
  const [done, setDone] = hk.state<string | null>(null);
  const remembered = lastThickness(pv.boardId);
  const current = form ?? initialForm(remembered);

  const run = (command: MotionCommand): void => {
    if (command.op === 'probeTouch' || command.op === 'probeStart' || command.op === 'jog') {
      const reason = positionReason(model?.live.peek() ?? null);
      if (reason) return setNote(reason);
    }
    setNote(null);
    if (send === undefined) setNote('Connect a machine to use these controls.');
    else void send(command).then(setNote);
  };
  const begin = (): void => {
    setDone(null);
    setNote(null);
    setForm(initialForm(remembered));
    setOpen(true);
  };
  const touch = (plan: ProbeSetupPlan): void => {
    rememberThickness(pv.boardId, plan.thicknessMm);
    setContinued(false);
    run({ op: 'probeTouch', ...plan });
  };
  const plateOff = (): void => {
    setDone(probe?.outcome?.kind === 'contactZeroSet' ? `${system} Z zero set from the touch plate.` : null);
    setOpen(false);
    setForm(null);
    run({ op: 'probePlateOff' });
  };

  const setup = (): ComponentChild => {
    if (!open) return null;
    const close = (): void => setOpen(false);
    if (pv.block !== null) return h(ProbeBlocked, { block: pv.block, cutJob: pv.cutJob, label: 'Close', onClose: close });
    return h(ProbeSetup, {
      form: current, zjh: pv.probe.zjh, system, advanced,
      remembered: remembered !== null && current.thickness === String(remembered),
      onChange: setForm, onNext: touch, onCancel: close,
    });
  };
  const card = sessionCard(pv, {
    setup, ui, advanced, system, continued, run, plateOff, wait: viewWait(view),
    onContinue: () => setContinued(true),
    onClear: () => run({ op: 'clearAlarm' }),
  });

  // A board without Z has nothing to probe. What is still open, or a plate still out, stays.
  if (card === null && nothingToProbe(view, pv)) return null;
  return h(
    'div',
    { class: 'probe-z', 'data-region': 'probe-z' },
    card !== null ? card : probeRow(pv, done, begin, plateOff),
    note === null ? null : h('p', { class: 'motion-note', role: 'status', 'data-probe': 'note' }, note),
  );
}

function nothingToProbe(view: LiveView | null, pv: ProbeView): boolean {
  return noZ(view) && pv.probe?.plateOut !== true;
}

function probeRow(pv: ProbeView, done: string | null, begin: () => void, plateOff: () => void): ComponentChild {
  const reason = pv.block === null ? null : blockCopy(pv.block, pv.cutJob).reason;
  const probe = pv.probe;
  return h(
    'div',
    { class: 'probe-row' },
    h('button', { type: 'button', class: `small probe-open${reason === null ? '' : ' muted'}`, 'data-action': 'probe-open', title: reason ?? 'Set Z zero from a touch plate', disabled: pv.block === 'stale' || pv.block === 'toolChange', onClick: begin }, Icon('probe', 16), h('span', null, 'Probe Z')),
    probe?.plateOut === true
      ? h('span', { class: 'probe-plate-out', role: 'status' }, h('span', null, 'Touch plate still out'), h('button', { type: 'button', class: 'small', 'data-action': 'probe-plate-off', onClick: plateOff }, 'The plate is off'))
      : done === null
        ? null
        : h('span', { class: 'fine', 'data-probe': 'done' }, done),
  );
}

function ProbeZLive(props: ProbeZProps): ComponentChild {
  return probeZBody(props, LIVE);
}

export function ProbeZ(props: ProbeZProps = {}): ComponentChild {
  return props.model?.actions.value?.motion !== undefined ? h(ProbeZLive, props) : probeZBody(props, STATIC);
}
