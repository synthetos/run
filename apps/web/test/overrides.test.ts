import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { signal } from '@preact/signals';
import { expect, it } from 'vitest';
import { initialState, snapshotOf } from '@synthetos/machine';
import { OverrideControls, overrideVisible } from '../src/workspace/views/OverrideControls.tsx';
import { overrideNote } from '../src/workspace/views/overrideNote.ts';
import { PanelShell } from '../src/workspace/views/run/PanelShell.tsx';
import { uiLevel } from '../src/workspace/jobWorkflow.ts';
import { nextOverride, OverridePresses } from '../src/workspace/views/overridePresses.ts';
import type { WorkspaceModel } from '../src/workspace/model.ts';
import { parseJobCommand } from '../src/machine-worker/jobRpc.ts';
const base = snapshotOf(initialState());
function snapshot(fb = 450.06) {
  return { ...base, identity: { id: 'test', hv: 8, fb }, classification: { dialectId: 'tinyg-en' } as NonNullable<typeof base.classification>, job: { phase: 'running', stopping: false } as NonNullable<typeof base.job> };
}
const SETTINGS = { p1csl: 500, p1csh: 12000, p1wsl: 500, p1wsh: 9000 };
interface Shown { permitted?: boolean; capped?: boolean; fb?: number; sps?: number; spc?: number; phase?: string; stopping?: boolean; overlays?: string[]; error?: string | null; read?: boolean }
function model(o: Shown = {}): WorkspaceModel {
  const reading = { requested: o.read === false ? null : 120, effective: 110, permitted: o.permitted ?? true, capped: o.capped ?? false };
  const s = snapshot(o.fb);
  const shown = { ...s, base: 'IDLE_UNHOMED', overlays: o.overlays ?? [], live: { ...base.live, spe: 1, spc: o.spc ?? 1, ...(o.sps === undefined ? {} : { sps: o.sps }) },
    job: { ...s.job, executing: null, acked: 0, phase: o.phase ?? 'running', stopping: o.stopping ?? false }, overrides: { feed: reading, spindle: reading, busy: false, error: o.error ?? null } };
  return { live: signal({ message: { snapshot: shown }, entry: { step: null }, apply: { kind: 'idle' }, readout: { phase: { kind: 'complete' }, settings: SETTINGS } }), actions: signal({ job: async () => null }) } as unknown as WorkspaceModel;
}
const html = (o: Shown = {}) => renderToString(h(OverrideControls, { model: model(o) }));
/** The two rows' note lines, as text: the feed's, then the spindle's. */
const notes = (o: Shown = {}) => [...html(o).matchAll(/<p class="ov-note"[^>]*>(.*?)<\/p>/g)].map((m) => (m[1] ?? '').replace(/<[^>]+>/g, '|').replace(/\|+/g, '|').replace(/^\||\|$/g, ''));

it('hides older firmware and no-job states, and stays through a pause and its resume', () => {
  expect(overrideVisible(null)).toBe(false);
  expect(overrideVisible(base)).toBe(false);
  expect(html({ fb: 450.05 })).toBe('');
  for (const phase of ['draining', 'pausing', 'paused', 'resuming'] as const) expect(overrideVisible({ ...snapshot(), job: { ...snapshot().job!, phase } }), phase).toBe(true);
  for (const phase of ['done', 'stopped', 'failed'] as const) expect(overrideVisible({ ...snapshot(), job: { ...snapshot().job!, phase } }), phase).toBe(false);
  // The session takes no change while the hold comes or goes: the buttons are off, the rows stay.
  expect(html({ phase: 'pausing' }).match(/disabled/g)).toHaveLength(6);
});
it('a row is its label and the requested percent; no heading, no sentence', () => {
  const text = html();
  expect(text).toMatch(/<strong class="ov-value" aria-live="polite">120%<\/strong>/);
  expect(text).toMatch(/aria-label="Live overrides"/);
  expect(text).not.toMatch(/<h3|requested|Rapid/);
  expect(html({ read: false })).toMatch(/ov-value" aria-live="polite">—</);
});
it('the note line is always there, empty or not', () => {
  expect(notes()).toEqual(['', '']);
  expect(notes({ capped: true, sps: 12000 })).toEqual(['Held at an axis speed limit', 'Held at its highest speed']);
});
it('names the limit that holds the spindle, per direction, and claims none it cannot see', () => {
  const spindle = (o: Shown) => notes({ capped: true, ...o })[1];
  expect(spindle({ sps: 500 })).toBe('Held at its lowest speed');
  expect(spindle({ sps: 9000 })).toBe('held at a speed limit');
  expect(spindle({ sps: 9000, spc: 2 })).toBe('Held at its highest speed');
  expect(spindle({})).toBe('held at a speed limit');
});
it('one reason at a time: the state that turns the buttons off, then the program, the limit, the wait', () => {
  expect(notes({ permitted: false, capped: true })).toEqual(['locked by the program', 'locked by the program']);
  expect(html({ permitted: false }).match(/disabled/g)).toHaveLength(6);
  expect(notes({ read: false })).toEqual(['Waiting for board values', 'Waiting for board values']);
  expect(notes({ stopping: true, capped: true })).toEqual(['Stopping', 'Stopping']);
  expect(notes({ overlays: ['FAULT'], capped: true })).toEqual(['Fault', 'Fault']);
  expect(notes({ overlays: ['LOST'] })).toEqual(['Connection lost', 'Connection lost']);
  expect(notes({ error: 'The board refused it.' })).toEqual(['The board refused it.', '']);
  const capped = { requested: 150, effective: 120, permitted: true, capped: true };
  expect(overrideNote({ blocked: null, refusal: 'Not now.', reading: capped, held: 'Held' })).toBe('Not now.');
  expect(overrideNote({ blocked: 'Fault', refusal: 'Not now.', reading: capped, held: 'Held' })).toBe('Fault');
});
it('the feed note says why the feed is slow, after every other reason, with today\'s explanation on hover', () => {
  const slow = (o: Shown) => renderToString(h(OverrideControls, { model: model(o), starved: true }));
  expect(slow({})).toMatch(/title="The board ran short of lines to plan: it slows down. The job is still running."[^>]*>Planner starved</);
  expect(slow({}).match(/Planner starved/g)).toHaveLength(1);
  expect(slow({ capped: true })).not.toContain('Planner starved');
  expect(slow({ permitted: false })).not.toContain('Planner starved');
});
it('Advanced adds the value in effect', () => {
  uiLevel.set('advanced');
  expect(notes({ capped: true, sps: 12000 })).toEqual(['110% in effect|Held at an axis speed limit', '110% in effect|Held at its highest speed']);
  uiLevel.set('simple');
  expect(html()).not.toContain('in effect');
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

it('sits in the Run card between the part that scrolls and the stop buttons', () => {
  const text = renderToString(h(PanelShell, { active: true, above: h('i', { id: 'rows' }), runFooter: h('b', { id: 'foot' }) }, 'facts'));
  expect(text).toMatch(/facts<\/div><i id="rows"><\/i>/);
});
