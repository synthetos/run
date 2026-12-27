import { expect, it } from 'vitest';
import { emptyCache } from '../src/workspace/cloud/cloudCache.ts';
import { rememberRemovedFiles } from '../src/workspace/cloud/projectCleanup.ts';
import { accept, putPending } from '../src/workspace/cloud/queueWrites.ts';
import { project, record } from './syncFixtures.ts';
import { zipFixture } from './zipFixtures.ts';

it('acknowledges only the sent edit and rebases the newer rename without disturbing other records', () => {
  const cache = emptyCache();
  const first = project(), other = project('other');
  cache.records.push(record('project', first, 3));
  putPending(cache, { kind: 'project', id: first.id, content: first });
  const sent = cache.pending[0]!;
  expect(sent.parent).toBe(3);
  putPending(cache, { kind: 'project', id: other.id, content: other });
  const untouched = cache.pending[1]!;
  const renamed = { ...first, name: 'New name' };
  putPending(cache, { kind: 'project', id: first.id, content: renamed });
  const latest = cache.pending[1]!;
  expect(latest.token).not.toBe(sent.token);
  accept(cache, sent, record('project', first, 4));
  expect(cache.pending).toEqual([untouched, { ...latest, parent: 4 }]);
  const saved = record('project', renamed, 5);
  accept(cache, latest, saved);
  expect(cache.pending).toEqual([untouched]);
  expect(cache.records).toEqual([saved]);
});

it('keeps a pending deletion when an intermediate create response must not consume it', () => {
  const cache = emptyCache();
  const item = project();
  putPending(cache, { kind: 'project', id: item.id, content: null });
  const deletion = cache.pending[0]!;
  accept(cache, deletion, record('project', item), false);
  expect(cache.pending).toEqual([{ ...deletion, parent: 1 }]);
  putPending(cache, { kind: 'project', id: item.id, content: item, createOnly: true });
  expect(cache.pending[0]?.parent).toBeNull();
});

it('remembers removed file hashes once across retries and adds the retained image only on archive', async () => {
  const cache = emptyCache();
  const { p } = await zipFixture();
  const imageOnly = { ...p, files: [] };
  rememberRemovedFiles(cache, p, imageOnly);
  rememberRemovedFiles(cache, p, imageOnly);
  expect(cache.fileDeletes).toEqual([p.files[0]!.hash]);
  rememberRemovedFiles(cache, imageOnly, null);
  expect(cache.fileDeletes).toEqual([p.files[0]!.hash, p.images[0]!.hash]);
});

it('retains the blob when only the file ID changes and ignores invalid prior records', async () => {
  const cache = emptyCache();
  const { p } = await zipFixture();
  rememberRemovedFiles(cache, p, { ...p, files: [{ ...p.files[0]!, id: 'renamed' }] });
  rememberRemovedFiles(cache, { files: p.files }, null);
  expect(cache.fileDeletes).toBeUndefined();
});
