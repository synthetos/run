/** FLOW_ANALYSIS §4. Project jobs, opening under the execution lock and drawing imports. */
import { gridHoles, XCARVE_HOLE_GRID } from '../src/workspace/bedHoleGrid.ts';
import { describe, expect, it, vi } from 'vitest';
import { ProjectStore, readProject, type ProjectDeps } from '../src/projects/store.ts';
import { applyImport, checkDrawing, rolesFor, scaled, skippedText } from '../src/projects/useInJob.ts';
import { closeJob, currentFile, currentPreview, DRAFT_FILE_KEY, executionLock, openJob, openProjectFile, openProjectJob, pendingOpen, reopenActiveJob, reopening, resetReopen, type OpenDeps } from '../src/workspace/fileBridge.ts';
import { activeJobStore, draftJobStore, newDraftJob, reviseJob, SEED_JOB, withMachine, withSetup, type Job } from '../src/workspace/jobModel.ts';
import { allMaterials, machineStore, placeholderBed, sampleFixture, saveMachineBed, SEED_SETUP } from '../src/workspace/library.ts';
import { parseDxfOutline, parseSvgOutline } from '../src/workspace/outline.ts';
import { memoryRecordStore } from '../src/workspace/storage.ts';
import { clock, machine, peek } from './jobModelFixtures.ts';

describe('projects keep their jobs', () => {
  function harness(): { store: ProjectStore; deps: ProjectDeps } {
    const records = memoryRecordStore();
    let n = 0;
    const deps: ProjectDeps = { records, now: () => new Date(Date.parse('2026-11-03T10:00:00Z') + 1000 * ++n), newId: () => `id-${++n}`, hash: (b) => Promise.resolve(`h${b.byteLength}`.padEnd(64, '0')), encodeImage: () => Promise.reject(new Error('no')) };
    return { store: new ProjectStore(deps), deps };
  }

  it('two projects with different setups reopen correctly; a job that no longer reads is dropped, the rest kept', async () => {
    const { store, deps } = harness();
    const a = await store.create('Plate');
    const b = await store.create('Bracket');
    const c = clock();
    const ja = reviseJob(withSetup(newDraftJob(c), { stock: { ...SEED_SETUP.stock, width: 100 } }), { projectId: a.id, name: 'Plate job' }, c);
    const jb = reviseJob(withSetup(newDraftJob(c), { stock: { ...SEED_SETUP.stock, width: 250 } }), { projectId: b.id, name: 'Bracket job' }, c);
    await store.saveJob(ja);
    await store.saveJob(jb);
    await store.saveJob(reviseJob(ja, { name: 'Plate job 2' }, c));
    expect(store.find(a.id)?.jobs.map((j) => [j.name, j.setup.stock.width])).toEqual([['Plate job 2', 100]]);
    const again = new ProjectStore(deps);
    await again.load();
    expect(again.find(b.id)?.jobs[0]?.setup.stock.width).toBe(250);
    expect(again.find(a.id)?.jobs[0]?.revision).toBe(4);
    const stored = again.find(a.id);
    if (stored === null) throw new Error('no project');
    await deps.records.put('projects', a.id, { ...stored, jobs: [{ v: 1, id: 'junk' }, jb] });
    const third = new ProjectStore(deps);
    await third.load();
    expect(third.find(a.id)?.jobs.map((j) => j.name)).toEqual(['Bracket job']);
    expect(readProject({ ...a, jobs: undefined })?.jobs).toEqual([]);
    await expect(store.saveJob(newDraftJob(c))).rejects.toThrow('A draft job has no project.');
    await store.removeJob(b.id, jb.id);
    expect(store.find(b.id)?.jobs).toEqual([]);
  });
});

function deps(): { deps: OpenDeps; store: ProjectStore } {
  const { store } = (() => {
    const records = memoryRecordStore();
    let n = 0;
    const d: ProjectDeps = { records, now: () => new Date(Date.parse('2026-11-03T10:00:00Z') + 1000 * ++n), newId: () => `p${++n}`, hash: (b) => Promise.resolve(`h${b.byteLength}`.padEnd(64, '0')), encodeImage: () => Promise.reject(new Error('no')) };
    return { store: new ProjectStore(d) };
  })();
  return { store, deps: { projects: () => Promise.resolve(store), hash: (b) => Promise.resolve(`h${b.byteLength}`.padEnd(64, '0')), machine: () => machine(), clock: clock() } };
}

