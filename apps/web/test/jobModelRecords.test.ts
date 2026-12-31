/** FLOW_ANALYSIS §4. Job migration, bed revisions, planned zero and machine-space scenes. */
import { gridHoles, XCARVE_HOLE_GRID } from '../src/workspace/bedHoleGrid.ts';
import { EMPTY_SETUP_RECORD, readFixture } from '@synthetos/library';
import { h } from 'preact';
import { describe, expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { PreviewSvg } from '../src/preview/PreviewSvg.tsx';
import { jobScene, liveFrame } from '../src/preview/sceneModel.ts';
import { emptyCache } from '../src/workspace/cloud/cloudCache.ts';
import { connectSetup } from '../src/workspace/cloud/setupSync.ts';
import { activeJobStore, bedBehind, clampsAreIllustrative, datumPoint, draftJobStore, illustrativeClamps, isJob, jobFromSetup, MIGRATED_DRAFT_NAME, newDraftJob, plannedZero, reviseJob, SEED_JOB, withDatum, withMachine, withSetup, type Job } from '../src/workspace/jobModel.ts';
import { legacySetupStore, machineStore, placeholderBed, SAMPLE_HASH, sampleFixture, saveMachineBed, SEED_SETUP, type MachineProfile } from '../src/workspace/library.ts';
import { loadStoredLibraries, type StorageLike } from '../src/workspace/storage.ts';
import { clock, machine, peek } from './jobModelFixtures.ts';
import { record } from './syncFixtures.ts';
import { all, byAttr, one, root } from './tree.ts';

const SCENE_COLORS = { bed: [0.7, 0.6, 0.5, 1], fixture: [0.5, 0.6, 0.7, 1], clamp: [0.4, 0.4, 0.4, 1], stock: [0.8, 0.8, 0.8, 1] } as const;

/** A localStorage stand-in: a map, or one that refuses every write (a full quota). */
function fakeStorage(full = false): StorageLike & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      if (full) throw new DOMException('quota', 'QuotaExceededError');
      map.set(k, v);
    },
  };
}

function withStorage<T>(storage: StorageLike | null, fn: () => T): T {
  const g = globalThis as { localStorage?: unknown };
  const before = g.localStorage;
  if (storage === null) delete g.localStorage;
  else g.localStorage = storage;
  try {
    return fn();
  } finally {
    if (before === undefined) delete g.localStorage;
    else g.localStorage = before;
  }
}

