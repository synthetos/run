import { expect, it, vi } from 'vitest';
import { createWorkspaceModel, type LiveActions } from '../src/workspace/model.ts';
import { resumeAction } from '../src/workspace/resumeAction.ts';
import { snap, view } from './runMotionHarness.ts';

it('offers no resume without a snapshot and its controls', () => {
  expect(resumeAction(null)).toBeNull();
  expect(resumeAction(undefined)).toBeNull();
  expect(resumeAction(createWorkspaceModel())).toBeNull();
});

for (const held of [false, true]) {
  for (const paused of [false, true]) {
    for (const controls of ['none', 'motion', 'job', 'both']) {
      it(`routes resume for held=${held}, paused=${paused}, controls=${controls}`, () => {
        const model = createWorkspaceModel();
        model.live.value = view(snap({ motion: { held }, job: { phase: paused ? 'paused' : 'running' } }));
        const motion = vi.fn();
        const job = vi.fn();
        model.actions.value = {
          ...(controls === 'both' || controls === 'motion' ? { motion } : {}),
          ...(controls === 'both' || controls === 'job' ? { job } : {}),
        } as unknown as LiveActions;
        const action = resumeAction(model);
        const useMotion = held && ['motion', 'both'].includes(controls);
        const useJob = !useMotion && paused && ['job', 'both'].includes(controls);
        expect(action !== null).toBe(useMotion || useJob);
        action?.();
        expect(motion.mock.calls).toEqual(useMotion ? [[{ op: 'resume' }]] : []);
        expect(job.mock.calls).toEqual(useJob ? [[{ op: 'resume', skip: false, spindleRestart: false }]] : []);
      });
    }
  }
}
