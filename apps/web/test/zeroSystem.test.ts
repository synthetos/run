/** In the Zero step no zero goes into another system than the one the open file cuts in (SY-4). */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { jobStep } from '../src/workspace/jobWorkflow.ts';
import { createWorkspaceModel, type LiveActions } from '../src/workspace/model.ts';
import { PositionPanel, ZeroSection } from '../src/workspace/views/RunView.tsx';
import { PanelShell } from '../src/workspace/views/run/PanelShell.tsx';
import { probeSnap } from './probeFixture.ts';
import { snap, view } from './runMotionHarness.ts';

function open(system: string): void {
  const bytes = new TextEncoder().encode(`G21 G90 ${system}\nG0 X0 Y0\nG1 X20 Y10 F600\nM30\n`);
  currentFile.value = { name: 'a.nc', bytes, preview: analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result };
}

/** The Position and Offsets panels of a board in G55. */
function panels(extra: Record<string, unknown> = {}) {
  const model = createWorkspaceModel();
  const s = snap(extra);
  model.live.value = view({ ...s, live: { ...s.live, coor: 2 } }, true, [{ axis: 'x', machine: 0, work: 0 }]);
  model.actions.value = { motion: async () => null } as unknown as LiveActions;
  const html = renderToString(h('div', null, h(PositionPanel, { model }), h(ZeroSection, { model })));
  const zeros = (html.match(/<button[^>]*aria-label="Set [^"]*work zero[^>]*>/g) ?? []);
  expect(zeros.length).toBeGreaterThan(5);
  return { html, off: zeros.filter((b) => /\sdisabled(=|\s|>)/.test(b)), zeros };
}

beforeEach(() => { jobStep.value = 'zero'; open('G54'); });
afterEach(() => { jobStep.value = 'file'; currentFile.value = null; });

it('every zero button is off and says why, the probe gives way, and the blue button leads to G54', () => {
  const { html, off, zeros } = panels();
  expect(off).toEqual(zeros);
  for (const b of zeros) expect(b).toContain('Select G54 first');
  expect(html).toMatch(/<button[^>]*class="primary"[^>]*data-action="zero-select"[^>]*>Select G54 first</);
  expect(html).not.toContain('Probe Z');
});

it('its mouse-over says why, or why it is off for now', () => {
  expect(panels().html).toMatch(/data-action="zero-select"[^>]*title="The file cuts in G54\. The board is in G55\."/);
  const waiting = panels({ connectionReads: 'read' }).html;
  expect(waiting).toMatch(/data-action="zero-select"[^>]*title="Wait a moment\."[^>]*disabled/);
});

it.each([
  ['failed', undefined, true], ['refused', undefined, true], ['done', undefined, false],
  ['failed', true, false], // "Not sent" stands in the open tab already
] as const)('a selection that came back as %s (unsent %s) is said under it: %s', (kind, unsent, said) => {
  const notices = { ...snap().notices, change: { kind, text: 'The words of it.', at: 1, ...(unsent && { unsent }) } };
  const card = (html: string) => html.slice(0, html.indexOf('zero-title'));
  expect(card(panels({ notices }).html).includes('The words of it.')).toBe(said);
  jobStep.value = 'run';
  expect(card(panels({ notices }).html)).not.toContain('The words of it.');
});

it('Next works and is not blue while the system is to be selected first', () => {
  const next = (step: 'zero' | 'check', zeroOpen: boolean) => {
    jobStep.value = step;
    return /<button[^>]*job-step-next[^>]*>/.exec(renderToString(h(PanelShell, { active: false, zeroOpen })))?.[0];
  };
  expect(next('zero', true)).toContain('class="small"');
  expect(next('zero', true)).not.toMatch(/\sdisabled(=|\s|>)/);
  expect(next('zero', false)).toContain('class="small primary"');
  expect(next('check', true)).toContain('class="small primary"');
});

it.each([
  ['the file cuts in the board\'s system', () => open('G55')],
  ['the file names none', () => open('')],
  ['no file is open', () => { currentFile.value = null; }],
  ['another step is shown', () => { jobStep.value = 'run'; }],
])('nothing changes when %s', (_name, set) => {
  set();
  const { html, off } = panels();
  expect(off).toEqual([]);
  expect(html).not.toContain('Select G54 first');
  expect(html).toContain('Probe Z');
});

it('a probe under way, or its plate still on, keeps its own row', () => {
  for (const probeZ of [probeSnap({ step: 'touch', plateOut: true }), probeSnap({ step: 'closed', plateOut: true })]) {
    expect(panels({ probeZ }).html).not.toContain('data-action="zero-select"');
  }
});

it('at a tool change the Z zero stays', () => {
  const tool = { base: 'PROGRAM_PAUSED', job: { phase: 'toolChange', toolChange: { line: 3, tool: 2 } } };
  expect(panels(tool).html).not.toContain('Select G54 first');
});
