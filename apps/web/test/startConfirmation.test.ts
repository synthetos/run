import { expect, it } from 'vitest';
import { SEED_JOB, type Job } from '../src/workspace/jobModel.ts';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';
import { startFingerprint } from '../src/workspace/run/startConfirmation.ts';
import { machine } from './syncFixtures.ts';
import { job } from './jobFixtures.ts';

const { setup, placement } = SEED_JOB;
const original = { file: 'plate.nc', job: SEED_JOB, board: { x: 0, y: 0, z: 0 }, tools: SEED_TOOLS, report: job().report };
const edit = (patch: Partial<Job>) => ({ ...original, job: { ...SEED_JOB, ...patch } });

it.each([
  ['file', { ...original, file: 'other.nc' }],
  ['board zero', { ...original, board: { x: 1, y: 0, z: 0 } }],
  ['zero source', edit({ placement: { ...placement, zeroFrom: 'machine' } })],
  ['corner', edit({ placement: { ...placement, datum: { corner: 'back-right', height: 'top' } } })],
  ['offset', edit({ placement: { ...placement, offset: { x: 1, y: 2, z: 3 } } })],
  ['stock', edit({ setup: { ...setup, stock: { ...setup.stock, width: 3 } } })],
  ['fixture', edit({ setup: { ...setup, fixture: null } })],
  ['clamps', edit({ setup: { ...setup, clamps: [{ kind: 'bar', x: 1, y: 2, w: 3, d: 4, h: 5 }] } })],
  ['tool mapping', edit({ setup: { ...setup, tools: [{ id: 'mill', number: 19, name: 'Mill', version: 2 }] } })],
  ['tool table', { ...original, tools: [] }],
  ['check', { ...original, report: { ...job().report!, blocked: true } }],
] as const)('invalidates the start confirmation on a change of %s', (_, changed) => {
  expect(startFingerprint(changed)).not.toBe(startFingerprint(original));
});

it('preserves confirmation across identical reads and a job rename', () => {
  expect(startFingerprint(edit({ name: 'New label' }))).toBe(startFingerprint(structuredClone(original)));
});

it('retires the review on a remote profile revision or removal, without rewriting the job', () => {
  const before = startFingerprint({ ...original, profile: machine });
  expect(startFingerprint({ ...original, profile: { ...machine, revision: 5 } })).not.toBe(before);
  expect(startFingerprint({ ...original, profile: null })).not.toBe(before);
});
