import { expect, it } from 'vitest';
import { SEED_JOB, reviseJob, withSetup } from '../src/workspace/jobModel.ts';
import { stockCorner } from '../src/workspace/cornerPosition.ts';
import { fillDraftStock } from '../src/workspace/draftStock.ts';

const file = { projectId: null, fileId: null, name: 'part.nc', hash: 'b'.repeat(64), size: 20 };
const stated = { line: 3, width: 40, depth: 50, thickness: 9 };
const fresh = reviseJob({ ...SEED_JOB, setup: { ...SEED_JOB.setup, fixture: null } }, { file });

it('uses a metric stock header once on a fresh draft and keeps the bed corner, fixture and datum', () => {
  const filled = fillDraftStock(fresh, stated);
  expect(filled.setup.stock).toMatchObject({ width: 40, depth: 50, thickness: 9 });
  expect(stockCorner(filled.setup.stock)).toEqual(stockCorner(SEED_JOB.setup.stock));
  expect(filled.setup.fixture).toEqual(fresh.setup.fixture);
  expect(filled.placement).toEqual(fresh.placement);
  expect(fillDraftStock(filled, { ...stated, depth: 100 })).toBe(filled);
});

it('leaves a saved job, existing stock, edits and files without dimensions alone', () => {
  const edited = withSetup(fresh, { stock: { ...fresh.setup.stock, width: 57 } });
  for (const job of [SEED_JOB, { ...fresh, projectId: 'saved' }, edited, { ...edited, revision: 2 },
    withSetup(edited, { stock: SEED_JOB.setup.stock }), { ...fresh, setup: { ...fresh.setup, fixture: SEED_JOB.setup.fixture } }]) {
    expect(fillDraftStock(job, stated)).toBe(job);
  }
  expect(fillDraftStock(fresh, null)).toBe(fresh);
});

it('fills the first file after a machine alone was chosen, preserving its pinned bed', () => {
  const pinned = reviseJob(fresh, { machine: { id:'router', name:'Router', revision:1 }, setup: { ...fresh.setup, bedFrom:'machine' } });
  const filled = fillDraftStock(pinned, stated);
  expect(filled.setup.stock.width).toBe(40);
  expect(filled.setup.bed).toEqual(pinned.setup.bed);
  expect(filled.machine).toEqual(pinned.machine);
  expect(fillDraftStock(withSetup(pinned, { stock:{ ...pinned.setup.stock, width:80 } }), stated).setup.stock.width).toBe(80);
});