function expectPlateJob(job: Job, p: { id: string }, file: { id: string; hash: string }): void {
  expect(job.projectId).toBe(p.id);
  expect(job.machine?.id).toBe('m1');
  expect(job.setup.fixture?.height).toBe(33);
  expect(job.revision).toBe(1);
  expect(job.file).toEqual({ projectId: p.id, fileId: file.id, name: 'plate.nc', hash: file.hash, size: 12 });
}

function expectMachineBedRevision(): void {
  expect(activeJobStore.value.value?.setup.bed.revision).toBe(2);
  expect(activeJobStore.value.value?.setup.bedFrom).toBe('machine');
  expect(activeJobStore.value.value?.machine?.revision).toBe(3);
}

describe('the one job opener', () => {
  it('asks before replacing a planned material and applies only the chosen setup', async () => {
    const { deps: d, store } = deps();
    executionLock.value = null;
    const materials = allMaterials.value.map(m => m.material);
    const wood = materials.find(m => m.id === 'builtin.hardwood')!;
    const active = withSetup(newDraftJob(d.clock), { stock: { ...SEED_JOB.setup.stock, thickness: 22 } }, d.clock);
    activeJobStore.value.value = active;
    const p = await store.create('Wood');
    await store.setSetup(p.id, { ...p.setup, material: { id: wood.id, name: wood.name, version: wood.version } });
    await store.add(p.id, [new File(['G0 X1'], 'wood.nc')]);
    const id = store.find(p.id)!.files[0]!.id;
    const chooseSetup = vi.fn(async () => 'job' as const);
    const kept = await openProjectFile(p.id, id, { ...d, records: () => ({ machines: [], materials }), chooseSetup });
    expect(chooseSetup).toHaveBeenCalledWith(expect.stringContaining('Hardwood'), expect.stringContaining('MDF'));
    expect(kept.ok && kept.job.setup.stock).toEqual(active.setup.stock);
    const applied = await openProjectFile(p.id, id, { ...d, records: () => ({ machines: [], materials }), chooseSetup: async () => 'project' });
    expect(applied.ok && applied.job.setup.stock.materialRef.id).toBe(wood.id);
  });

  it('a project file opened from Projects or the picker is the same job; other bytes go to the draft, which keeps its setup', async () => {
    const { deps: d, store } = deps();
    executionLock.value = null;
    pendingOpen.value = null;
    draftJobStore.value.value = null;
    // The bench carries over: a fixture height chosen in the draft before the file is opened goes into the new job.
    activeJobStore.value.value = withSetup(newDraftJob(d.clock), { fixture: { ...sampleFixture(), height: 33 } });
    const p = await store.create('Plate');
    await store.add(p.id, [new File(['G0 X1\nG1 X2\n'], 'plate.nc')]);
    const file = store.find(p.id)?.files[0];
    if (file === undefined) throw new Error('no file');
    const fromProject = await openJob(new File(['G0 X1\nG1 X2\n'], 'plate.nc'), { kind: 'project', projectId: p.id, fileId: file.id }, d);
    if (!fromProject.ok) throw new Error(fromProject.reason);
    const job: Job = fromProject.job;
    expectPlateJob(job, p, file);
    expect(store.find(p.id)?.jobs.map((j) => j.id)).toEqual([job.id]);
    expect(peek(pendingOpen)?.job.id).toBe(job.id);
    const fromPicker = await openJob(new File(['G0 X1\nG1 X2\n'], 'plate.nc'), { kind: 'picker' }, d);
    expect(fromPicker.ok ? fromPicker.job.id : fromPicker.reason).toBe(job.id);
    expect(activeJobStore.value.value?.id).toBe(job.id);
    // Other bytes: the local draft takes the file and keeps its setup from file to file.
    const other = await openJob(new File(['G0 X5\n'], 'other.nc'), { kind: 'picker' }, d);
    if (!other.ok) throw new Error(other.reason);
    const draft: Job = other.job;
    expect(draft.projectId).toBeNull();
    expect(draft.file?.name).toBe('other.nc');
    const third = await openJob(new File(['G0 X7\n'], 'third.nc'), { kind: 'sample' }, d);
    expect(third.ok ? third.job.id : third.reason).toBe(draft.id);
    expect(third.ok ? third.job.setup.stock : null).toEqual(draft.setup.stock);
    // Reopening a project job by id yields the same identity, from the stored bytes.
    const reopened = await openProjectJob(p.id, job.id, d);
    expect(reopened.ok ? reopened.job.id : reopened.reason).toBe(job.id);
    expect(peek(pendingOpen)?.file.name).toBe('plate.nc');
    expect((await openProjectJob(p.id, 'nope', d)).ok).toBe(false);
    resetReopen();
  });

  executionAndReopenCases();
  closeRaceCases();
});

