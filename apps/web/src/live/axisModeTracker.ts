/**
 * Row 35 / BENCH-P100-5: the axis-mode facts of the connected board. Which axes were inhibited since their position was
 * last established is the session's own memory, the one it refuses motion by (packages/machine inhibitedAxes.ts), so
 * the Board page says "blocked" exactly as long as it is.
 */
import type { Axis, AxisModeSession } from '@synthetos/safety';
import { axisModeView } from '../machine-ui/AxisModes.ts';
import type { SnapshotMessage } from '../machine-worker/rpc.ts';

/** What the facts need from the settings readout. */
export interface AxisReadout {
  readonly reading: boolean;
  readonly settings: Parameters<typeof axisModeView>[0]['settings'];
}

export function axisModesOf({ snapshot, dro }: SnapshotMessage, { reading, settings }: AxisReadout): ReturnType<typeof axisModeView> {
  const session: AxisModeSession = { everInhibited: new Set((snapshot.positionCount.inhibited ?? []).map((axis) => axis.toUpperCase() as Axis)) };
  return axisModeView({ dialectId: snapshot.classification?.dialectId ?? null, reading, settings, machine: dro.axes, session });
}