describe('Job records and the migration of the global setup', () => {
  it('migrates the old setup into a named draft: its own bed at machine 0, the fixture repaired, clamps as records, the datum from the stock', () => {
    const job = jobFromSetup({ ...SEED_SETUP, clamps: true, stock: { ...SEED_SETUP.stock, zero: { corner: 'back-right', height: 'bottom' } } }, MIGRATED_DRAFT_NAME, clock());
    expect(isJob(job)).toBe(true);
    expect(job.name).toBe('Draft setup (from Setup)');
    expect(job.projectId).toBeNull();
    expect(job.setup.bedFrom).toBe('own');
    expect(job.setup.bed).toMatchObject({ width: 790, depth: 790, thickness: 19, toMachine: { x: 0, y: 0, z: 0 }, source: { kind: 'placeholder' } });
    expect(job.setup.fixture?.source.hash).toBe(SAMPLE_HASH);
    expect(readFixture(job.setup.fixture).ok).toBe(true);
    expect(job.setup.clamps).toHaveLength(4);
    expect(clampsAreIllustrative(job.setup.clamps)).toBe(true);
    expect(job.placement).toEqual({ wcs: 'G54', datum: { corner: 'back-right', height: 'bottom' }, plannedZero: null, frame: 'bed', datumFrom: { kind: 'file', hash: null } });
    // A fixture the schema still refuses after the hash repair is dropped, never kept half-read.
    const bad = jobFromSetup({ ...SEED_SETUP, fixture: { ...sampleFixture(), outline: [[0, 0]] } }, 'x', clock());
    expect(bad.setup.fixture).toBeNull();
  });

  it('a job holds no live session facts, and a stored record that carries some still reads as the job alone', () => {
    const job = newDraftJob(clock());
    expect(Object.keys(job).sort()).toEqual(['createdAt', 'file', 'id', 'machine', 'name', 'placement', 'projectId', 'revision', 'setup', 'updatedAt', 'v']);
    for (const key of ['homed', 'consent', 'offsets', 'resume', 'ofs', 'live']) expect(key in job).toBe(false);
    expect(isJob({ ...job, homed: true, consent: { c1: true }, offsets: { x: 1 } })).toBe(true);
    expect(isJob({ ...job, v: 2 })).toBe(false);
    expect(isJob({ ...job, setup: { ...job.setup, stock: { ...job.setup.stock, width: -1 } } })).toBe(false);
    expect(isJob({ ...job, placement: { ...job.placement, wcs: 'G55' } })).toBe(false);
    expect(SEED_JOB.id).toBe('seed-draft');
  });

  it('OD-42: a new draft takes the seed stock, even when an older setup record carries one (R12 retired)', () => {
    const cache = emptyCache();
    const chosen = { ...SEED_SETUP.stock, width: 200, depth: 100, thickness: 12 };
    const content = { ...EMPTY_SETUP_RECORD, stock: chosen };
    cache.records = [record('setup', content, 1)];
    const link = connectSetup(cache, { persist: () => true, change: () => undefined });
    try {
      expect(newDraftJob(clock()).setup.stock.width).toBe(SEED_SETUP.stock.width);
      expect(newDraftJob(clock()).setup.stock.thickness).toBe(SEED_SETUP.stock.thickness);
    } finally { link.stop(); }
  });

  it('revisions bump on every change; illustrative clamps follow the stock, placed clamps do not; the datum mirrors into the stock', () => {
    const job = jobFromSetup({ ...SEED_SETUP, clamps: true }, 'clamped', clock());
    const moved = withSetup(job, { stock: { ...job.setup.stock, position: { x: 300, y: 300 } } });
    expect(moved.revision).toBe(2);
    expect(moved.setup.clamps[0]?.x).not.toBe(job.setup.clamps[0]?.x);
    const placed = withSetup(moved, { clamps: [{ kind: 'strap', x: 1, y: 2, w: 3, d: 4, h: 5 }] });
    const movedAgain = withSetup(placed, { stock: { ...placed.setup.stock, position: { x: 10, y: 10 } } });
    expect(movedAgain.setup.clamps).toEqual([{ kind: 'strap', x: 1, y: 2, w: 3, d: 4, h: 5 }]);
    const datum = withDatum(job, { corner: 'center', height: 'bottom' });
    expect(datum.setup.stock.zero).toEqual({ corner: 'center', height: 'bottom' });
    expect(datum.placement.datum).toEqual({ corner: 'center', height: 'bottom' });
    expect(illustrativeClamps({ ...job.setup.stock, shape: 'round' })).toEqual([]);
  });

  it('the first load migrates setup.v2 into job.draft.v1 and leaves the original untouched; a refused write keeps both as they were', () => {
    const legacy = { ...SEED_SETUP, bed: { width: 600, depth: 400, thickness: 12 }, fixture: null, clamps: false };
    const ok = fakeStorage();
    ok.map.set('run.ws.setup.v2', JSON.stringify({ v: 1, value: legacy }));
    withStorage(ok, () => loadStoredLibraries());
    expect(draftJobStore.saved.value).toBe(true);
    expect(draftJobStore.value.value?.setup.bed.width).toBe(600);
    expect(draftJobStore.value.value?.name).toBe(MIGRATED_DRAFT_NAME);
    expect(activeJobStore.value.value?.id).toBe(draftJobStore.value.value?.id);
    expect(JSON.parse(ok.map.get('run.ws.setup.v2') ?? '').value).toEqual(legacy);
    expect(ok.map.has('run.ws.job.draft.v1')).toBe(true);
    expect(ok.map.has('run.ws.job.active.v1')).toBe(true);
    // The same page with a full quota: the draft is migrated in memory, nothing is written, nothing is lost.
    const full = fakeStorage(true);
    full.map.set('run.ws.setup.v2', JSON.stringify({ v: 1, value: legacy }));
    draftJobStore.value.value = null;
    activeJobStore.value.value = null;
    withStorage(full, () => loadStoredLibraries());
    expect(draftJobStore.saved.value).toBe(false);
    expect(peek(draftJobStore.value)?.setup.bed.depth).toBe(400);
    expect([...full.map.keys()]).toEqual(['run.ws.setup.v2']);
    expect(legacySetupStore.value.value.bed).toEqual(legacy.bed);
  });
});

