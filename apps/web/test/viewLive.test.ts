/**
 * The 3D view during a job (owner, 2026-11-10): the lines' looks by planner state with their legend, the
 * "Planner starved" note under the feed override, and the spindle spinning the bit the way the board reports it.
 * Read only: all of it comes from what the board already reports.
 */
import { describe, expect, it } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { spinDirection } from '../src/preview/spinDirection.ts';
import { PlannerLegend } from '../src/preview/PlannerLegend.tsx';
import { slowFeed } from '../src/workspace/views/overrideNote.ts';
import { SceneKey } from '../src/preview/SceneKey.ts';

describe('spinDirection', () => {
  it('turns the way the board reports, and not at all when off or when the direction is not reported', () => {
    expect(spinDirection({ spe: 1, spc: 1 })).toBe(1);
    expect(spinDirection({ spe: 1, spc: 2 })).toBe(-1);
    expect(spinDirection({ spc: 1 })).toBe(1);
    expect(spinDirection({ spc: 2 })).toBe(-1);
    expect(spinDirection({ spe: 1, spd: 0 })).toBe(1);
    expect(spinDirection({ spe: 1, spd: 1 })).toBe(-1);
    expect(spinDirection({ spe: 0, spc: 1 })).toBe(0);
    expect(spinDirection({ spc: 0, spd: 0 })).toBe(0);
    expect(spinDirection({ spe: 1 })).toBe(0);
    expect(spinDirection(null)).toBe(0);
  });
});

describe('the planner legend and the slow-feed note', () => {
  it('explains all five stages on hover in the job key', () => {
    const html = renderToString(h(SceneKey, { scene: null, planner: true }));
    for (const [kind, words] of [
      ['done', 'passed this line'], ['exec', 'current line'], ['planner', 'queued'],
      ['waiting', 'acknowledged'], ['unsent', 'yet to send'],
    ] as const) {
      const entry = html.split(`data-planner-legend="${kind}"`)[1]?.split('>')[0];
      expect(entry).toContain('title="');
      expect(entry).toContain(words);
    }
  });

  it('names each state, drawn by strength and pattern', () => {
    const html = renderToString(h(PlannerLegend, null));
    for (const t of ['Done', 'Executing', 'In the planner', 'Waiting for the board', 'Not sent']) expect(html).toContain(`>${t}<`);
    expect(html).toContain('stroke-dasharray');
    // In the key only while a job runs.
    expect(renderToString(h(SceneKey, { scene: null, planner: true }))).toContain('data-scene="planner-legend"');
    expect(renderToString(h(SceneKey, { scene: null }))).not.toContain('planner-legend');
  });

  it('says "Planner starved" only when it lasted, and the firmware\'s own cause wins, only while running', () => {
    const limited = { move: null, last: { c: [1, 2, 3, 4, 5, 6, 7] } } as never;
    expect(slowFeed({ phase: 'running', feedLimit: null }, true)).toBe('Planner starved');
    expect(slowFeed({ phase: 'running', feedLimit: null }, false)).toBeNull();
    expect(slowFeed({ phase: 'running', feedLimit: { move: { g: 2 } } as never }, true)).toBe("Run didn't send lines fast enough");
    expect(slowFeed({ phase: 'paused', feedLimit: { move: { g: 2 } } as never }, false)).toBeNull();
    expect(slowFeed({ phase: 'running', feedLimit: limited }, false)).toBeNull();
    expect(slowFeed(null, false)).toBeNull();
  });
});
