import { afterEach, expect, it, vi } from 'vitest';
import { sha256Hex } from '../src/projects/image.ts';
import {
  currentFile, executionLock, closeJob, setExecutionLock, openJob, openProjectFile, openProjectJob, pendingOpen,
  saveDraftToProject, type OpenDeps,
} from '../src/workspace/fileBridge.ts';
import { activeJobStore, draftJobStore, isJob, jobPersistence, plannedZero, SEED_JOB, type Job } from '../src/workspace/jobModel.ts';
import { sampleFixture } from '../src/workspace/library.ts';
import { allNotes, resetNotes } from '../src/workspace/notes/notes.ts';
import { at, projectContext } from './syncFixtures.ts';

afterEach(() => {
  vi.restoreAllMocks();
  currentFile.value = pendingOpen.value = executionLock.value = null;
  activeJobStore.value.value = draftJobStore.value.value = jobPersistence.value = null;
  resetNotes();
});

const file = () => new File(['G0 X1'], 'plate.nc');

async function bench() {
  const { local, records } = projectContext();
  const project = await local.create('Plate');
  let n = 0;
  const deps: OpenDeps = { projects: async () => local, machine: () => null, hash: sha256Hex,
    clock: { newId: () => 'job-' + ++n, now: () => new Date(at) } };
  return { local, records, deps, id: project.id };
}

it('refuses stale project references, changed bytes and lost local blobs without opening a draft', async () => {
  const { local, records, deps, id } = await bench();
  await local.add(id, [file()]);
  const fileId = local.find(id)!.files[0]!.id;
  const source = { kind: 'project', projectId: id, fileId } as const;
  expect(await openJob(file(), { ...source, fileId: 'gone' }, deps)).toEqual({ ok: false, reason: 'That file is no longer in the project.' });
  expect(await openJob(new File(['G0 X2'], 'plate.nc'), source, deps)).toEqual({ ok: false, reason: 'The file’s bytes are not the stored version.' });
  await records.delete('blobs', fileId);
  expect(await openProjectFile(id, fileId, deps)).toEqual({ ok: false, reason: 'The file is no longer stored in this browser.' });
  expect(draftJobStore.value.value).toBeNull();
  expect(pendingOpen.value).toBeNull();
});

it('saves the project job before publishing its setup, active identity and preview, then reuses it', async () => {
  const { local, deps, id } = await bench();
  await local.add(id, [file()]);
  const project = local.find(id)!;
  await local.setSetup(id, { ...project.setup, stock: { id: 'stock', name: 'Plate stock' } });
  const events: string[] = [];
  const save = local.saveJob.bind(local);
  vi.spyOn(local, 'saveJob').mockImplementation(async job => {
    const saved = await save(job);
    events.push('saved');
    return saved;
  });
  jobPersistence.value = async job => {
    events.push(allNotes()[0]?.body ?? 'no note', activeJobStore.value.peek() === job ? 'active' : 'inactive');
    return true;
  };
  const stop = pendingOpen.subscribe(value => { if (value) events.push(value.file.name); });
  try {
    const opened = await openJob(file(), { kind: 'picker' }, deps);
    if (!opened.ok) throw new Error(opened.reason);
    expect(opened.job).toMatchObject({ id: 'job-2', name: 'plate', projectId: id, revision: 1, file: { fileId: project.files[0]!.id, size: 5 } });
    expect(events).toEqual(['saved', 'From project Plate: Plate stock (dimensions not recorded).', 'active', 'plate.nc']);
    events.length = 0;
    expect(await openProjectJob(id, opened.job.id, deps)).toEqual(opened);
    expect(events).toEqual(['no note', 'active', 'plate.nc']);
  } finally { stop(); }
});

