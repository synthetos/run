import { answered } from '../live/motionAnswers.ts';
import { h, type ComponentChild } from 'preact';
import type { MotionAxis } from '../machine-worker/rpc.ts';
import type { LiveView } from './model.ts';
import { axesText, HOME_AXES, type HomingView } from './motion.ts';
import { IconButton } from './ui.ts';
import type { IconName } from './icons.ts';
import type { Asking } from './homing.ts';
import { viewWait } from './pressWait.ts';

export const POSITION_AXES: readonly MotionAxis[] = ['x', 'y', 'z'];

export function positionLabel(before: string, axes = POSITION_AXES): string {
  return answered('C26') ? 'Set ' + axesText(axes) + ' to zero here' : before;
}

interface Controls {
  readonly view: LiveView | null;
  readonly hv: HomingView;
  readonly enabled: boolean;
  readonly setAsking: (asking: Asking) => void;
}

interface HomeAction {
  readonly aria: string;
  readonly onClick: () => void;
  readonly ok: boolean;
  readonly why: string | null;
}

/** Home waits for the connection's reads and the file check; nothing is said about switches that were not read yet. */
function homeWait({ hv, view }: Controls): string | null {
  return viewWait(view) ?? (hv.read ? null : 'Settings not read yet');
}

function homeAll(controls: Controls): HomeAction {
  const { hv, setAsking } = controls;
  const wait = homeWait(controls);
  return {
    aria: `Home all configured axes${hv.configured.length > 0 ? ` (${axesText(hv.configured)})` : ''}`,
    onClick: () => setAsking({ kind: 'home', axes: hv.configured }),
    ok: wait === null && hv.configured.length > 0,
    why: wait ?? 'No axis has a homing switch and search speed set.',
  };
}

function machineZero({ setAsking, view }: Controls): HomeAction {
  const wait = viewWait(view);
  return {
    aria: positionLabel('Set machine zero here, without homing'),
    onClick: () => setAsking({ kind: 'position', axes: POSITION_AXES }),
    ok: wait === null,
    why: wait,
  };
}

// Disabled controls carry the reason as their title; a block is said once, in the Position panel's card (controlBlock.ts).
function button({ enabled, hv }: Controls, label: string, { aria, onClick, ok, why }: HomeAction, cls = 'small'): ComponentChild {
  return h('button', { type: 'button', class: cls, 'aria-label': aria, 'data-machine-control': 'home', ...(enabled && ok ? { onClick } : { disabled: true, title: (enabled ? why : hv.reason) ?? undefined }) }, label);
}

export function homeTable(controls: Controls, view: LiveView | null): ComponentChild {
  const { hv, setAsking } = controls;
  const wait = homeWait(controls);
  const homed = view?.message?.dro.axes ?? [];
  const homedText = (a: MotionAxis): string => {
    const v = homed.find((d) => d.axis === a)?.homed ?? null;
    return v === null ? '—' : v ? 'yes' : 'no';
  };
  return h(
    'table',
    { class: 'zero-table' },
    h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Axis'), h('th', { scope: 'col' }, 'Switch'), h('th', { scope: 'col' }, 'Homed'), h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'Actions')))),
    h(
      'tbody',
      null,
      HOME_AXES.filter((a) => a !== 'a' || hv.configured.includes(a)).map((a) =>
        h(
          'tr',
          { key: a, 'data-home-axis': a },
          h('th', { scope: 'row' }, a.toUpperCase()),
          h('td', { 'data-home-config': a, title: hv.axes[a].configured ? undefined : (hv.axes[a].reason ?? undefined) }, hv.axes[a].configured ? (hv.axes[a].end === 'min' ? 'min' : 'max') : 'none'),
          h('td', { 'data-home-state': a }, homedText(a)),
          h('td', { class: 'zero-actions' }, button(controls, 'Home', { aria: `Home ${a.toUpperCase()}`, onClick: () => setAsking({ kind: 'home', axes: [a] }), ok: wait === null && hv.axes[a].configured, why: wait ?? hv.axes[a].reason })),
        ),
      ),
    ),
  );
}

/** Home is blue only while it can be pressed and the machine is not homed: otherwise it is not the next thing to do. */
function homeIsNext(controls: Controls): boolean {
  return controls.enabled && homeAll(controls).ok && !controls.hv.homed;
}

export function homeButtons(controls: Controls): ComponentChild {
  return h(
    'div',
    { class: 'motion-recovery' },
    button(controls, 'Home all', homeAll(controls), homeIsNext(controls) ? 'small primary' : 'small'),
    // Also offered at rest before settings are read or without switches (OD-13 §4).
    button(controls, positionLabel('Set machine zero here…'), machineZero(controls)),
  );
}

export function quickButtons(controls: Controls, zeroOnly = false): ComponentChild {
  const { enabled, hv } = controls;
  const quick = (icon: IconName, text: string, { aria: label, onClick, ok, why }: HomeAction, primary: boolean): ComponentChild =>
    h(IconButton, { icon, label, text, primary, why: (enabled ? why : hv.reason) ?? null, attrs: { 'data-machine-control': 'home' }, ...(enabled && ok ? { onClick } : { disabled: true }) });
  return h(
    'div',
    { class: 'motion-recovery' },
    zeroOnly ? null : quick('home', 'Home', homeAll(controls), homeIsNext(controls)),
    quick('machineZero', positionLabel('Set machine zero'), machineZero(controls), false),
  );
}
