import { type JobClock } from '../src/workspace/jobModel.ts';
import { type MachineProfile } from '../src/workspace/library.ts';

export const clock = (): JobClock => {
  let t = Date.parse('2026-11-03T09:00:00Z');
  let n = 0;
  return { now: () => new Date((t += 1000)), newId: () => `j${++n}` };
};

/** Reads a signal without TypeScript's control-flow narrowing after an assignment to it. */
export const peek = <T,>(sig: { readonly value: T }): T => sig.value;

export function machine(id = 'm1', travel = { x: 750, y: 750, z: 65 }): MachineProfile {
  return { id, name: 'Shop X-Carve', templateId: 'xcarve', drive: 'belt', travel, spindle: 'Trim router', createdAt: '2026-11-01T00:00:00Z', revision: 1 };
}
