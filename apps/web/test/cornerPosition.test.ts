/** Stock and fixture positions are entered and shown as the footprint's front-left corner; the stored position stays the centre. */
import { describe, expect, it } from 'vitest';
import { SEED_JOB } from '../src/workspace/jobModel.ts';
import { sampleFixture } from '../src/workspace/library.ts';
import { fixtureCorner, fixtureWithCorner, replaceFixtureKeepingCorner, stockCorner, stockWithCorner, stockWithPatch } from '../src/workspace/cornerPosition.ts';

const board = { ...SEED_JOB.setup.stock, shape: 'block' as const, width: 180, depth: 200, position: { x: 95, y: 105 } };

describe('stock corner entry', () => {
  it('reads the corner as centre minus half the size', () => {
    expect(stockCorner(board)).toEqual({ x: 5, y: 5 });
  });
  it('typing 5, 5 for a 180 x 200 board puts the centre at 95, 105', () => {
    const moved = stockWithCorner({ ...board, position: { x: 0, y: 0 } }, { x: 5, y: 5 });
    expect(moved.position).toEqual({ x: 95, y: 105 });
  });
  it('one axis changes without touching the other', () => {
    expect(stockWithCorner(board, { x: 20 }).position).toEqual({ x: 110, y: 105 });
    expect(stockWithCorner(board, { y: 0 }).position).toEqual({ x: 95, y: 100 });
  });
  it('round stock uses its bounding square', () => {
    const round = { ...board, shape: 'round' as const, diameter: 50, position: { x: 30, y: 40 } };
    expect(stockCorner(round)).toEqual({ x: 5, y: 15 });
    expect(stockWithCorner(round, { x: 0, y: 0 }).position).toEqual({ x: 25, y: 25 });
  });
});

describe('resize keeps the corner', () => {
  it('a wider, deeper board keeps its corner and the centre moves', () => {
    const next = stockWithPatch(board, { width: 300, depth: 100 });
    expect(stockCorner(next)).toEqual({ x: 5, y: 5 });
    expect(next.position).toEqual({ x: 155, y: 55 });
  });
  it('a diameter change keeps the corner', () => {
    const round = { ...board, shape: 'round' as const, diameter: 50, position: { x: 30, y: 40 } };
    const next = stockWithPatch(round, { diameter: 80 });
    expect(stockCorner(next)).toEqual({ x: 5, y: 15 });
    expect(next.position).toEqual({ x: 45, y: 55 });
  });
  it('an explicit position in the patch wins', () => {
    expect(stockWithPatch(board, { position: { x: 1, y: 2 } }).position).toEqual({ x: 1, y: 2 });
  });
  it('a patch without size leaves the position alone', () => {
    expect(stockWithPatch(board, { thickness: 3 }).position).toEqual({ x: 95, y: 105 });
  });
});

describe('fixture corner', () => {
  const fx = sampleFixture();
  const w = Math.max(...fx.outline.map((p) => p[0]));
  const d = Math.max(...fx.outline.map((p) => p[1]));
  it('reads and sets the corner of the outline bounding box', () => {
    const at = { ...fx, position: { x: 160, y: 120 } };
    expect(fixtureCorner(at)).toEqual({ x: 160 - w / 2, y: 120 - d / 2 });
    expect(fixtureWithCorner(at, { x: 0, y: 0 }).position).toEqual({ x: w / 2, y: d / 2 });
  });
  it('replacing the outline keeps the corner', () => {
    const at = fixtureWithCorner(fx, { x: 10, y: 20 });
    const next = replaceFixtureKeepingCorner(at, { ...at, outline: [[0, 0], [100, 0], [100, 60], [0, 60]], holes: [] });
    expect(fixtureCorner(next)).toEqual({ x: 10, y: 20 });
    expect(next.position).toEqual({ x: 60, y: 50 });
  });
});
