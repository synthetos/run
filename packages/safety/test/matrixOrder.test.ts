import { expect, it } from 'vitest';
import { allowed, CURRENT_RELEASE, PHASE_2_RELEASE, type MatrixSnapshot, type Intent } from '../src/index.ts';

const idle: MatrixSnapshot = { base: 'IDLE_HOMED', overlays: [], classified: true, enqCapable: true };
const checks: [Intent, Partial<MatrixSnapshot>][] = [
  ['jog', { overlays: ['LOST', 'FAULT'] }],
  ['jog', { overlays: ['READ_ONLY'], classified: false }],
  ['feedhold', { overlays: ['ORPHANED_MOTION', 'FAULT'], classified: false }],
  ['feedhold', { overlays: ['LOST'] }],
  ['read', { overlays: ['ORPHANED_MOTION'], classified: false }],
  ['disconnect', { overlays: ['ORPHANED_MOTION'], classified: false }],
  ['ackFault', {}],
  ['ackFault', { overlays: ['FAULT'] }],
  ['enq', { enqCapable: false }],
  ['start', { base: 'ARMED', overlays: ['STALE'] }],
];

it.each(checks)('pins the decision and citation for %s with %j', (intent, patch) => {
  const snapshot = { ...idle, ...patch };
  expect([allowed(snapshot, intent, CURRENT_RELEASE), allowed(snapshot, intent, PHASE_2_RELEASE)]).toMatchSnapshot();
});
