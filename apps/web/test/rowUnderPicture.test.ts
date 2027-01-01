/**
 * The row under the picture (owner, 2026-12-31): Play, the line slider and the colour keys at idle; the job's colour
 * key instead while a job owns the machine. Play preview's notice is in the row for the whole session (OD-25).
 */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { signal } from '@preact/signals';
import { describe, expect, it } from 'vitest';
import type { PreviewParts } from '../src/preview/PreviewPanel.tsx';
import { PLAY_NOTICE } from '../src/preview/PlayControls.tsx';
import { RowUnderPicture } from '../src/preview/RowUnderPicture.tsx';
import type { SceneKeyProps } from '../src/preview/SceneKey.ts';
import type { ToolColorView } from '../src/preview/useToolColors.ts';

const play = (active: boolean) => ({ available: true, active, playing: active, speed: 1, reducedMotion: false }) as unknown as PreviewParts['play'];
const state = { status: 'idle', scrub: 0 } as unknown as PreviewParts['state'];
const carve = (failed: string | null = null) => ({ cell: 0.25, top: 0, uncarved: [], status: signal({ through: 4, done: true, lowest: -1, failed, below: null }) });
const tools = (n: number): ToolColorView => ({
  entries: Array.from({ length: n }, (_, i) => ({ slot: i + 1, number: i + 1, known: true, label: `T${String(i + 1)} · 3 mm end mill` })),
  palette: [], focus: null, setFocus: () => undefined, colors: null,
}) as unknown as ToolColorView;

function row(key: SceneKeyProps | null, active = false): string {
  return renderToString(h(RowUnderPicture, { play: play(active), state, result: null, actions: {}, sceneKey: key }));
}

describe('RowUnderPicture', () => {
  it('has the slider and the line at idle', () => {
    const html = row({ scene: null });
    expect(html).toContain('data-preview="scrubber"');
    expect(html).toContain('data-preview="scrub-line"');
    expect(html).not.toContain('planner-legend');
  });

  it('has the job key instead of the slider and the line while a job owns the machine', () => {
    const html = row({ scene: null, planner: true, carve: carve('boom'), tools: tools(3) });
    expect(html).toContain('class="timeline has-key"');
    for (const word of ['Done', 'Executing', 'In the planner', 'Waiting for the board', 'Not sent']) expect(html).toContain(`>${word}<`);
    expect(html).not.toMatch(/scrubber|scrub-line|tool-legend"|play-toggle/);
    expect(html).toContain('data-scene="carve"');
  });

  it('keeps the slider when there is no drawing to explain', () => {
    expect(row(null)).toContain('data-preview="scrubber"');
  });

  it('has the Play notice whole in the row, in place of the colour keys', () => {
    const html = row({ scene: null, carve: carve() }, true);
    expect(html).toContain(PLAY_NOTICE);
    expect(html).toContain('data-action="play-stop"');
    expect(html).not.toContain('carve-legend');
  });

  it('names a tool in full for screen readers and on hover, by its number in the row', () => {
    const html = row({ scene: null, tools: tools(2), carve: carve() });
    expect(html).toContain('>T1<');
    expect(html).toContain('aria-label="T1 · 3 mm end mill"');
    expect(html).toContain('title="T1 · 3 mm end mill. Show only this tool"');
    expect(html).toContain('data-carve-legend="cut"');
  });

  it('with many tools, the row lists five and counts the rest by name', () => {
    const html = row({ scene: null, tools: tools(7), carve: carve() });
    expect(html).toContain('>T5<');
    expect(html).not.toContain('>T6<');
    expect(html).toContain('title="T6 · 3 mm end mill, T7 · 3 mm end mill"');
    expect(html).toContain('>+2<');
    expect(html).not.toContain('data-carve-legend');
  });

  it('says a stopped carve at idle', () => {
    expect(row({ scene: null, carve: carve('boom') })).toContain('>Carving stopped<');
  });
});
