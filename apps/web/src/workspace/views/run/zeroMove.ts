import { zReference } from '../../switchEvidence.ts';
import { positionReason } from '../../manualPosition.ts';
import { goWait } from '../../pressWait.ts';
import { h } from 'preact';
import { c25, c25HandSet } from '@synthetos/safety';
import type { MotionAxis, MotionCommand } from '../../../machine-worker/rpc.ts';
import { settingsOf } from '../../boardFacts.ts';
import type { WorkspaceModel } from '../../model.ts';
import { axesText, goToZeroPath, machineZ, offsetsView } from '../../motion.ts';
import { goToZeroSafeZ } from '../../safeZ.ts';
import { ConfirmCard } from '../../ui.ts';
import type { Hooks } from './motionHooks.tsx';

type Axes = readonly MotionAxis[];

function clearance(model: WorkspaceModel | null | undefined, homed: boolean | null) {
  const view = model?.live.value ?? null;
  const snapshot = view?.message?.snapshot;
  const epoch = snapshot?.epoch ?? 0;
  const stored = model?.zeroMove.value;
  const state = stored?.epoch === epoch ? stored : { epoch, height: null, accepted: null };
  const zNow = machineZ(view);
  const travel = settingsOf(view)['ztm'];
  const planned = goToZeroSafeZ({ ...zReference(snapshot, homed), ztm: typeof travel === 'number' ? travel : null, zNow });
  const safe = state.height ?? planned.safe;
  const setSafeZ = (height: number | null): void => {
    if (model && height !== state.height) model.zeroMove.value = { epoch, height, accepted: null };
  };
  return { view, snapshot, epoch, state, zNow, planned, safe, setSafeZ };
}

/** Position, Offsets and the jog shortcut use the same connection-local clearance and C25. */
export function zeroMove(model: WorkspaceModel | null | undefined, hk: Hooks, homed: boolean | null, run: (command: MotionCommand) => void) {
  const { view, snapshot, epoch, state, zNow, planned, safe, setSafeZ } = clearance(model, homed);
  const [pending, setPending] = hk.state<{ axes: Axes; epoch: number } | null>(null);
  const stale = goWait(view) ?? positionReason(view);
  hk.effect(() => {
    if (pending && (stale || pending.epoch !== epoch)) setPending(null);
  }, [stale, pending, epoch]);
  const canPlan = () => {
    const latest = model?.live.peek() ?? null;
    return latest?.message?.snapshot.epoch === epoch && !goWait(latest) && !positionReason(latest)
      && machineZ(latest) === zNow && JSON.stringify(offsetsView(latest)) === JSON.stringify(offsetsView(view));
  };
  const plan = (axes: Axes) => {
    const path = goToZeroPath(axes, safe, zNow);
    const key = JSON.stringify([epoch, axes, safe, path, offsetsView(view), snapshot?.live.tool, planned.handSet]);
    const command = { op: 'goToZero', axes, safeZ: safe } as const;
    return { key, command, path };
  };
  const go = (axes: Axes): void => {
    if (!canPlan()) return;
    const { key, command } = plan(axes);
    if (planned.handSet || state.accepted !== key) setPending({ axes, epoch });
    else run(command);
  };
  const current = !stale && pending && plan(pending.axes);
  const card = pending && current && pending.epoch === epoch ? h(ConfirmCard, {
    key: current.key,
    text: `${c25({ axes: axesText(pending.axes), path: current.path })}${planned.handSet ? ' ' + c25HandSet() : ''}`,
    confirm: 'Go to zero', safety: 'C25', onCancel: () => setPending(null),
    onConfirm: () => {
      setPending(null);
      if (!canPlan()) return;
      if (model) model.zeroMove.value = { ...state, accepted: current.key };
      run(current.command);
    },
  }) : null;
  return { safe, setSafeZ, go, card };
}
