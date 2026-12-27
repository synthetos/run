import { expect, it, vi } from 'vitest';
import { contentKey, readStoredBlob } from '../src/projects/blobStore.ts';
import { installProjectZip } from '../src/projects/importStore.ts';
import { IMAGE_MAX_PX, LIMITS } from '../src/projects/limits.ts';
import { central, directory, localData } from '../src/projects/zip/headers.ts';
import { parseManifest, projectManifest } from '../src/projects/zip/manifest.ts';
import { MAX_MANIFEST } from '../src/projects/zip/paths.ts';
import { projectContext } from './syncFixtures.ts';
import { patchZip, zipFixture } from './zipFixtures.ts';

it('reads the project record and Unicode file name from a ZIP with an archive comment', async () => {
  const { zip, p } = await zipFixture();
  const commented = new Blob([await patchZip(zip, view => view.setUint16(zip.size - 2, 4, true)), 'note']);
  const dir = await directory(commented);
  expect(dir.count).toBe(3);
  const manifest = await central(commented, dir.at);
  expect(manifest.header.name).toBe('project.json');
  const record = await localData(commented, manifest.header, dir.at);
  expect(await parseManifest(record.blob)).toEqual(p);
  const file = await central(commented, manifest.end);
  expect(file.header.name).toBe('files/f1/切削 plate.nc');
  expect(file.header.offset).toBe(record.end);
  const data = await localData(commented, file.header, dir.at);
  expect(await data.blob.text()).toBe('G0 X1\n');
});

it('refuses inconsistent archive comment lengths and mismatched local checksums', async () => {
  const { zip } = await zipFixture();
  const truncated = await patchZip(zip, view => view.setUint16(zip.size - 2, 1, true));
  await expect(directory(truncated)).rejects.toThrow(/could not read/);
  const { at } = await directory(zip);
  const { header } = await central(zip, at);
  const damaged = await patchZip(zip, view => view.setUint32(header.offset + 14, header.crc ^ 1, true));
  await expect(localData(damaged, header, at)).rejects.toThrow(/could not read/);
});

it('distinguishes a malformed record from a record over the byte limit', async () => {
  const { p } = await zipFixture();
  const json = new Blob([JSON.stringify(p)]);
  const exact = new Blob([json, ' '.repeat(MAX_MANIFEST - json.size)]);
  expect(exact.size).toBe(MAX_MANIFEST);
  await expect(parseManifest(exact)).resolves.toEqual(p);
  await expect(parseManifest(new Blob([exact, ' ']))).rejects.toThrow(/too large/);
  await expect(parseManifest(new Blob(['{']))).rejects.toThrow(/valid project record/);
});

it('checks both image dimensions and the file role before accepting manifest entries', async () => {
  const { p } = await zipFixture();
  const image = { ...p.images[0]!, width: IMAGE_MAX_PX, height: IMAGE_MAX_PX };
  const file = { ...p.files[0]!, size: LIMITS.other + 1 };
  const record = { ...p, images: [image], files: [file] };
  expect(projectManifest(record)).toEqual(record);
  expect(() => projectManifest({ ...record, files: [{ ...file, role: 'other' }] })).toThrow(/file size limit/);
  for (const side of ['width', 'height']) {
    expect(() => projectManifest({ ...record, images: [{ ...image, [side]: IMAGE_MAX_PX + 1 }] })).toThrow(/image limit/);
  }
});

const options = { validateImage: async () => {} };

it('checks even the last image for conflicts before storing any files', async () => {
  const { records } = projectContext();
  const { zip } = await zipFixture();
  await records.put('blobs', 'i1', new Blob(['previous photo']));
  const put = vi.spyOn(records, 'put');
  await expect(installProjectZip(zip, { records, projects: [], newId: () => 'new' }, options))
    .rejects.toThrow(/photo.webp uses an id already held/);
  expect(put).not.toHaveBeenCalled();
  expect(await (await readStoredBlob(records, 'i1'))?.text()).toBe('previous photo');
});

it('reserves persisted project IDs and publishes only after all file links succeed', async () => {
  const { records } = projectContext();
  const { zip, p } = await zipFixture();
  await records.put('projects', p.id, p);
  const putBlob = vi.fn(async (_owner: string, id: string, value: unknown) => {
    if (id === 'i1') throw new Error('Storage full');
    await records.put('blobs', id, value);
  });
  const target = { records: { ...records, putBlob }, projects: [], newId: () => 'copy' };
  await expect(installProjectZip(zip, target, options)).rejects.toThrow('Storage full');
  expect(await records.keys('projects')).toEqual([p.id]);
  expect(await records.get('projects', p.id)).toEqual(p);
  const stored = await records.get('blobs', contentKey(p.files[0]!.hash));
  expect(stored).toBeInstanceOf(Blob);
  putBlob.mockImplementation(async (_, id, value) => records.put('blobs', id, value));
  const copy = await installProjectZip(zip, target, options);
  expect(copy).toMatchObject({ id: 'copy', name: p.name + ' (imported)' });
  expect(await records.get('projects', 'copy')).toEqual(copy);
  expect(await records.get('blobs', contentKey(p.files[0]!.hash))).toBe(stored);
  expect(putBlob).toHaveBeenLastCalledWith('copy', 'i1', { contentHash: p.images[0]!.hash });
});
