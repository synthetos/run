/**
 * What leads in the question about a move past travel (C41): the zero when it is not the plan's; when the two cannot be
 * compared, homing, or without homing the zero until it is set here. Start anyway never leads in that doubt (WK-3).
 */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { describe, expect, it } from 'vitest';
import type { TravelAsk } from '../src/workspace/run/readyModel.ts';
import { TravelModal } from '../src/workspace/run/TravelModal.tsx';
import { zeroLead } from '../src/workspace/run/zeroLead.ts';
import { snap, type Snapshot } from './runMotionHarness.ts';

const CUTS = { systems: ['G54'], known: true } as const;
const OFFSET = { x: -10, y: -20, z: -30 };
const board = (coor: number, zeroed: boolean): Snapshot => snap({
  live: { ...snap().live, coor, pos: { x: 0, y: 0, z: 0 }, mpo: OFFSET },
  values: { ofs: { value: OFFSET, status: 0, at: 1 }, g54:{ value: OFFSET, status: 0, at: 1 }, g92: { value: { x: 0, y: 0, z: 0 }, status: 0, at: 1 } },
  notices: { ...snap().notices, workZeros: zeroed ? { 1: OFFSET } : {} },
});
const DIFFERS = { state: 'differs', comparable: true, hasPlan: true } as const;
const NO_COMPARE = { state: 'differs', comparable: false, hasPlan: true } as const;
const NO_PLAN = { state: 'differs', comparable: true, hasPlan: false } as const;

describe('zeroLead', () => {
  it.each([
    { label: 'not the plan’s', zero: DIFFERS, homeable: true, zeroed: true, lead: { zeroFirst: true, compared: true } },
    { label: 'the plan’s', zero: { ...DIFFERS, state: 'match' } as const, homeable: true, zeroed: true, lead: { zeroFirst: false, compared: true } },
    { label: 'no comparison, homing', zero: NO_COMPARE, homeable: true, zeroed: false, lead: { zeroFirst: false, compared: false } },
    { label: 'no plan, homing', zero: NO_PLAN, homeable: true, zeroed: false, lead: { zeroFirst: false, compared: false } },
    { label: 'no comparison, no homing, zero still to set', zero: NO_COMPARE, homeable: false, zeroed: false, lead: { zeroFirst: true, compared: false } },
    { label: 'no comparison, no homing, zeroed here', zero: NO_COMPARE, homeable: false, zeroed: true, lead: { zeroFirst: false, compared: false } },
  ])('$label', ({ zero, homeable, zeroed, lead }) => {
    expect(zeroLead(board(1, zeroed), CUTS, { zero, homeable })).toEqual({ ...lead, select: null });
  });

  it.each([
    { label: 'board in G54, zeroed; G55 is not', coor: 1, zeroed: [1], leads: true },
    { label: 'board in G55, not zeroed; G54 is', coor: 2, zeroed: [1], leads: true },
    { label: 'board in G56, nothing zeroed', coor: 3, zeroed: [], leads: true },
    { label: 'board in G56, which the file does not use, and only that is zeroed', coor: 3, zeroed: [3], leads: true },
    { label: 'board in G54, both zeroed', coor: 1, zeroed: [1, 2], leads: false },
    { label: 'board in G56, both zeroed', coor: 3, zeroed: [1, 2], leads: false },
  ])('a file in G54 and G55, no homing: $label (WK-3a)', ({ coor, zeroed, leads }) => {
    const read = { value: OFFSET, status: 0, at: 1 };
    const s = board(coor, false);
    const both = { ...s, values: { ...s.values, g55: read, g56: read }, notices: { ...s.notices, workZeros: Object.fromEntries(zeroed.map((n) => [n, OFFSET])) } } as unknown as Snapshot;
    const cuts = { systems: ['G54', 'G55'], known: true } as const;
    expect(zeroLead(both, cuts, { zero: NO_COMPARE, homeable: false })).toEqual({ zeroFirst: leads, select: null, compared: false });
    expect(zeroLead(both, cuts, { zero: NO_COMPARE, homeable: true }).zeroFirst).toBe(false);
  });

  it('the file’s system still comes first, compared or not', () => {
    expect(zeroLead(board(2, false), CUTS, { zero: NO_COMPARE, homeable: true })).toEqual({ zeroFirst: true, select: 'G54', compared: false });
  });
});

describe('the travel question when the zeros cannot be compared', () => {
  const PAST = { kind: 'past', axis: 'Y', line: 34, reach: -1.6, limit: 0, unit: 'mm', more: 0, text: 'line 34', homeable: true, compared: false } as const;
  const nothing = () => undefined;
  const html = (ask: TravelAsk, home: boolean) => renderToString(h(TravelModal, { ask, ...(home ? { onHome: nothing } : {}), onZero: nothing, onStart: nothing, onCancel: nothing }));
  const primary = (s: string) => [...s.matchAll(/class="small primary" data-action="([^"]+)"/g)].map((m) => m[1]);

  it('Home leads, and nothing is said about the plan', () => {
    const shown = html({ ...PAST, zeroFirst: false }, true);
    expect(primary(shown)).toEqual(['travel-home']);
    expect(shown).not.toContain('planned');
    expect(shown).toContain('Start anyway');
  });

  it('without homing no button leads once the zero is set', () => {
    expect(primary(html({ ...PAST, homeable: false, zeroFirst: false }, false))).toEqual([]);
  });

  it('a zero still to set leads, without the sentence about the plan', () => {
    const shown = html({ ...PAST, homeable: false, zeroFirst: true }, false);
    expect(primary(shown)).toEqual(['travel-zero']);
    expect(shown).not.toContain('planned');
  });
});
