import { SystemPicker } from './SystemPicker.tsx';
import { sendWithPlan } from '../../zeroAdoption.ts';
import { probeSnapshotOf } from '../../operationState.ts';
import { positionReason } from '../../manualPosition.ts';
import { pressWait, viewWait } from '../../pressWait.ts';
import { zeroMove } from './zeroMove.ts';
import { h, type ComponentChild } from 'preact';
import type { MotionAxis, MotionCommand, SnapshotMessage } from '../../../machine-worker/rpc.ts';
import type { ControlBlock } from '../../controlBlock.ts';
import { ControlBlockCard, currentBlock } from '../../ControlBlockCard.tsx';
import { type IconName } from '../../icons.ts';
import { uiLevel } from '../../jobWorkflow.ts';
import { connected, type LiveView, type WorkspaceModel } from '../../model.ts';
import { axesText, liveAxes, motionUi, offsetsView, type MotionUi } from '../../motion.ts';
import { PositionStatus } from '../../positionStatus.tsx';
import { ProbeZ } from '../../probe/ProbeZ.ts';
import { ageText } from '../../reportAge.ts';
import { coord } from '../../status.ts';
import { selectSystemFirst } from '../../run/zeroFirst.ts';
import { atToolChange, TC_GO_REASON, TC_OFFSET_REASON } from '../../toolChangeControls.ts';
import { selectFirstLabel, systemBeforeZero, zeroWaits } from '../../zeroSystem.ts';
import { IconButton } from '../../ui.ts';
import { UnknownChip } from '../../unknownModal.ts';
import { isLive, LIVE_HOOKS, STATIC_HOOKS, type Hooks } from './motionHooks.tsx';

/**
 * The Position readout with the hobbyist's two actions on each axis row (OD-13): Zero here (G10 L20 in the active
 * system) and Go to zero (Z rises first, C25), plus Zero all and Go to zero for X, Y and Z in the same column,
 * on the status line's row. Only the machine's axes are shown. While a block holds (controlBlock.ts: read only,
 * UNKNOWN, alarm, another tab, ...) one card at the top says why and offers the way out, and the actions are not
 * drawn at all (owner, 2026-11-09); a passing gate (a move or a job running) leaves them in place, disabled.
 */
function positionBody({ model }: PositionProps, hk: Hooks): ComponentChild {
  const { m, view, axes, ui, send, enabled } = positionMachine({ model });
  const { row, age, units, wcs, homed, tool }: { row: (a: MotionAxis) => { readonly work: number | null; readonly machine: number | null; readonly homed: boolean | null; }; age: { readonly text: string; readonly lag: string; }; units: string | null; wcs: DroWcs | null; homed: boolean | null; tool: number | undefined; } = positionReadouts({ m, view, axes, ui });
  const [note, setNote] = hk.state<string | null>(null);
  const run = async (command: MotionCommand): Promise<void> => {
    setNote(null);
    if (send) setNote(await sendWithPlan(model, send, command));
  };
  // H74 (2026-11-08): at a tool change only the Z re-zero (toolChangeControls.ts).
  const snap = m?.snapshot ?? null;
  const stale = positionReason(view);
  const phase = probeSnapshotOf(snap)?.step;
  const idle = enabled || phase === 'touch' || phase === 'ready';
  hk.effect(() => {
    if (!model || !snap || !idle || snap.overlays.length || !(snap.base.startsWith('IDLE_') || atToolChange(snap))) return;
    return manualReads(model, snap.epoch);
  }, [model, idle, snap?.epoch, snap?.base, snap?.overlays.length, snap?.live.xyzAt === undefined]);
  const act = (icon: IconName, label: string, onClick: () => void, restriction: string | null = null): ComponentChild => {
    const blocked = restriction ?? viewWait(view) ?? (icon === 'goZero' ? stale : null);
    const on = enabled && blocked === null;
    // At a tool change the one Zero left to press (Z) is the step's action, so it is blue.
    const primary = on && icon === 'zeroHere' && atToolChange(snap);
    return h(IconButton, { icon, label, primary, why: blocked ?? ui.reason ?? null, attrs: { 'data-machine-control': 'zero' }, ...(on ? { onClick } : { disabled: true }) });
  };
  const move = zeroMove(model, hk, ui.homed, run);
  const choose = (v: PositionAction): void => {
    if (v.kind === 'set') run({ op: 'setZero', axes: v.axes });
    else move.go(v.axes);
  };
  const card = enabled ? move.card : null;
  const xyz: readonly MotionAxis[] = ['x', 'y', 'z'];
  const block = currentBlock(model);
  const actions = block === null;
  const advanced = uiLevel.value.value === 'advanced';
  return positionSection({ m, age, block, model, actions, advanced, units, axes, row, act, choose, snap, wcs: systemPicker(wcs, { advanced, enabled, actions, snap }, run, ui.reason), homed, tool, view, xyz, card, note: positionNote(snap, note) });
}

