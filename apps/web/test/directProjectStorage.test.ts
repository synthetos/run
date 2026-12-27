import { afterEach, expect, it, vi } from 'vitest';
import { contentKey } from '../src/projects/blobStore.ts';
import { ProjectDraftStore } from '../src/projects/draftStore.ts';
import { importIdentity } from '../src/projects/importIdentity.ts';
import { ProjectSetupChoice } from '../src/projects/ProjectSetupChoice.tsx';
import { pendingSetupChoice } from '../src/projects/setupChoice.ts';
import { removeUnusedBlob } from '../src/projects/unusedBlobs.ts';
import { SEED_JOB } from '../src/workspace/jobModel.ts';
import { ChoiceModal, type Choice } from '../src/workspace/run/ChoiceModal.ts';
import { project, projectContext } from './syncFixtures.ts';
import { rootUntil } from './tree.ts';
import { zipFixture } from './zipFixtures.ts';

afterEach(() => { pendingSetupChoice.value = null; });

it('offers both setup sources and treats dismiss as cancellation', () => {
  expect(ProjectSetupChoice()).toBeNull();
  const answer = vi.fn();
  pendingSetupChoice.value = { project: 'Plywood', job: 'MDF', answer };
  const { props } = rootUntil(ProjectSetupChoice(), [ChoiceModal]);
  expect(props['body']).toContain('(Plywood)');
  expect(props['body']).toContain('(MDF)');
  const choices = props['choices'] as Choice[];
  expect(choices.map(c => c.id)).toEqual(['cancel-project-setup', 'keep-job-setup', 'use-project-setup']);
  expect(choices.filter(c => c.primary)).toEqual([choices.at(-1)]);
  for (const choice of choices) choice.onClick();
  (props['onDismiss'] as () => void)();
  expect(answer.mock.calls).toEqual([['cancel'], ['job'], ['project'], ['cancel']]);
});

it('keeps draft bytes separate from a project file of the same id', async () => {
  const { records } = projectContext();
  const drafts = new ProjectDraftStore(records);
  const file = new Blob(['original']);
  await records.put('blobs', 'part', file);
  expect(await drafts.keepAside('part', new Blob(['draft']))).toBe(true);
  expect(await (await drafts.aside('part'))?.text()).toBe('draft');
  await drafts.forgetAside('part');
  expect(await drafts.aside('part')).toBeNull();
  expect(await (await records.get('blobs', 'part') as Blob).text()).toBe('original');
});

it('uses the scoped draft reader and reports a failed write without returning a non-blob', async () => {
  const { records } = projectContext();
  const readAside = vi.fn(async () => 'invalid');
  const drafts = new ProjectDraftStore(Object.assign(records, { readAside }));
  vi.spyOn(records, 'put').mockRejectedValueOnce(new Error('quota'));
  expect(await drafts.keepAside('x', new Blob())).toBe(false);
  expect(await drafts.aside('x')).toBeNull();
  expect(readAside).toHaveBeenCalledWith('x');
});

it('retries occupied ids and rebinds nested jobs and file references without changing the source', async () => {
  const { p } = await zipFixture();
  const { id: fileId, name, hash, size } = p.files[0]!;
  const source = { ...p, jobs: [{ ...SEED_JOB, projectId: p.id, file: { projectId: p.id, fileId, name, hash, size } }] };
  const next = vi.fn().mockReturnValueOnce('taken').mockReturnValueOnce('fresh');
  const copy = importIdentity(source, new Set([p.id, 'taken']), next);
  expect(copy).toMatchObject({ id: 'fresh', name: 'Plate (imported)', jobs: [{ id: SEED_JOB.id, projectId: 'fresh', file: { projectId: 'fresh', fileId } }] });
  expect(source.jobs[0]!.file.projectId).toBe(p.id);
  expect(next).toHaveBeenCalledTimes(2);
});

it('rejects invalid source and replacement ids before installation', () => {
  const bad = vi.fn(() => '../bad');
  expect(() => importIdentity(project('BAD'), new Set(), bad)).toThrow(/project id/);
  expect(bad).not.toHaveBeenCalled();
  expect(() => importIdentity(project(), new Set([project().id]), bad)).toThrow(/valid new project id/);
});

it('keeps shared IDs and content until the last project reference is removed', async () => {
  const { records } = projectContext();
  const remove = vi.spyOn(records, 'delete');
  const { p } = await zipFixture();
  const file = p.files[0]!;
  await removeUnusedBlob(records, file, [p]);
  expect(remove).not.toHaveBeenCalled();
  const image = { ...p.images[0]!, hash: file.hash };
  await removeUnusedBlob(records, file, [{ ...p, files: [], images: [image] }]);
  expect(remove.mock.calls).toEqual([['blobs', file.id]]);
  await removeUnusedBlob(records, image, []);
  expect(remove.mock.calls.slice(1)).toEqual([['blobs', image.id], ['blobs', contentKey(file.hash)]]);
});
