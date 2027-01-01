/**
 * At a tool change Z zero goes to the system the file next cuts in (SAFETY H74). When that is not the active one, the
 * Position card, the Offsets tab and the terminal name that system and show the position in it.
 */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { describe, expect, it } from 'vitest';
import { terminalContext } from '../src/terminal/terminalSession.ts';
import { createWorkspaceModel, type LiveActions } from '../src/workspace/model.ts';
import { offsetsView } from '../src/workspace/motion.ts';
import { toolZero, zeroBlocked } from '../src/workspace/toolChangeControls.ts';
import { PositionPanel, ZeroSection } from '../src/workspace/views/RunView.tsx';
import { ToolChangePanel } from '../src/workspace/views/run/ToolChangePanel.tsx';
import { snap, view, type Snapshot } from './runMotionHarness.ts';

const REFUSAL = "The file uses G54 and G55 after this tool change, so Z can't be zeroed here.";
const G54 = { system: 'G54', work: { x: 1, y: 2, z: 5 }, offset: { x: 0, y: 0, z: -10 }, refusal: null };

/** G55 is active, Z reads 15 in it. */
const at = (zero: unknown, phase = 'toolChange'): Snapshot => snap({
  base: 'PROGRAM_PAUSED',
  job: { phase, toolChange: { line: 2, zero } },
  live: { ...snap().live, coor: 2 },
  values: { g55: { value: { x: 0, y: 0, z: -20 }, status: 0, at: 1 }, g92: { value: { x: 0, y: 0, z: 0 }, status: 0, at: 1 } },
});

function shown(panel: typeof PositionPanel | typeof ZeroSection, s: Snapshot): string {
  const model = createWorkspaceModel();
  const live = view(s, true, [{ axis: 'x', work: 1, machine: 1 }, { axis: 'y', work: 2, machine: 2 }, { axis: 'z', work: 15, machine: -5 }]);
  const message = live.message as NonNullable<typeof live.message>;
  model.live.value = { ...live, message: { ...message, dro: { ...message.dro, wcs: { ...message.dro.wcs, code: 'G55' } } } as typeof message };
  model.actions.value = { motion: () => Promise.resolve(null) } as unknown as LiveActions;
  return renderToString(h(panel as typeof PositionPanel, { model }));
}

describe('the system Z zero goes to is not the active one', () => {
  it('the Position card names it and shows the position in it', () => {
    const html = shown(PositionPanel, at(G54));
    expect(html).toContain('G54');
    expect(html).not.toContain('G55');
    expect(html).toContain('5.000');
    expect(html).not.toContain('15.000');
  });

  it('until the offsets are read the card shows no number, never the one of the other system', () => {
    const html = shown(PositionPanel, at({ ...G54, work: null, offset: null }));
    expect(html).toContain('G54');
    expect(html).not.toContain('15.000');
  });

  it('the Offsets tab too', () => {
    const html = shown(ZeroSection, at(G54));
    expect(html).toMatch(/data-offsets="system"[^>]*>G54</);
    expect(html).toContain('Zero sets the G54 offset');
    expect(html).not.toContain('15.000');
    expect(offsetsView(view(at(G54)))).toMatchObject({ system: 'G54', saved: { z: -10 }, total: null });
  });

  it('a zero typed in the terminal goes the same way', () => {
    expect(terminalContext(at(G54)).activeSystem).toBe(1);
  });
});

describe('otherwise the active system stays', () => {
  it.each([{ label: 'zero goes to the active one', s: at(null) }, { label: 'the job goes on', s: at(G54, 'running') }])('$label', ({ s }) => {
    expect(toolZero(s)).toBeNull();
    expect(offsetsView(view(s)).system).toBe('G55');
    expect(terminalContext(s).activeSystem).toBe(2);
    expect(shown(PositionPanel, s)).toContain('15.000');
  });
});

it('once Z is zeroed here its button is no longer the blue one, and the step is ticked (WK-8)', () => {
  const blue = (zeroed?: true) => {
    const s = at(null);
    const job = { ...s.job, toolChange: { ...s.job?.toolChange, ...(zeroed && { zeroed }) } };
    return /class="[^"]*primary[^"]*"[^>]*aria-label="Set Z work zero here"/.test(shown(PositionPanel, { ...s, job } as Snapshot));
  };
  expect([blue(), blue(true)]).toEqual([true, false]);
  const steps = (zeroed: boolean) => renderToString(h(ToolChangePanel, { tool: 2, facts: undefined, advanced: false, zeroOff: null, zeroed }));
  expect(steps(true)).toMatch(/data-done="true"[^>]*>Zero Z: press Zero on the Z row\.<svg/);
  expect(steps(false)).not.toContain('<svg');
});

it.each([
  { label: 'more than one system', refusal: REFUSAL },
  { label: 'the file sets Z itself', refusal: "The file sets Z itself after this tool change (G43.1, line 20), so Z can't be zeroed here." },
])('$label: the Z zero button is off and says why; the card stays as it is', ({ refusal }) => {
  const s = at({ system: null, work: null, offset: null, refusal });
  expect(zeroBlocked(s, ['z'])).toBe(refusal);
  expect(toolZero(s)).toBeNull();
  expect(shown(PositionPanel, s)).toContain(refusal);
});