type PositionProps = { readonly model?: WorkspaceModel | null };

function positionSection({ m, age, block, model, actions, advanced, units, axes, row, act, choose, snap, wcs, homed, tool, view, xyz, card, note }: { readonly m: SnapshotMessage | null; readonly age: { readonly text: string; readonly lag: string; }; readonly block: ControlBlock | null; readonly model: WorkspaceModel | null | undefined; readonly actions: boolean; readonly advanced: boolean; readonly units: string | null; readonly axes: readonly ("a" | "x" | "y" | "z")[]; readonly row: (a: MotionAxis) => { readonly work: number | null; readonly machine: number | null; readonly homed: boolean | null; }; readonly act: (icon: IconName, label: string, onClick: () => void, blocked?: string | null) => ComponentChild; readonly choose: (v: PositionAction) => void; readonly snap: SessionSnapshot | null; readonly wcs: ComponentChild; readonly homed: boolean | null; readonly tool: number | undefined; readonly view: LiveView | null; readonly xyz: readonly ("a" | "x" | "y" | "z")[]; readonly card: ComponentChild | ComponentChild | null; readonly note: string | null }): ComponentChild {
  return h(
    'section',
    { class: 'insp sec-position', 'data-region': 'position', 'aria-labelledby': 'position-title' },
    h(
      'header',
      null,
      h('h2', { id: 'position-title' }, 'Position'),
      h(
        'span',
        { class: 'pos-head-right' },
        m === null ? null : h('span', { class: `source lag-${age.lag}`, 'data-position': 'freshness', title: age.text }, age.lag === 'none' ? age.text : age.text.slice(age.text.indexOf('·') + 2))
      )
    ),
    // UNKNOWN's exits also under another card: "I've checked the machine" clears it without motion (T-S105).
    block === null || block.kind === 'unknown' ? null : h(ControlBlockCard, { block, model: model ?? null }),
    // UNKNOWN is one question on connect (unknownModal.ts); the panel keeps a small way back to it.
    block === null ? null : h(UnknownChip, { model: model ?? null }),
    snap?.overlays.includes('LOST') ? h('span', { class: 'muted' }, 'Last reported') : null,
    positionGrid({ actions, advanced, units, axes, row, act, choose, snap, m, wcs, homed, tool, view, xyz }),
    actions ? belowGrid(snap, model ?? null) : null,
    card,
    note === null ? null : h('p', { class: 'motion-note', role: 'status', 'data-position': 'note' }, note)
  );
}

/** Probe Z sets a zero too: while the file's system is to be selected first, that button has its place. */
function belowGrid(snap: SessionSnapshot | null, model: WorkspaceModel | null): ComponentChild {
  const probe = probeSnapshotOf(snap);
  const system = probe === null || (probe.step === 'closed' && !probe.plateOut) ? systemBeforeZero(snap) : null;
  if (system === null) return h(ProbeZ, { model });
  return h('button', { type: 'button', class: 'primary', 'data-action': 'zero-select', onClick: () => selectSystemFirst(system) }, selectFirstLabel(system));
}

function positionReadouts({ m, view, axes, ui }: { readonly m: SnapshotMessage | null; readonly view: LiveView | null; readonly axes: readonly ("x" | "y" | "z" | "a")[]; readonly ui: MotionUi }) {
  const dro = m?.dro.axes ?? [];
  const row = (a: MotionAxis): { readonly work: number | null; readonly machine: number | null; readonly homed: boolean | null; } => dro.find((d) => d.axis === a) ?? { work: null, machine: null, homed: null };
  const age = view === null ? { text: 'Not connected', lag: 'none' } : ageText(view);
  const wcs = m?.dro.wcs ?? null;
  // `home` as read at connect (the jog gate's view of it), else what the per-axis reports say.
  const homedRows = axes.map(row).filter((d) => d.homed !== null);
  const homed: boolean | null = ui.homed ?? (homedRows.length === 0 ? null : homedRows.every((d) => d.homed === true));
  const tool = m?.snapshot.live.tool;
  const units = m?.dro.units ?? null;
  return { row, age, units, wcs, homed, tool };
}

