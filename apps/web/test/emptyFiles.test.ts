import { expect, it } from 'vitest';
import { sha256Hex } from '../src/projects/image.ts';
import { openJob } from '../src/workspace/fileBridge.ts';
import { activeJobStore } from '../src/workspace/jobModel.ts';
import { clock } from './jobModelFixtures.ts';
import { projectContext } from './syncFixtures.ts';

it('keeps a good file alongside empty image and program refusals', async () => {
  const { local: store } = projectContext();
  const p = await store.create('Parts');
  const r = await store.add(p.id, [new File(['G21'], 'part.nc'), new File([], 'zero.nc'), new File([], 'zero.png')]);
  expect(r.added).toEqual(['part.nc']);
  expect(r.refused).toEqual(['zero.nc is empty. Choose a file with content.', 'zero.png is empty. Choose a file with content.']);
  expect(store.find(p.id)?.files.map(f => f.name)).toEqual(['part.nc']);
});

it('keeps the current job when the picker returns an empty program', async () => {
  const { local } = projectContext();
  const d = { projects: () => Promise.resolve(local), hash: sha256Hex, machine: () => null, clock: clock() };
  await openJob(new File(['G21'], 'part.nc'), { kind: 'picker' }, d);
  const previous = activeJobStore.value.value;
  expect(previous).not.toBeNull();
  expect(await openJob(new File([], 'zero.nc'), { kind: 'picker' }, d)).toEqual({
    ok: false, reason: 'zero.nc is empty. Choose a file with G-code.',
  });
  expect(activeJobStore.value.value).toBe(previous);
});