it.each(['cancel', 'changed', 'locked'] as const)('checks %s after the setup prompt and before any project write', async outcome => {
  const { local, deps, id } = await bench();
  await local.add(id, [file()]);
  const project = local.find(id)!;
  await local.setSetup(id, { ...project.setup, stock: { id: 'stock', name: 'Plate stock' },
    stockSnapshot: { ...SEED_JOB.setup.stock, thickness: 42 } });
  activeJobStore.value.value = { ...SEED_JOB, revision: 2 };
  const result = await openJob(file(), { kind: 'picker' }, { ...deps, chooseSetup: async () => {
    if (outcome === 'changed') activeJobStore.value.value = SEED_JOB;
    if (outcome === 'locked') executionLock.value = 'Running.';
    return 'cancel';
  } });
  const reasons = {
    changed: 'The job changed while choosing its setup. Open the project file again.',
    locked: 'Running. Stop the job to open another file.',
    cancel: 'Opening the project file was cancelled.',
  };
  expect(result).toEqual({ ok: false, reason: reasons[outcome] });
  expect(local.find(id)!.jobs).toEqual([]);
  expect(pendingOpen.value).toBeNull();
});

it('checks the execution lock again after storage completes', async () => {
  const { local, deps, id } = await bench();
  await local.add(id, [file()]);
  const save = local.saveJob.bind(local);
  vi.spyOn(local, 'saveJob').mockImplementation(async job => {
    const saved = await save(job);
    executionLock.value = 'Running.';
    return saved;
  });
  expect(await openJob(file(), { kind: 'picker' }, deps)).toEqual({ ok: false, reason: 'Running. Stop the job to open another file.' });
  expect(local.find(id)!.jobs).toHaveLength(1);
  expect(activeJobStore.value.value).toBeNull();
  expect(pendingOpen.value).toBeNull();
});

it.each([true, false])('moves a draft only after file and job writes succeed (existing file: %s)', async existing => {
  const { local, deps, id } = await bench();
  const opened = await openJob(file(), { kind: 'sample' }, deps);
  if (!opened.ok) throw new Error(opened.reason);
  currentFile.value = { name: 'plate.nc', bytes: new TextEncoder().encode('G0 X1') };
  if (existing) await local.add(id, [file()]);
  const add = vi.spyOn(local, 'add');
  const save = vi.spyOn(local, 'saveJob').mockRejectedValueOnce(new Error('Storage full.'));
  expect(await saveDraftToProject(id, deps)).toEqual({ ok: false, reason: 'Storage full.' });
  expect(activeJobStore.value.peek()).toBe(opened.job);
  expect(draftJobStore.value.peek()).toBe(opened.job);
  if (!existing) expect(add).toHaveBeenCalledBefore(save);
  const events: string[] = [];
  const stop = draftJobStore.value.subscribe(job => { if (job?.file === null) events.push('fresh draft'); });
  jobPersistence.value = async () => { events.push('active'); return true; };
  try {
    const saved = await saveDraftToProject(id, deps);
    expect(saved).toMatchObject({ ok: true, job: { id: 'job-1', projectId: id, revision: 3, name: 'plate',
      file: { projectId: id, fileId: local.find(id)!.files[0]!.id } } });
    expect(add).toHaveBeenCalledTimes(existing ? 0 : 1);
    expect(events).toEqual(['fresh draft', 'active']);
  } finally { stop(); }
});

it('keeps a newer draft active when a previous project save finishes late', async () => {
  const { local, deps, id } = await bench();
  await openJob(file(), { kind: 'sample' }, deps);
  currentFile.value = { name: 'plate.nc', bytes: new TextEncoder().encode('G0 X1') };
  const save = local.saveJob.bind(local);
  vi.spyOn(local, 'saveJob').mockImplementationOnce(async job => {
    await openJob(new File(['G0 X2'], 'next.nc'), { kind: 'sample' }, deps);
    return save(job);
  });
  const result = await saveDraftToProject(id, deps);
  expect(local.find(id)?.jobs).toHaveLength(1);
  expect(activeJobStore.value.peek()?.file?.name).toBe('next.nc');
  expect(draftJobStore.value.peek()?.file?.name).toBe('next.nc');
  expect(result).toMatchObject({ ok: true, job: { projectId: id } });
});