function positionMachine({ model }: { readonly model: WorkspaceModel | null | undefined }) {
  const view = model?.live.value ?? null;
  const m = view !== null && connected(view) ? view.message : null;
  const ui = motionUi(view);
  const send = model?.actions.value?.motion;
  const enabled = ui.enabled && send !== undefined;
  const axes = liveAxes(view);
  return { m, view, axes, ui, send, enabled };
}

type PositionAction = { readonly kind: 'set' | 'go'; readonly axes: readonly MotionAxis[] };

function positionGrid({ actions, advanced, units, axes, row, act, choose, snap, m, wcs, homed, tool, view, xyz }: { readonly actions: boolean; readonly advanced: boolean; readonly units: string | null; readonly axes: readonly ("a" | "x" | "y" | "z")[]; readonly row: (a: MotionAxis) => { readonly work: number | null; readonly machine: number | null; readonly homed: boolean | null; }; readonly act: (icon: IconName, label: string, onClick: () => void, blocked?: string | null) => ComponentChild; readonly choose: (v: PositionAction) => void; readonly snap: SessionSnapshot | null; readonly m: SnapshotMessage | null; readonly wcs: ComponentChild; readonly homed: boolean | null; readonly tool: number | undefined; readonly view: LiveView | null; readonly xyz: readonly ("a" | "x" | "y" | "z")[] }): ComponentChild {
  return h(
    'div',
    { class: `dro-grid${advanced ? ' dual' : ' single'}${actions ? '' : ' no-actions'}${snap?.overlays.includes('LOST') ? ' muted' : ''}`, role: 'table', 'aria-label': 'Position' },
    // The actions' column heads name the icons (Zero, Go) at both levels; Simple hides the other heads.
    positionColumnHeads({ advanced, actions, units }),
    axes.map((a) => {
      const d = row(a);
      return positionAxisRow({ a, d, advanced, actions, act, choose, snap });
    }),
    // The status line on the grid's last row, with the X, Y and Z actions in the per-axis actions' column.
    m === null && !actions
      ? null
      : positionStatusRow({ m, wcs, homed, tool, advanced, units, view, actions, act, xyz, choose, snap })
  );
}

function positionAxisRow({ a, d, advanced, actions, act, choose, snap }: { readonly a: MotionAxis; readonly advanced: boolean; readonly d: { readonly work: number | null; readonly machine: number | null; readonly homed: boolean | null; }; readonly actions: boolean; readonly act: (icon: IconName, label: string, onClick: () => void, blocked?: string | null) => ComponentChild; readonly choose: (v: PositionAction) => void; readonly snap: SessionSnapshot | null }): ComponentChild {
  return h(
    'div',
    { class: 'dro-row', role: 'row', key: a, 'data-position-axis': a },
    h('span', { class: 'axis', role: 'rowheader' }, a.toUpperCase()),
    h('strong', { role: 'cell', 'data-position': 'work' }, coord(d.work)),
    advanced ? h('span', { role: 'cell', 'data-position': 'machine' }, coord(d.machine)) : null,
    actions ? h('span', { class: 'dro-actions', role: 'cell' }, act('zeroHere', `Set ${a.toUpperCase()} work zero here`, () => choose({ kind: 'set', axes: [a] }), zeroWaits(snap, [a])), act('goZero', `Go to ${a.toUpperCase()} zero`, () => choose({ kind: 'go', axes: [a] }), atToolChange(snap) ? TC_GO_REASON : null)) : null
  );
}

function positionColumnHeads({ advanced, actions, units }: { readonly advanced: boolean; readonly actions: boolean; readonly units: string | null }): ComponentChild {
  return h(
    'div',
    { class: `dro-head${advanced || actions ? '' : ' sr-only'}`, role: 'row' },
    h('span', { role: 'columnheader' }, h('span', { class: 'sr-only' }, 'Axis')),
    h('span', { role: 'columnheader' }, h('span', { class: advanced ? undefined : 'sr-only' }, units === null ? 'Work' : `Work, ${units}`)),
    advanced ? h('span', { role: 'columnheader' }, 'Machine, mm') : null,
    actions ? h('span', { role: 'columnheader', class: 'dro-act-heads' }, h('span', { 'aria-hidden': 'true' }, 'Zero'), h('span', { 'aria-hidden': 'true' }, 'Go'), h('span', { class: 'sr-only' }, 'Actions')) : null
  );
}