function executionAndReopenCases(): void {
  it('nothing replaces the preview while an execution owns it, whichever way the request came', async () => {
    const { deps: d, store } = deps();
    const p = await store.create('Plate');
    await store.add(p.id, [new File(['G0 X1\n'], 'a.nc')]);
    const file = store.find(p.id)?.files[0];
    pendingOpen.value = null;
    executionLock.value = 'Job running.';
    for (const source of [{ kind: 'picker' } as const, { kind: 'sample' } as const, { kind: 'project', projectId: p.id, fileId: file?.id ?? '' } as const]) {
      const r = await openJob(new File(['G0 X1\n'], 'a.nc'), source, d);
      expect(r.ok).toBe(false);
      expect(!r.ok && r.reason).toContain('Stop the job to open another file');
    }
    expect(pendingOpen.value).toBeNull();
    executionLock.value = null;
  });

  it('closing clears the preview, preserves setup and saved jobs, and stays closed on reload', async () => {
    const { deps: d, store } = deps();
    executionLock.value = null;
    const p = await store.create('Bracket');
    await store.add(p.id, [new File(['G21 G0 X12\n'], 'bracket.cnc')]);
    const file = store.find(p.id)?.files[0];
    if (file === undefined) throw new Error('no file');
    const opened = await openProjectFile(p.id, file.id, d);
    if (!opened.ok) throw new Error(opened.reason);
    currentFile.value = { name: file.name, bytes: new TextEncoder().encode('G21 G0 X12\n') };
    await store.keepAside(DRAFT_FILE_KEY, new Blob(['old demo']));
    const closed = closeJob(d);
    await Promise.resolve();
    expect(await store.aside(DRAFT_FILE_KEY)).toBeNull();
    expect(closed.ok).toBe(true);
    expect(activeJobStore.value.value?.file).toBeNull();
    expect(activeJobStore.value.value?.projectId).toBeNull();
    expect(activeJobStore.value.value?.setup).toEqual(opened.job.setup);
    expect(pendingOpen.value).toBeNull();
    expect(currentFile.value).toBeNull();
    expect(currentPreview.value).toBeNull();
    expect(store.find(p.id)?.jobs[0]?.file?.name).toBe('bracket.cnc');
    resetReopen();
    expect(await reopenActiveJob(d)).toBeNull();
    const reopened = await openProjectFile(p.id, file.id, d);
    expect(reopened.ok && reopened.job.id).toBe(opened.job.id);
    expect(store.find(p.id)?.jobs).toHaveLength(1);
  });

  it('reopening is set while the active job has a file still to reopen, and cleared once the reopen has run', async () => {
    const { deps: d, store } = deps();
    executionLock.value = null;
    const p = await store.create('Reopen');
    await store.add(p.id, [new File(['G0 X3\n'], 'r.nc')]);
    const file = store.find(p.id)?.files[0];
    if (file === undefined) throw new Error('no file');
    const opened = await openProjectFile(p.id, file.id, d);
    if (!opened.ok) throw new Error(opened.reason);
    resetReopen();
    expect(reopening.value).toBe(true);
    const back = await reopenActiveJob(d);
    expect(back?.ok).toBe(true);
    expect(reopening.value).toBe(false);
    // With no file to reopen, nothing is pending from the start.
    closeJob(d);
    resetReopen();
    expect(reopening.value).toBe(false);
    expect(await reopenActiveJob(d)).toBeNull();
    expect(reopening.value).toBe(false);
  });
}

