import { expect, it } from 'vitest';
import { copyProject } from '../src/projects/copyProject.ts';
import { browserCopy } from '../src/workspace/cloud/browserCopy.ts';
import { downloadKey, fileSignature } from '../src/workspace/cloud/projectAvailability.ts';
import { isRecordId } from '../src/workspace/cloud/recordId.ts';
import { supportsAccountSync } from '../src/workspace/cloud/syncHost.ts';
import { SEED_JOB } from '../src/workspace/jobModel.ts';
import { machine, project } from './syncFixtures.ts';
import { zipFixture } from './zipFixtures.ts';

it('labels browser copies without changing the original or shortening the suffix', () => {
  const name = 'a'.repeat(110);
  const source = { ...machine, name };
  expect(browserCopy(source, 'new')).toEqual({ ...machine, id: 'new', name: 'a'.repeat(100) + ' (from this browser)' });
  expect(source).toEqual({ ...machine, name });
  const p = project();
  expect(browserCopy({ ...p, jobs: [{ ...SEED_JOB, projectId: p.id }] }, 'second'))
    .toMatchObject({ id: 'second', name: 'Plate (from this browser)', jobs: [{ projectId: 'second' }] });
});

it('moves both job references to the copy and preserves jobs without files', async () => {
  const { p } = await zipFixture();
  const { id: fileId, name, size, hash } = p.files[0]!;
  const file = { projectId: p.id, fileId, name, size, hash };
  const first = { ...SEED_JOB, projectId: p.id, file };
  const second = { ...first, id: 'other', file: null };
  const source = { ...p, jobs: [first, second] };
  const original = structuredClone(source);
  const copy = copyProject(source, 'copy', 'Second');
  expect(copy).toEqual({ ...original, id: 'copy', name: 'Second', jobs: [
    { ...first, projectId: 'copy', file: { ...file, projectId: 'copy' } },
    { ...second, projectId: 'copy' },
  ] });
  expect(source).toEqual(original);
});

it('scopes downloads by account and invalidates availability only for changed file metadata', async () => {
  expect(downloadKey('org/alice', 'p')).toBe('download/org%2Falice/p');
  expect(downloadKey('org/alice', 'p')).not.toBe(downloadKey('org%2Falice', 'p'));
  const { p } = await zipFixture();
  const before = fileSignature(p);
  expect(fileSignature({ ...p, name: 'Renamed' })).toBe(before);
  expect(fileSignature({ ...p, images: [] })).not.toBe(before);
  expect(fileSignature({ ...p, files: p.files.map(f => ({ ...f, hash: '0'.repeat(64) })) })).not.toBe(before);
  expect(fileSignature({ ...p, images: p.images.map(f => ({ ...f, size: f.size + 1 })) })).not.toBe(before);
});

it('limits sync to staging and loopback', () => {
  for (const host of ['staging.run.synthetos.com', 'localhost', '127.0.0.1', '[::1]']) expect(supportsAccountSync(host)).toBe(true);
  for (const host of ['', 'run.synthetos.com', 'staging.run.synthetos.com.example', 'localhost.example']) expect(supportsAccountSync(host)).toBe(false);
});

it('accepts route-safe record ids up to 64 characters with an alphanumeric start', () => {
  for (const id of ['0', 'a.b_c-1', 'a'.repeat(64)]) expect(isRecordId(id)).toBe(true);
  for (const id of [null, 1, '', '.name', '_id', '-id', 'A', 'a/b', 'a'.repeat(65)]) expect(isRecordId(id)).toBe(false);
});