describe('machine-owned bed revisions', () => {
  it('a job pins the machine’s bed revision; revising the machine’s bed leaves the job on its revision until it takes the new one', () => {
    const m = machine();
    machineStore.value.value = [m];
    const job = withMachine(newDraftJob(clock()), m);
    expect(job.machine).toEqual({ id: 'm1', revision: 1, name: 'Shop X-Carve' });
    expect(job.setup.bedFrom).toBe('machine');
    expect(job.setup.bed).toEqual(placeholderBed(m));
    expect(job.setup.bed.source.kind).toBe('placeholder');
    expect(job.setup.bed.toMachine).toEqual({ x: 0, y: 0, z: -65 });
    const saved = saveMachineBed('m1', { ...placeholderBed(m), width: 800, depth: 820, source: { kind: 'measured', note: 'tape', at: '2026-11-03' } });
    expect(saved?.revision).toBe(1);
    const revised = machineStore.value.value[0] as MachineProfile;
    expect(revised.revision).toBe(2);
    expect(bedBehind(job, revised)).toBe(true);
    expect(job.setup.bed.width).toBe(750);
    const taken = withMachine(job, revised);
    expect(taken.setup.bed.width).toBe(800);
    expect(taken.setup.bed.revision).toBe(1);
    expect(taken.machine?.revision).toBe(2);
    expect(bedBehind(taken, revised)).toBe(false);
    // A different machine's revision never counts as "behind" for this job.
    expect(bedBehind(taken, machine('m2'))).toBe(false);
    expect(saveMachineBed('nope', placeholderBed(m))).toBeNull();
  });
});

describe('the planned zero and the scene in machine coordinates', () => {
  function planned(): Job {
    const m = machine('m1', { x: 750, y: 750, z: 65 });
    let job = withMachine(jobFromSetup({ ...SEED_SETUP, clamps: true }, 'clamped', clock()), m);
    // The bed's front-left top corner measured at machine (-10, -20, -65): negative X and Y, Z below home.
    job = withSetup(job, { bed: { ...job.setup.bed, toMachine: { x: -10, y: -20, z: -65 }, source: { kind: 'measured', note: 't', at: 'now' } } });
    return withSetup(job, { stock: { ...job.setup.stock, width: 180, depth: 120, thickness: 6.35, position: { x: 100, y: 60 } }, fixture: { ...sampleFixture(), height: 12, position: { x: 150, y: 100 } } });
  }

  it('front-left top of the stock, through the bed transform (Setup’s centre semantics kept)', () => {
    const job = planned();
    expect(datumPoint(job)).toEqual({ x: 10, y: 0, z: 18.35 });
    expect(plannedZero(job)).toEqual({ x: 0, y: -20, z: -46.65 });
    const back = withDatum(job, { corner: 'back-right', height: 'bottom' });
    expect(plannedZero(back)).toEqual({ x: 180, y: 100, z: -53 });
    const explicit = reviseJob(job, { placement: { ...job.placement, plannedZero: { x: 1, y: 2, z: 3 } } });
    expect(plannedZero(explicit)).toEqual({ x: 1, y: 2, z: 3 });
  });

  it('bed, fixture, stock, clamps and the path offset agree in one machine frame', () => {
    const job = planned();
    const scene = jobScene(job, SCENE_COLORS, [196, 205, 212]);
    const bed = scene.layers.solids.find((s) => s.tag === 'bed');
    const stock = scene.layers.solids.find((s) => s.tag === 'stock');
    const fixture = scene.layers.solids.find((s) => s.tag === 'fixture');
    expect(bed).toMatchObject({ kind: 'box', min: [-10, -20, -84], max: [740, 730, -65] });
    expect(stock).toMatchObject({ kind: 'box', min: [0, -20, -53], max: [180, 100, -46.65] });
    expect(fixture?.kind).toBe('prism');
    expect(fixture !== undefined && fixture.kind === 'prism' ? [fixture.z0, fixture.z1] : null).toEqual([-65, -53]);
    expect(scene.layers.solids.filter((s) => s.tag === 'clamp')).toHaveLength(4);
    expect(scene.pathOffset).toEqual([0, -20, -46.65]);
    expect(scene.zero).toEqual(scene.pathOffset);
    expect(scene.heights).toEqual({ bedTop: -65, fixtureTop: -53, stockTop: -46.65, aboveTable: { bedTop: 19, fixtureTop: 31, stockTop: 37.35 } });
    expect(scene.bedPlaceholder).toBe(false);
    expect(scene.bedLabel).toBe('Bed of Shop X-Carve · 750 × 750 mm · measured');
    // Fixture holes under the stock are hidden; the rest are rings on the fixture top.
    expect(scene.layers.rings.every((r) => r.center[2] === -53)).toBe(true);
    expect(scene.layers.rings.length).toBeLessThan(sampleFixture().holes.length);
    // The draft's own bed is a placeholder at machine 0.
    const draft = jobScene(newDraftJob(clock()), SCENE_COLORS, null);
    expect(draft.bedPlaceholder).toBe(true);
    expect(draft.layers.solids[0]).toMatchObject({ tag: 'bed', min: [0, 0, -19], max: [790, 790, 0] });
    expect(draft.bedLabel).toBe('Bed · 790 × 790 mm · default size');
    expect(draft.bedSize).toBe('790 × 790 mm');
  });

  it('the live frame: the tool at the reported machine position, the work zero from machine minus work (inches converted)', () => {
    expect(liveFrame({ mpo: { x: 10, y: 20, z: -5 }, pos: { x: 4, y: 5, z: 1 }, unit: 1 })).toEqual({ tool: [10, 20, -5], zero: [6, 15, -6] });
    // `mpo` is always millimetres; `pos` follows the board's units.
    expect(liveFrame({ mpo: { x: 25.4, y: 0, z: 0 }, pos: { x: 1, y: 0, z: 0 }, unit: 0 })).toEqual({ tool: [25.4, 0, 0], zero: [0, 0, 0] });
    // Unhomed at power-up: machine 0, 0, 0 with no offset, so the tool sits at the bed's front-left corner.
    expect(liveFrame({ mpo: { x: 0, y: 0, z: 0 }, pos: { x: 0, y: 0, z: 0 } })).toEqual({ tool: [0, 0, 0], zero: [0, 0, 0] });
    expect(liveFrame({ mpo: { x: 1, y: 2 }, pos: { x: 1, y: 2, z: 3 } })).toBeNull();
    expect(liveFrame({ mpo: { x: 1, y: 2, z: 3 }, pos: { x: 1, y: Number.NaN, z: 3 } })).toBeNull();
  });

  it('the SVG fallback draws the solids under a translated path group and the zero', () => {
    const job = planned();
    const scene = jobScene(job, SCENE_COLORS, null);
    const full = analyseBytes(Uint8Array.from('G21 G90\nG0 X10 Y10\nG1 X20 F600\nM30\n', (c) => c.charCodeAt(0)), { dialect: 'tinyg-en', mode: 'full' }).result;
    const el = root(h(PreviewSvg, { segments: full.segments, showRapids: true, highlight: -1, envelope: null, scene: scene.layers, pathOffset: scene.pathOffset, zero: scene.zero }));
    expect(String(one(el, byAttr('data-preview', 'scene-bed')).props['d'])).toBe('M-10 20L740 20L740 -730L-10 -730Z');
    expect(one(el, byAttr('data-preview', 'scene-stock')).props['class']).toBe('pv-solid pv-stock');
    expect(one(el, byAttr('data-preview', 'path-group')).props['transform']).toBe('translate(0 20)');
    expect(all(el, byAttr('data-preview', 'zero'))).toHaveLength(1);
    const viewBox = String(one(el, (e) => e.tag === 'svg').props['viewBox']).split(' ').map(Number);
    expect(viewBox[0]).toBeLessThan(-10);
    expect((viewBox[0] as number) + (viewBox[2] as number)).toBeGreaterThan(740);
  });
});