function closeRaceCases(): void {
  it('closing cancels an opener that is still reading a file; a late result cannot reopen it', async () => {
    const { deps: d } = deps();
    executionLock.value = null;
    let release!: (hash: string) => void;
    const hash = new Promise<string>((resolve) => { release = resolve; });
    const opening = openJob(new File(['G0 X9\n'], 'slow.nc'), { kind: 'picker' }, { ...d, hash: () => hash });
    expect(closeJob(d).ok).toBe(true);
    release('h6'.padEnd(64, '0'));
    expect(await opening).toEqual({ ok: false, reason: 'The file request was cancelled.' });
    expect(activeJobStore.value.value?.file).toBeNull();
    expect(pendingOpen.value).toBeNull();
  });

  it('neither running nor paused execution allows a close or a stored-file replacement', async () => {
    const { deps: d } = deps();
    const job = activeJobStore.value.value;
    for (const state of ['running', 'paused']) {
      executionLock.value = `Job ${state}.`;
      expect(closeJob(d).ok).toBe(false);
      expect((await openProjectFile('project', 'file', d)).ok).toBe(false);
      expect(activeJobStore.value.value).toBe(job);
    }
    executionLock.value = null;
  });

  it('keeps the active file when the next draft cannot be stored', async () => {
    const { deps: d, store } = deps();
    expect((await openJob(new File(['X91'], 'first.nc'), { kind: 'picker' }, d)).ok).toBe(true);
    const previous = activeJobStore.value.value;
    vi.spyOn(store, 'keepAside').mockResolvedValue(false);
    expect(await openJob(new File(['X12'], 'second.nc'), { kind: 'picker' }, d)).toEqual({ ok: false, reason: 'The job could not be saved.' });
    expect(activeJobStore.value.value).toBe(previous);
    expect(pendingOpen.value?.file.name).toBe('first.nc');
  });

  it('never reopens bytes left over from a different draft under the current name', async () => {
    const { deps: base, store } = deps();
    const d: OpenDeps = { ...base, hash: async (bytes) => String(new Uint8Array(bytes)[1]).padEnd(64, '0') };
    expect((await openJob(new File(['X12'], 'second.nc'), { kind: 'picker' }, d)).ok).toBe(true);
    await store.keepAside(DRAFT_FILE_KEY, new Blob(['X91']));
    resetReopen();
    pendingOpen.value = null;
    expect((await reopenActiveJob(d))?.ok).not.toBe(true);
    expect(pendingOpen.value).toBeNull();
  });

  it('rejects a file over 50 MiB before reading bytes or replacing the usable draft', async () => {
    const { deps: d, store } = deps();
    await openJob(new File(['X1'], 'good.nc'), { kind: 'picker' }, d);
    const big = new File(['X2'], 'large.nc');
    Object.defineProperty(big, 'size', { value: 52428801 });
    const read = vi.spyOn(big, 'arrayBuffer');
    expect(await openJob(big, { kind: 'picker' }, d)).toEqual({ ok: false, reason: 'the file is 52428801 bytes; the limit is 52428800' });
    expect(read).not.toHaveBeenCalled();
    expect(activeJobStore.value.value?.file?.name).toBe('good.nc');
    expect(await (await store.aside(DRAFT_FILE_KEY))?.text()).toBe('X1');
  });

  it('a delayed draft cleanup cannot erase the next opened file', async () => {
    const { deps: d, store } = deps();
    executionLock.value = null;
    let release!: (projects: ProjectStore) => void;
    const projects = new Promise<ProjectStore>((resolve) => { release = resolve; });
    expect(closeJob({ ...d, projects: () => projects }).ok).toBe(true);
    expect((await openJob(new File(['G0 X8\n'], 'next.nc'), { kind: 'picker' }, d)).ok).toBe(true);
    release(store);
    await Promise.resolve();
    expect(await (await store.aside(DRAFT_FILE_KEY))?.text()).toBe('G0 X8\n');
  });
}

