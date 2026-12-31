/** What can cure a move past the travel of an axis: homing it, or another work zero. */
import type { MotionAxis } from '../../machine-worker/rpc.ts';
import type { JobUi } from '../jobUi.ts';
import type { HomingView } from '../motion.ts';
import { homedHere } from '../switchEvidence.ts';

interface Machine {
  readonly hv: Pick<HomingView, 'configured' | 'read'>;
  readonly canHome: boolean;
  readonly s: JobUi['snapshot'];
}

export interface TravelHelp {
  readonly homeable: boolean;
  /** Homing cannot change the result: the axis is homed, or has no switch. */
  readonly toZero: boolean;
}

export function travelHelp(axis: string, { hv, canHome, s }: Machine): TravelHelp {
  const a = axis.toLowerCase() as MotionAxis;
  const homing = hv.configured.includes(a) && !homedHere(s, a);
  return { homeable: homing && canHome, toZero: !homing && hv.read && 'xyz'.includes(a) };
}