function positionStatusRow({ m, wcs, homed, tool, advanced, units, view, actions, act, xyz, choose, snap }: { readonly m: SnapshotMessage | null; readonly wcs: ComponentChild; readonly homed: boolean | null; readonly tool: number | undefined; readonly advanced: boolean; readonly units: string | null; readonly view: LiveView | null; readonly actions: boolean; readonly act: (icon: IconName, label: string, onClick: () => void, blocked?: string | null) => ComponentChild; readonly xyz: readonly ("a" | "x" | "y" | "z")[]; readonly choose: (v: PositionAction) => void; readonly snap: SessionSnapshot | null }): ComponentChild {
  return h(
    'div',
    { class: 'dro-row pos-status-row', role: 'row' },
    h('span', { class: 'pos-status-cell', role: 'cell' }, m === null ? null : h(PositionStatus, { wcs, homed, missing: axesText(m.snapshot.missingSwitchAxes ?? []), by: homed ? 'homing' : m.snapshot.notices.position?.by, tool: typeof tool === 'number' ? tool : null, units: advanced || units === null ? null : `Work in ${units}`, temporary: m.dro.marker?.g92 === true || offsetsView(view).temporaryInForce })),
    actions ? h('span', { class: 'dro-actions pos-all', role: 'cell' }, h('span', { class: 'all-axis-label' }, 'XYZ'), act('zeroHere', `Set ${axesText(xyz)} work zero here`, () => choose({ kind: 'set', axes: xyz }), zeroWaits(snap, xyz)), act('goZero', `Go to ${axesText(xyz)} zero`, () => choose({ kind: 'go', axes: xyz }), atToolChange(snap) ? TC_GO_REASON : null)) : null
  );
}

function PositionLive(props: PositionProps): ComponentChild {
  return positionBody(props, LIVE_HOOKS);
}

export function PositionPanel(props: PositionProps = {}): ComponentChild {
  return isLive(props.model) ? h(PositionLive, props) : positionBody(props, STATIC_HOOKS);
}

type SessionSnapshot = SnapshotMessage['snapshot'];
type DroWcs = SnapshotMessage['dro']['wcs'];

function positionNote(s: SnapshotMessage['snapshot'] | null, note: string | null): string | null {
  if (!s?.motion && s?.live.positionWarning) return s.live.positionWarning;
  if (note !== null) return note;
  const change = s?.notices.change;
  return change?.unverified ? change.text : null;
}

// The worker requests omitted endpoints at idle. The panel reads once at
// a manual tool stop and can retry an unanswered request on interaction.
// Age alone never sends a GET. Approaching a manual control can refresh the sample,
// but a refused gesture is never replayed and cannot turn into delayed motion.
function manualReads(model: WorkspaceModel, epoch: number): () => void {
  let lastRead = -Infinity;
  const read = (event?: Event) => {
    const latest = model.live.peek();
    const s = latest.message?.snapshot;
    const now = performance.now();
    if (!canReadPosition(s, epoch, document.visibilityState === 'visible')) return;
    if (event && !manualTarget(event.target)) return;
    if (now - lastRead < 500 || !positionReason(latest)) return;
    lastRead = now;
    model.actions.peek()?.position?.refresh();
  };
  const s = model.live.peek().message?.snapshot;
  if (s && atToolChange(s)) read();
  const abort = new AbortController();
  for (const type of ['pointerover', 'pointerdown', 'focusin', 'keydown']) {
    document.addEventListener(type, read, { capture: true, signal: abort.signal });
  }
  return () => abort.abort();
}

function manualTarget(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('.sec-position, .sec-jog, .sec-zero, [data-tab=jog], [data-tab=zero]');
}

export function canReadPosition(s: SnapshotMessage['snapshot'] | undefined, epoch: number, visible: boolean): boolean {
  if (!s || s.epoch !== epoch || s.overlays.length || !visible || s.motion !== null) return false;
  if (s.base.startsWith('IDLE_') && s.live.awaitingAxes !== undefined && s.live.awaitingAxes !== 'retry') return false;
  const phase = s.job?.phase;
  return phase !== 'loading' && phase !== 'checking' && (s.base.startsWith('IDLE_') || atToolChange(s));
}

function systemPicker(wcs: DroWcs | null, state: { advanced: boolean; enabled: boolean; actions: boolean; snap: SessionSnapshot | null }, run: (command: MotionCommand) => Promise<void>, reason: string | null): ComponentChild {
  if (!state.advanced) return wcs?.code;
  const reported = wcs?.code ?? '';
  const blocked = atToolChange(state.snap) ? TC_OFFSET_REASON : pressWait(state.snap);
  const disabled = !state.enabled || !state.actions || blocked !== null || !reported;
  return h(SystemPicker, {
    reported, disabled, reason: blocked ?? reason,
    choose: (system: number) => run({ op: 'selectCoord', system }),
  });
}