describe('Use in Job: roles and the drawing import', () => {
  it('roles follow the file: G-code opens, drawings become fixture, stock or bed, anything else is a reference', () => {
    expect(rolesFor({ name: 'plate.nc', role: 'gcode' })).toEqual(['gcode', 'reference']);
    expect(rolesFor({ name: 'fixture.svg', role: 'drawing' })).toEqual(['fixture', 'stock', 'bed', 'reference']);
    expect(rolesFor({ name: 'part.step', role: 'model' })).toEqual(['reference']);
    expect(rolesFor({ name: 'photo.pdf', role: 'other' })).toEqual(['reference']);
  });

  it('a bad or oversize drawing is refused with the reason and the stored file is untouched; units and scale apply before accepting', () => {
    const svg = '<svg><rect x="0" y="0" width="12" height="8"/><circle cx="2" cy="2" r="0.5"/><text>hi</text><path d="M0 0 C1 1 2 2 3 3 Z"/></svg>';
    const check = checkDrawing({ name: 'plate.svg', size: svg.length }, svg);
    expect(check.ok).toBe(true);
    if (!check.ok) throw new Error('refused');
    expect(check.parsed.skipped).toEqual({ text: 1, curves: 1 });
    expect(skippedText(check.parsed)).toBe('Not read: 1 text, 1 curves (drawn as straight chords).');
    const inches = scaled(check.parsed, 'in', 1);
    expect([inches.width, inches.depth]).toEqual([304.8, 203.2]);
    expect(inches.holes[0]?.[2]).toBe(12.7);
    expect(scaled(check.parsed, 'mm', 2).width).toBe(24);
    const big = checkDrawing({ name: 'huge.dxf', size: 21 * 1024 * 1024 }, '');
    expect(big.ok).toBe(false);
    expect(!big.ok && big.reason).toContain('The file stays in the project.');
    const empty = checkDrawing({ name: 'notes.svg', size: 10 }, '<svg><text>x</text></svg>');
    expect(!empty.ok && empty.reason).toContain('No closed outline or circle was found');
    const dxf = ['0', 'SECTION', '2', 'ENTITIES', '0', 'SPLINE', '10', '1', '0', 'LWPOLYLINE', '10', '0', '20', '0', '10', '10', '20', '0', '10', '10', '20', '5', '0', 'ENDSEC', '0', 'EOF'].join('\n');
    expect(parseDxfOutline(dxf).skipped).toEqual({ SPLINE: 1 });
    expect(parseSvgOutline('<svg><rect width="1" height="1"/><image href="x"/><use href="#a"/></svg>').skipped).toEqual({ image: 1, use: 1 });
  });

  it('accepting a fixture or stock outline changes the active job; a bed drawing needs the job’s machine and becomes its next bed revision', () => {
    const c = clock();
    machineStore.value.value = [machine()];
    activeJobStore.value.value = withSetup(newDraftJob(c), { fixture: sampleFixture() }, c);
    const svg = '<svg><rect x="0" y="0" width="300" height="200"/><circle cx="25" cy="25" r="3"/></svg>';
    const file = { id: 'f1', name: 'plate.svg', size: svg.length, hash: 'a'.repeat(64), role: 'drawing' as const, note: '', addedAt: '' };
    const check = checkDrawing(file, svg);
    if (!check.ok) throw new Error('refused');
    executionLock.value = 'Job running.';
    try {
      expect(applyImport('fixture', file, check, { units: 'mm', scale: 1, height: 15, bedTopZ: 0 }))
        .toEqual({ ok: false, reason: 'Job running. Stop the job to open another file.' });
    } finally { executionLock.value = null; }
    const fixture = applyImport('fixture', file, check, { units: 'mm', scale: 1, height: 15, bedTopZ: 0 });
    expect(fixture.ok).toBe(true);
    // The sample fixture's position is kept (a replaced fixture stays where it was); the source is the stored file's.
    expect(activeJobStore.value.value?.setup.fixture).toMatchObject({ source: { file: 'plate.svg', kind: 'svg', hash: 'a'.repeat(64) }, height: 15, position: { x: 160, y: 120 } });
    const stock = applyImport('stock', file, check, { units: 'mm', scale: 1, height: 6, bedTopZ: 0 });
    expect(stock.ok).toBe(true);
    expect(activeJobStore.value.value?.setup.stockOutline?.outline).toHaveLength(4);
    expect(activeJobStore.value.value?.setup.stock).toMatchObject({ shape: 'sheet', width: 300, depth: 200, thickness: 6 });
    const noMachine = applyImport('bed', file, check, { units: 'mm', scale: 1, height: 19, bedTopZ: -60 });
    expect(noMachine.ok).toBe(false);
    expect(!noMachine.ok && noMachine.reason).toContain('Choose a machine');
    activeJobStore.value.value = withMachine(activeJobStore.value.value as Job, machine());
    saveMachineBed('m1', { ...placeholderBed(machine()), holes: gridHoles(XCARVE_HOLE_GRID), holeGrid: { description: XCARVE_HOLE_GRID, source: 'Measured by the owner', at: '2026-11-13' } });
    const bed = applyImport('bed', file, check, { units: 'in', scale: 1, height: 19, bedTopZ: -60 });
    expect(bed.ok).toBe(true);
    const m = machineStore.value.value[0];
    expect(m?.bed?.holeGrid).toBeUndefined();
    expect(m?.bed?.holes).toEqual(scaled(check.parsed, 'in', 1).holes);
    expect(m?.bed).toMatchObject({ revision: 2, width: 7620, depth: 5080, thickness: 19, toMachine: { x: 0, y: 0, z: -60 }, source: { kind: 'drawing', file: 'plate.svg', hash: 'a'.repeat(64), units: 'in', scale: 1 } });
    expectMachineBedRevision();
    activeJobStore.value.value = null;
    machineStore.value.value = [];
  });
});

it('scales an imported outline and its holes together', () => {
  const svg = '<svg><rect x="0" y="0" width="20" height="10"/><circle cx="5" cy="5" r="1"/></svg>';
  const check = checkDrawing({ name: 'drill.svg', size: svg.length }, svg);
  if (!check.ok) throw new Error('refused');
  expect(scaled(check.parsed, 'mm', 2)).toMatchObject({ width: 40, depth: 20, holes: [[10, 10, 2]] });
});
