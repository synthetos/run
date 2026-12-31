/**
 * Setting machine zero (G28.3) gives the place under the tool new machine numbers. It says nothing about the
 * workpiece, which stays on the bed where the person put it: the owner's sequence, step by step.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { placeLive, type LiveReport } from '../src/preview/livePlacement.ts';
import { jobScene, type JobScene } from '../src/preview/sceneModel.ts';
import { stockWithCorner } from '../src/workspace/cornerPosition.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { illustrativeClamps, SEED_JOB, withSetup, type Job } from '../src/workspace/jobModel.ts';
import { liveWorkZero } from '../src/workspace/liveZero.ts';
import { placementCut } from '../src/workspace/views/placementCut.ts';

const COLORS = { bed: [0, 0, 0, 1], fixture: [0, 0, 0, 1], clamp: [0, 0, 0, 1], stock: [0, 0, 0, 1] } as const;
const at = (x: number, y: number, z: number) => ({ x, y, z });
/** A board that starts at 0, 0, 0 without a position, with no work offset. */
const jogged: LiveReport = { mpo: at(37, 22, 5), pos: at(37, 22, 5), unit: 1, home: 0, overlays: [] };
const zeroed = (mpo: LiveReport['mpo'], work = at(0, 0, 0)): LiveReport => ({
  mpo, pos: at((mpo.x ?? 0) - work.x, (mpo.y ?? 0) - work.y, (mpo.z ?? 0) - work.z), unit: 1, home: 1, overlays: [],
});

const job: Job = withSetup(SEED_JOB, { clamps: illustrativeClamps(SEED_JOB.setup.stock) });
const planned = (j: Job) => jobScene(j, COLORS, null);
const solids = (scene: JobScene, tag: string) => scene.layers.solids.filter(s => s.tag === tag);
const stockAt = (scene: JobScene) => {
  const [stock] = solids(scene, 'stock');
  if (stock?.kind !== 'box') throw new Error('no block');
  return [stock.min[0], stock.min[1]];
};

describe('the 3D view', () => {
  const before = placeLive(planned(job), jogged).scene;

  it.each([
    ['all axes', zeroed(at(0, 0, 0))],
    ['X alone', zeroed(at(0, 22, 5))],
    ['all axes, with a work offset on the board', zeroed(at(0, 0, 0), at(3, 11, -2))],
  ])('keeps the workpiece and its clamps on the bed after machine zero on %s', (_name, live) => {
    const after = placeLive(planned(job), live).scene;
    for (const tag of ['stock', 'clamp', 'bed']) expect(solids(after, tag)).toEqual(solids(before, tag));
  });

  it('still draws the path where the board will cut', () => {
    expect(placeLive(planned(job), zeroed(at(0, 0, 0), at(3, 11, -2))).scene.pathOffset).toEqual([3, 11, -2]);
  });

  it('shows a typed corner at once at the typed place, also after machine zero', () => {
    const typed = withSetup(job, { stock: stockWithCorner(job.setup.stock, { x: 100, y: 100 }) });
    const { x, y } = job.setup.bed.toMachine;
    expect(stockAt(placeLive(planned(typed), zeroed(at(0, 0, 0))).scene)).toEqual([100 + x, 100 + y]);
  });
});

describe('Check, the stock warning and the Zero map', () => {
  beforeEach(() => {
    const bytes = new TextEncoder().encode('G21 G90\nG0 X0 Y0\nG1 X20 Y10 F600\nM30\n');
    currentFile.value = { name: 'work.nc', bytes, preview: analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result };
  });
  afterEach(() => {
    currentFile.value = null;
    liveWorkZero.value = null;
  });

  it('measure the cut at the board’s zero against the stock that stayed where it was', () => {
    const before = placementCut(job);
    liveWorkZero.value = at(0, 0, 0);
    const after = placementCut(job);
    expect(after.zero).toEqual(before.zero);
    expect(after.margins!.left - before.margins!.left).toBeCloseTo(-before.zero.x);
    expect(after.margins!.front - before.margins!.front).toBeCloseTo(-before.zero.y);
  });
});
