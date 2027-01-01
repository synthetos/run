/** The A row of the jog pad (owner, 2027-01-01): only on a machine with an A axis, and off with its reason. */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, describe, expect, it } from 'vitest';
import { machineStore, selectedMachineStore } from '../src/workspace/library.ts';
import { createWorkspaceModel, type LiveActions } from '../src/workspace/model.ts';
import { TC_JOG_A_REASON } from '../src/workspace/toolChangeControls.ts';
import { rotaryJog } from '../src/workspace/views/run/jogRotary.tsx';
import { STATIC_HOOKS } from '../src/workspace/views/run/motionHooks.tsx';
import { JogSection } from '../src/workspace/views/RunView.tsx';
import { snap, view } from './runMotionHarness.ts';

const BOARD = 'SIM-EN-0001';
const before = machineStore.value.value;
const selected = selectedMachineStore.value.value;

function choose(axes: Record<string, unknown>, boardId = BOARD) {
  const machine = { id: 'r', name: 'R', templateId: 'custom', drive: 'any', travel: { x: 300, y: 300, z: 80 }, spindle: '', createdAt: '2027-01-01T00:00:00.000Z', boardId, axes };
  machineStore.value.value = [machine as never];
  selectedMachineStore.value.value = 'r';
}

afterEach(() => { selectedMachineStore.value.value = selected; machineStore.value.value = before; });

function row(extra: Record<string, unknown> = {}, aam: number | null = 1) {
  const model = createWorkspaceModel();
  // The page's own list of settings can be older than the mode the session goes by: it never counts here.
  const live = view(snap({ rotaryAvailable: aam === 1 || aam === 3, rotaryMode: aam, ...extra }));
  model.live.value = { ...live, readout: { ...live.readout, settings: { aam: aam === 1 ? 3 : 1 } } };
  model.actions.value = { motion: async () => null } as unknown as LiveActions;
  const html = renderToString(h(JogSection, { model }));
  const group = /<div class="jog-a".*$/.exec(html)?.[0] ?? '';
  const buttons = [...group.matchAll(/<button\b([^>]*)>([^<]*)/g)].map(([, attrs = '', text]) => ({
    text, on: !/\sdisabled/.test(attrs), chosen: attrs.includes('aria-pressed="true"'), title: /title="([^"]*)"/.exec(attrs)?.[1] ?? null,
  }));
  return { html, buttons, titles: [...new Set(buttons.map((b) => b.title))] };
}

describe('the A row', () => {
  it('has A−, four steps with 1° chosen, and A+', () => {
    choose({ a: {} });
    const { buttons } = row();
    expect(buttons.map((b) => b.text)).toEqual(['A−', '0.1°', '1°', '10°', '90°', 'A+']);
    expect(buttons.every((b) => b.on)).toBe(true);
    expect(buttons.filter((b) => b.chosen).map((b) => b.text)).toEqual(['1°']);
    expect([buttons[0]?.title, buttons[1]?.title]).toEqual(['The jog speed counts as degrees per minute.', null]);
  });

  it('is not there on a machine without an A axis', () => {
    choose({});
    expect(row().buttons).toEqual([]);
  });

  it.each([
    ['counted as a length', 3, {}, 'The board counts A as a length. Set A to Standard on the Board page.'],
    ['disabled', 0, {}, 'A is off on the board. Set A to Standard on the Board page.'],
    ['inhibited', 2, {}, 'A is off on the board. Set A to Standard on the Board page.'],
    ['not read yet', null, {}, 'The board has not reported its A axis yet.'],
    ['at a tool change', 1, { base: 'PROGRAM_PAUSED', job: { phase: 'toolChange' } }, TC_JOG_A_REASON],
  ] as const)('is off with its reason when A is %s, and X stays on', (_, aam, extra, reason) => {
    choose({ a: {} });
    const { html, buttons, titles } = row(extra, aam);
    expect(buttons).toHaveLength(6);
    expect(buttons.some((b) => b.on)).toBe(false);
    expect(titles).toEqual([reason]);
    expect(/<button[^>]*aria-label="X\+"[^>]*>/.exec(html)?.[0]).not.toContain('disabled');
  });

  it('is off on another board than the machine was set up with', () => {
    choose({ a: {} }, 'OTHER');
    expect(row().titles).toEqual(['A is set up for a different board.']);
  });

  it('stays in its place, off, without a connection', () => {
    choose({ a: {} });
    const html = renderToString(h(JogSection, { model: null }));
    expect(html).toContain('class="jog-a"');
    expect(html.match(/<button\b(?![^>]*\sdisabled)/)).toBeNull();
  });

  it('a press of A takes the step of A, also while Hold is chosen for X, Y and Z', () => {
    choose({ a: {} });
    const rotary = rotaryJog(STATIC_HOOKS, null);
    expect([rotary.step({ a: 1 }, null), rotary.step({ a: -1 }, 100), rotary.step({ x: 1 }, null), rotary.step({ x: 1 }, 100)]).toEqual([1, 1, null, 100]);
  });
});
