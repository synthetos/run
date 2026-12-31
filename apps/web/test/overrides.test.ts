import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { signal } from '@preact/signals';
import { expect, it } from 'vitest';
import { initialState, snapshotOf } from '@synthetos/machine';
import { OverrideControls, overrideVisible } from '../src/workspace/views/OverrideControls.tsx';
import { nextOverride, OverridePresses } from '../src/workspace/views/overridePresses.ts';
import type { WorkspaceModel } from '../src/workspace/model.ts';
import { parseJobCommand } from '../src/machine-worker/jobRpc.ts';
const base = snapshotOf(initialState());
function snapshot(fb = 450.06) {
  return { ...base, identity: { id: 'test', hv: 8, fb }, classification: { dialectId: 'tinyg-en' } as NonNullable<typeof base.classification>, job: { phase: 'running', stopping: false } as NonNullable<typeof base.job> };
}
function html(permitted: boolean, capped: boolean, fb = 450.06) {
  const reading = { requested: 120, effective: 110, permitted, capped };
  const model = { live: signal({ message: { snapshot: { ...snapshot(fb), overrides: { feed: reading, spindle: reading, busy: false, error: null } } } }), actions: signal({ job: async () => null }) } as unknown as WorkspaceModel;
  return renderToString(h(OverrideControls, { model }));
}
it('hides older firmware and no-job states, and shows confirmed request/effect and program/speed limits', () => {
  expect(overrideVisible(null)).toBe(false);
  expect(overrideVisible(base)).toBe(false);
  expect(html(true, false, 450.05)).toBe('');
  expect(overrideVisible({ ...snapshot(), job: { ...snapshot().job!, phase: 'draining' } })).toBe(true);
  expect(html(true, true)).toContain('held at a speed limit');
  expect(html(false, false)).toContain('locked by the program');
  expect(html(false, false)).toMatch(/disabled/);
  expect(html(true, false)).toContain('120% requested · 110% in effect');
  expect(html(true, false)).not.toContain('Rapid');
});
// Bench 201, 2026-12-31 (P1-5): two +10% in one moment counted as one, and so did four −10%.
it('counts every quick press, from the newest value asked for', () => {
  const row = (requested: number) => ({ requested, effective: requested, permitted: true, capped: false });
  const view = (feed: number, busy: boolean, error: string | null = null) => ({ feed: row(feed), spindle: row(100), standing: { feed, spindle: 100 }, busy, error });
  const p = new OverridePresses();
  expect([p.press('feed', 10, view(100, false), 0), p.press('feed', 10, view(100, false), 1), p.press('feed', 10, view(100, true), 150)]).toEqual([110, 120, 130]);
  expect(p.press('spindle', -10, view(100, true), 151)).toBe(90);
  // Answered, but not read back yet.
  expect(p.press('feed', -10, view(110, false), 300)).toBe(120);
  expect(p.press('feed', null, view(120, false), 400)).toBe(100);
  // Later the board's own value counts, also after a refusal.
  expect(p.press('feed', 10, view(140, false), 5000)).toBe(150);
  p.refused('feed');
  expect(p.press('feed', 10, view(120, false), 5001)).toBe(130);
  expect(p.press('feed', 10, view(120, false, 'refused'), 5002)).toBe(130);
});
it('keeps the buttons usable while an override is in flight', () => {
  const reading = { requested: 120, effective: 110, permitted: true, capped: false };
  const model = { live: signal({ message: { snapshot: { ...snapshot(), overrides: { feed: reading, spindle: reading, busy: true, error: null } } } }), actions: signal({ job: async () => null }) } as unknown as WorkspaceModel;
  expect(renderToString(h(OverrideControls, { model }))).not.toMatch(/disabled/);
});
it('clamps both control directions and strictly validates the RPC', () => {
  expect(nextOverride(10, -10)).toBe(10); expect(nextOverride(150, 10)).toBe(150);
  expect(nextOverride(100, 10)).toBe(110);
  for (const channel of ['feed', 'spindle']) {
    for (let percent = 10; percent <= 150; percent += 10) expect(parseJobCommand({ op: 'override', channel, percent })).toEqual({ op: 'override', channel, percent });
    for (const percent of [0, 160, 115, NaN, Infinity, '120']) expect(parseJobCommand({ op: 'override', channel, percent })).toBeNull();
  }
  expect(parseJobCommand({ op: 'override', channel: 'rapid', percent: 100 })).toBeNull();
  expect(parseJobCommand({ op: 'override', channel: 'feed', percent: 100, extra: true })).toBeNull();
});

it.each([[299.998, 'mm', '300 mm/min'], [300, 'mm', '300 mm/min'], [1.25, 'in', '1 in/min'], [undefined, 'mm', 'Unknown']] as const)(
  'distinguishes the requested override from reported velocity %s', (vel, units, expected) => {
    const feed = { requested: 150, effective: 150, permitted: true, capped: false };
    const s = { ...snapshot(), live: { ...base.live, vel, feed: 300 }, overrides: { feed, busy: false, error: null } };
    const model = { live: signal({ message: { snapshot: s, dro: { units } } }), actions: signal({ job: async () => null }) } as unknown as WorkspaceModel;
    const text = renderToString(h(OverrideControls, { model }));
    expect(text).toContain('150% requested · Feed ' + expected);
    expect(text).not.toContain('150% in effect');
    expect(text).not.toContain('held at a speed limit');
  });
