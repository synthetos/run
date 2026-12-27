import { expect, it, vi } from 'vitest';
import { makeProjectStore } from '../src/projects/browserStore.ts';
import { projectContext } from './syncFixtures.ts';
import { patchZip, signatures, zipFixture } from './zipFixtures.ts';
import { exportProjects, importProjects } from '../src/projects/zip/projects.ts';
import { entryBytes, readZip } from '../src/projects/zip/reader.ts';
import { writeZip } from '../src/projects/zip/writer.ts';
import { readProjectArchive } from '../src/projects/zip/import.ts';

const options = { validateImage: async () => {} };
async function pair() {
  const { local } = projectContext();
  const { zip } = await zipFixture();
  const first = await local.importZip(zip, options);
  await local.create(first.name);
  return local;
}

it('packs regular project ZIPs, including duplicate display names, and reuses conflict copies', async () => {
  const source = await pair();
  const file = await exportProjects(source);
  const entries = await readZip(file, 'bundle');
  expect([...entries.keys()]).toEqual(['index.json', 'projects/1.zip', 'projects/2.zip']);
  const index = JSON.parse(await entries.get('index.json')!.blob.text()) as { file: string; id: string; name: string }[];
  expect(index.map(p => p.id)).toEqual(source.list.map(p => p.id));
  for (const row of index) {
    const inner = await readProjectArchive(entries.get(row.file)!.blob, options);
    expect(inner.project).toEqual(source.find(row.id));
  }
  const target = projectContext().local;
  await importProjects(target, file, options);
  expect(target.list).toEqual(source.list);
  expect(await (await target.blob('f1'))?.text()).toBe('G0 X1\n');
  await importProjects(target, file, options);
  expect(target.list).toHaveLength(4);
  expect(target.list.filter(p => p.name.endsWith('(imported)'))).toHaveLength(2);
});

it('rejects an incorrect index or damaged second project before installing the first', async () => {
  const entries = await readZip(await exportProjects(await pair()), 'bundle');
  const target = projectContext().local;
  for (const bad of ['index.json', 'projects/2.zip']) {
    const file = await writeZip([...entries.values()].map(e => e.name === bad ? { name: bad, blob: new Blob(['[]']) } : e), 'bundle');
    await expect(importProjects(target, file, options)).rejects.toThrow();
    expect(target.list).toHaveLength(0);
  }
});

it('reports partial installation and keeps completed projects on a storage failure', async () => {
  const file = await exportProjects(await pair());
  const target = projectContext().local;
  const install = target.importZip.bind(target);
  vi.spyOn(target, 'importZip').mockImplementationOnce(install).mockRejectedValueOnce(new Error('Storage full.'));
  await expect(importProjects(target, file, options)).rejects.toThrow(/1 of 2.*Storage full/);
  expect(target.list).toHaveLength(1);
});

it('keeps the original project path rules separate and refuses empty exports', async () => {
  await expect(exportProjects(projectContext().local)).rejects.toThrow(/No projects/);
  await expect(readZip(await exportProjects(await pair()))).rejects.toThrow();
  await expect(writeZip([{ name: 'projects/../1.zip', blob: new Blob() }], 'bundle')).rejects.toThrow();
});

it('stops before publication if the account changes during validation', async () => {
  const file = await exportProjects(await pair());
  const target = projectContext().local;
  let active = true;
  await expect(importProjects(target, file, {
    active: () => active, validateImage: async () => { active = false; },
  })).rejects.toThrow(/account changed/);
  expect(target.list).toHaveLength(0);
});

it('writes standard CRCs across chunk boundaries and detects damage to nested bytes', async () => {
  const payload = new Blob([new Uint8Array(4 * 1024 * 1024), 'end']);
  const file = await writeZip([{ name: 'projects/1.zip', blob: payload }], 'bundle');
  const entries = await readZip(file, 'bundle');
  expect(await entryBytes(entries.get('projects/1.zip')!)).toHaveProperty('byteLength', payload.size);
  const zip = await exportProjects(await pair());
  const damaged = await patchZip(zip, (_, bytes) => {
    const i = signatures(bytes, 0x04034b50)[2]!;
    bytes[i] = 0;
  });
  const target = projectContext().local;
  await expect(importProjects(target, damaged, options)).rejects.toThrow(/damaged/);
  expect(target.list).toHaveLength(0);
});

it.each(['rename', 'create'])('refuses a stale bundle after another tab performs a %s', async change => {
  const { records, local } = projectContext();
  const original = await local.create('One');
  const other = makeProjectStore(records);
  await other.load();
  if (change === 'rename') await other.rename(original.id, 'Two');
  else await other.create('Two');

  await expect(exportProjects(local)).rejects.toThrow(/Projects changed/);
  await local.load();
  const restored = projectContext().local;
  await importProjects(restored, await exportProjects(local), options);
  expect(restored.list.map(p => p.name)).toEqual(local.list.map(p => p.name));
});

it('refuses a bundle when a second tab changes a project after its manifest was read', async () => {
  const { records, local } = projectContext();
  const original = await local.create('One');
  const other = makeProjectStore(records);
  await other.load();
  const read = local.exportRecord.bind(local);
  vi.spyOn(local, 'exportRecord').mockImplementationOnce(async id => {
    const snapshot = await read(id);
    await other.rename(original.id, 'Two');
    return snapshot;
  });
  await expect(exportProjects(local)).rejects.toThrow(/Projects changed/);
});
