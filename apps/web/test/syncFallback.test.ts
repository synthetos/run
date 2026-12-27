import { zipFixture } from './zipFixtures.ts';
import { expect, it, vi } from 'vitest';
import { RecordsError } from '../src/cloud/recordsClient.ts';
import { localProjectContext, projectStore, withProjects } from '../src/projects/browserStore.ts';
import { projectsState } from '../src/projects/store.ts';
import { emptyCache, readCache, saveCache } from '../src/workspace/cloud/cloudCache.ts';
import { librarySyncView, startLibrarySync } from '../src/workspace/cloud/librarySync.ts';
import { api, filesApi, memory, project, record } from './syncFixtures.ts';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

async function heldRefresh(status: number) {
  const ctx = await localProjectContext();
  const storage = memory();
  const client = api();
  const held = deferred();
  const cache = emptyCache();
  cache.records = [record('project', project('untouched')), record('project', project('editing'))];
  saveCache(storage, 'usr_zip', cache);
  client.list = async () => { await held.promise; throw new RecordsError(status); };
  const sync = startLibrarySync({ storage, client, allowed: () => true, setTimeout: () => 1, clearTimeout: () => {},
    subject: 'usr_zip', display: '@zip', projects: { ...ctx, files: filesApi() } });
  await vi.waitFor(async () => expect(await projectStore()).not.toBe(ctx.local));
  return {
    ...ctx, storage, client, sync,
    async fail() {
      held.resolve();
      await vi.waitFor(() => expect(librarySyncView.value.mode).toBe('local'));
    },
  };
}

const contents = 'G21 G90\nG0 X12 Y8\nM2\n';
const plate = () => new File([contents], 'plate.nc');
for (const status of [401, 503]) {
  const expected = status === 401
    ? 'Your sign-in expired. Pending account edits remain in this browser. Sign in again with the same account.'
    : 'Account sync is unavailable. Pending account edits remain in this browser. Reload Run when the service returns.';
  it(`keeps a new project and its bytes visible across ${status} until sign-out`, async () => {
    const { sync, fail, client, local, storage } = await heldRefresh(status);
    try {
      const p = await withProjects(s => s.create('Project 1'));
      await withProjects(s => s.add(p.id, [plate()]));
      const file = projectsState.value.list.find(value => value.id === p.id)!.files[0]!;
      expect(file.name).toBe('plate.nc');
      await fail();
      expect(librarySyncView.value.unavailable).toBe(status);
      expect(librarySyncView.value.notice).toBe(expected);
      await vi.waitFor(() => expect(projectsState.value.list.map(value => value.id)).toEqual([p.id]));
      expect(projectsState.value.list[0]?.files).toEqual([file]);
      const blob = await (await projectStore()).blob(file.id);
      expect(await blob?.text()).toBe(contents);
      expect(readCache(storage, 'usr_zip').pending).toMatchObject([{ id: p.id, content: { files: [file] } }]);
      expect(client.put).not.toHaveBeenCalled();
      sync.stop();
      await vi.waitFor(() => expect(projectsState.value.list).toEqual([]));
      expect(await projectStore()).toBe(local);
      expect(await local.blob(file.id)).toBeNull();
    } finally { sync.stop(); }
  });

  it(`finishes an add already reading bytes when refresh returns ${status}`, async () => {
    const { sync, fail, storage } = await heldRefresh(status);
    const file = plate();
    const reading = deferred();
    const resume = deferred();
    const read = file.arrayBuffer.bind(file);
    vi.spyOn(file, 'arrayBuffer').mockImplementation(async () => { reading.resolve(); await resume.promise; return read(); });
    try {
      const adding = withProjects(s => s.add('editing', [file]));
      await reading.promise;
      await fail();
      const renaming = withProjects(s => s.rename('editing', 'Still editing'));
      resume.resolve();
      expect((await adding).added).toEqual(['plate.nc']);
      await renaming;
      expect(librarySyncView.value.notice).toBe(expected);
      await vi.waitFor(() => expect(projectsState.value.list).toMatchObject([{ id: 'editing', name: 'Still editing', files: [{ name: 'plate.nc' }] }]));
      expect(readCache(storage, 'usr_zip').pending).toMatchObject([{ id: 'editing', parent: 1 }]);
    } finally { resume.resolve(); sync.stop(); }
  });

  it(`restores the browser store on ${status} with no edits`, async () => {
    const { sync, fail, local } = await heldRefresh(status);
    try {
      await fail();
      await vi.waitFor(async () => expect(await projectStore()).toBe(local));
      expect(librarySyncView.value.notice).toBeNull();
    } finally { sync.stop(); }
  });
}

it('cannot restore a pending account view after sign-out interrupts fallback', async () => {
  const { sync, fail, local } = await heldRefresh(401);
  const file = plate();
  const reading = deferred();
  const resume = deferred();
  vi.spyOn(file, 'arrayBuffer').mockImplementation(async () => {
    reading.resolve();
    await resume.promise;
    return new ArrayBuffer(1);
  });
  try {
    const p = await withProjects(s => s.create('Private'));
    const adding = withProjects(s => s.add(p.id, [file]));
    await reading.promise;
    await fail();
    sync.stop();
    resume.resolve();
    await expect(adding).rejects.toThrow('This account session has ended.');
    await vi.waitFor(() => expect(projectsState.value.list).toEqual([]));
    expect(await projectStore()).toBe(local);
  } finally { resume.resolve(); sync.stop(); }
});

it('keeps new browser projects and ZIP imports out of the offline account queue', async () => {
  const { sync, fail, local, storage } = await heldRefresh(503);
  try {
    const privateDraft = await withProjects(s => s.create('Private'));
    await fail();
    await vi.waitFor(() => expect(projectsState.value.list).toEqual([privateDraft]));
    const browser = await withProjects(s => s.create('Browser'));
    await withProjects(s => s.add(browser.id, [plate()]));
    const { zip } = await zipFixture();
    const imported = await withProjects(s => s.importZip(zip, { validateImage: async () => {} }));
    sync.stop();
    await local.load();
    expect(readCache(storage, 'usr_zip').pending.map(p => p.id)).toEqual([privateDraft.id]);
    expect(local.find(privateDraft.id)).toBeNull();
    expect(await (await local.blob(local.find(browser.id)!.files[0]!.id))?.text()).toBe(contents);
    expect(local.find(imported.id)).not.toBeNull();
    expect(await local.blob(imported.files[0]!.id)).toBeInstanceOf(Blob);
  } finally { sync.stop(); }
});