it('draws only in-bed holes while keeping the full measured pattern in the job', () => {
  const job = newDraftJob(clock());
  const holes = gridHoles(XCARVE_HOLE_GRID);
  const setup = withSetup(job, { bed: { ...job.setup.bed, width: 750, depth: 750, holes }, fixture: null });
  const scene = jobScene(setup, SCENE_COLORS, null);
  expect(scene.layers.rings).toHaveLength(121);
  expect(setup.setup.bed.holes).toHaveLength(156);
});

it('keeps four illustrative toes on a round blank with room for both pairs, never inventing clamps on bare stock', () => {
  const job = jobFromSetup({ ...SEED_SETUP, clamps: true }, 'clamped', clock());
  const stock = { ...job.setup.stock, shape: 'round' as const, diameter: 120 };
  const round = withSetup(job, { stock });
  expect(round.setup.clamps).toHaveLength(4);
  for (const c of round.setup.clamps) {
    const dx = c.x + c.w / 2 - stock.position.x;
    const dy = Math.abs(c.y + c.d / 2 - stock.position.y) - 8;
    expect(Math.hypot(dx, dy)).toBeCloseTo(60);
  }
  expect(withSetup(round, { stock: job.setup.stock }).setup.clamps).toEqual(job.setup.clamps);
  const small = withSetup(job, { stock: { ...stock, diameter: 45 } });
  expect(small.setup.clamps).toHaveLength(2);
  expect(withSetup(small, { stock: job.setup.stock }).setup.clamps).toEqual(job.setup.clamps);
  expect(withSetup(job, { stock: { ...stock, diameter: 12 } }).setup.clamps).toEqual([]);
  expect(withSetup(withSetup(job, { clamps: [] }), { stock }).setup.clamps).toEqual([]);
});