it('does not attach stale preview bytes from an identically named draft', async () => {
  const { local, deps, id } = await bench();
  await openJob(file(), { kind: 'sample' }, deps);
  currentFile.value = { name: 'plate.nc', bytes: new TextEncoder().encode('G0 X2') };
  expect(await saveDraftToProject(id, deps)).toMatchObject({ ok: false });
  expect(local.find(id)?.files).toHaveLength(0);
});

it('blocks project replacement and Close from the Start press until the worker decides', async () => {
  const { local, deps, id } = await bench();
  await local.add(id, [file()]);
  setExecutionLock(null, true);
  expect(executionLock.value).not.toBeNull();
  expect(closeJob(deps).ok).toBe(false);
  expect((await openJob(file(), { kind: 'picker' }, deps)).ok).toBe(false);
  expect(pendingOpen.value).toBeNull();
  setExecutionLock('Job running', false);
  expect(executionLock.value).toBe('Job running.');
  expect(closeJob(deps).ok).toBe(false);
  setExecutionLock(null, false);
  expect(closeJob(deps).ok).toBe(true);
});

it('plans a fresh user file directly on the bed and keeps its G-code unchanged', async () => {
  const { deps } = await bench();
  const opened = await openJob(file(), { kind: 'picker' }, deps);
  if (!opened.ok) throw new Error(opened.reason);
  expect(opened.job.setup.fixture).toBeNull();
  expect(plannedZero(opened.job).z).toBeCloseTo(6.35);
  expect(await pendingOpen.peek()?.file.text()).toBe('G0 X1');
});

/** A draft from before: the sample button had put its own plate in it. */
function withOldPlate(job: Job): Job {
  const old = JSON.parse(JSON.stringify({ ...job, setup: { ...job.setup, fixture: { ...sampleFixture(), id: 'sample.draft-plate' } } })) as Job;
  expect(isJob(old)).toBe(true);
  return old;
}

it.each(['sample', 'picker'] as const)('a %s file starts on the bed, and drops the plate an older sample left', async kind => {
  const { deps } = await bench();
  const fresh = await openJob(file(), { kind }, deps);
  if (!fresh.ok) throw new Error(fresh.reason);
  expect(fresh.job.setup.fixture).toBeNull();
  expect(plannedZero(fresh.job).z).toBeCloseTo(6.35);
  activeJobStore.value.value = draftJobStore.value.value = withOldPlate(fresh.job);
  const again = await openJob(file(), { kind }, deps);
  if (!again.ok) throw new Error(again.reason);
  expect(again.job.setup.fixture).toBeNull();
  expect(plannedZero(again.job).z).toBeCloseTo(6.35);
});

it('preserves an older draft and a deliberate fixture choice across a sample and another file', async () => {
  const { deps } = await bench();
  const prior = JSON.parse(JSON.stringify(SEED_JOB)) as typeof SEED_JOB;
  activeJobStore.value.value = draftJobStore.value.value = prior;
  for (const kind of ['sample', 'picker'] as const) {
    const opened = await openJob(new File([kind], kind + '.nc'), { kind }, deps);
    if (!opened.ok) throw new Error(opened.reason);
    expect(opened.job.setup.fixture).toEqual(prior.setup.fixture);
    expect(plannedZero(opened.job).z).toBeCloseTo(18.35);
  }
});

it('does not copy the plate an older sample left into a new project job', async () => {
  const { deps, local, id } = await bench();
  const sample = await openJob(new File(['G0 X2'], 'sample.nc'), { kind: 'sample' }, deps);
  if (!sample.ok) throw new Error(sample.reason);
  activeJobStore.value.value = draftJobStore.value.value = withOldPlate(sample.job);
  await local.add(id, [file()]);
  const opened = await openJob(file(), { kind: 'picker' }, deps);
  if (!opened.ok) throw new Error(opened.reason);
  expect(opened.job.projectId).toBe(id);
  expect(opened.job.setup.fixture).toBeNull();
  expect(plannedZero(opened.job).z).toBeCloseTo(6.35);
});
