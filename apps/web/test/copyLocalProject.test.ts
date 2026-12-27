import { readProject } from '@synthetos/library';
import { expect, it } from 'vitest';
import { contentKey } from '../src/projects/blobStore.ts';
import { copyLocalProject } from '../src/workspace/cloud/copyLocalProject.ts';
import { accountKey } from '../src/workspace/cloud/projectStorageKeys.ts';
import { SEED_JOB } from '../src/workspace/jobModel.ts';
import { project, projectContext } from './syncFixtures.ts';
import { zipFixture } from './zipFixtures.ts';

const key = (id: string) => accountKey('alice', id);

it('stages ZIP-linked files and legacy images independently, rebinding jobs and cover', async () => {
  const context = projectContext();
  const { records } = context;
  const { p, blobs } = await zipFixture();
  const file = p.files[0]!;
  const image = p.images[0]!;
  const job = { ...SEED_JOB, projectId: p.id,
    file: { projectId: p.id, fileId: file.id, name: file.name, size: file.size, hash: file.hash },
    setup: { ...SEED_JOB.setup, references: [{ fileId: file.id, name: file.name, hash: file.hash }] },
  };
  const source = { ...p, jobs: [job], images: [{ id: image.id, name: image.name, size: image.size,
    width: image.width, height: image.height, addedAt: image.addedAt }] };
  await records.put('projects', p.id, source);
  await records.put('blobs', file.id, { contentHash: file.hash });
  await records.put('blobs', contentKey(file.hash), blobs.get(file.id));
  await records.put('blobs', image.id, blobs.get(image.id));
  const other = new Blob(['another account file']);
  await records.put('blobs', key(file.id), other);

  const copy = await copyLocalProject(context, 'alice', source, 'new-id');
  expect(readProject(copy).ok).toBe(true);
  const fileId = copy.files[0]!.id;
  expect(fileId).not.toBe(file.id);
  expect(copy.jobs[0]).toMatchObject({ projectId: 'new-id', file: { projectId: 'new-id', fileId },
    setup: { references: [{ fileId }] } });
  expect(copy.cover).toBe(copy.images[0]!.id);
  expect(copy.images[0]!.hash).toBe(image.hash);
  expect(await records.get('projects', p.id)).toEqual(source);
  expect(await records.keys('projects')).toEqual([p.id]);
  expect(await records.get('blobs', key(file.id))).toBe(other);
  expect(await records.get('blobs', file.id)).toEqual({ contentHash: file.hash });
  expect(await (await records.get('blobs', key(fileId)) as Blob).text()).toBe('G0 X1\n');
  expect(await (await records.get('blobs', key(copy.cover!)) as Blob).arrayBuffer()).toEqual(await blobs.get(image.id)!.arrayBuffer());
  expect(context.files.put).not.toHaveBeenCalled();
});

it.each(['missing', 'corrupt', 'reserved'])('rejects %s browser bytes before writing any copy', async problem => {
  const context = projectContext();
  const { records } = context;
  const { p, blobs } = await zipFixture();
  const image = p.images[0]!;
  const id = problem === 'reserved' ? accountKey('bob', image.id) : image.id;
  await records.put('blobs', p.files[0]!.id, blobs.get(p.files[0]!.id));
  await records.put('blobs', key(id), blobs.get(image.id));
  if (problem === 'corrupt') await records.put('blobs', id, new Blob(['x'.repeat(image.size)]));
  if (problem === 'reserved') await records.put('blobs', id, blobs.get(image.id));
  const source = { ...p, images: [{ ...image, id }], cover: id };
  const before = await records.keys('blobs');
  await expect(copyLocalProject(context, 'alice', source, 'new-id')).rejects.toThrow();
  expect(await records.keys('blobs')).toEqual(before);
});

it.each(['project.one', 'bad/id', 'browser', 'draft'])('refuses unsafe or occupied copy id %s', async id => {
  const context = projectContext();
  await context.records.put('projects', 'browser', project('browser'));
  await context.records.put('projects', key('draft'), project('draft'));
  await expect(copyLocalProject(context, 'alice', project(), id)).rejects.toThrow();
});

it('removes only the newly staged bytes on a later write failure', async () => {
  const context = projectContext();
  const { p, blobs } = await zipFixture();
  for (const [id, blob] of blobs) await context.records.put('blobs', id, blob);
  const put = context.records.put;
  let writes = 0;
  context.records.put = async (...args) => {
    if (++writes === 2) throw new Error('Quota exceeded');
    await put(...args);
  };
  await expect(copyLocalProject(context, 'alice', p, 'new-id')).rejects.toThrow('Quota exceeded');
  expect(await context.records.keys('blobs')).toEqual([...blobs.keys()]);
});
