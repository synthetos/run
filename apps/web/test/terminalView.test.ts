import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { initialState, snapshotOf } from '@synthetos/machine';
import type { WorkspaceModel } from '../src/workspace/model.ts';
import { FIRST_MOVE_NOTICE } from '../src/terminal/format.ts';
import { TerminalView, resetFirstMoveNotice } from '../src/terminal/TerminalView.ts';
import { TerminalAsk } from '../src/terminal/TerminalAsk.ts';
import { byAttr, one, rootUntil, text, type El } from './tree.ts';

const host = { childNodes: [] } as unknown as HTMLElement;
afterEach(async () => {
  await act(() => { render(null, host); });
  vi.unstubAllGlobals();
  resetFirstMoveNotice();
});

async function mount() {
  vi.stubGlobal('requestAnimationFrame', vi.fn());
  vi.stubGlobal('localStorage', undefined);
  const motion = vi.fn(async () => 'Refused by test session.');
  const snapshot = snapshotOf({ ...initialState(), base: 'CONNECTED_UNKNOWN' });
  const model = { live: { value: { message: { snapshot } } }, actions: { value: { motion } } } as unknown as WorkspaceModel;
  const stops = { onPause: vi.fn(), onStopJob: vi.fn() };
  let tree: El;
  function Probe() {
    tree = rootUntil(h(TerminalView, { model, stops, advanced: false }), [TerminalAsk]);
    return null;
  }
  await act(() => { render(h(Probe, {}), host); });
  const input = () => one(tree, byAttr('data-terminal', 'input')).props;
  const event = (name: string, data: object) => act(() => {
    (input()[name] as (event: object) => void)({ preventDefault: vi.fn(), ...data });
  });
  const type = (value: string) => event('onInput', { currentTarget: { value } });
  const key = (key: string, ctrlKey = false) => event('onKeyDown', { key, ctrlKey });
  return { motion, stops, input, type, key, event, output: () => text(tree), ask: () => one(tree, e => e.tag === 'TerminalAsk').props };
}

it('routes realtime keys through the stop hooks only on submit and restores history without resending', async () => {
  const t = await mount();
  await t.type('!');
  expect(t.output()).toContain('Presses Pause');
  expect(t.stops.onPause).not.toHaveBeenCalled();
  await t.key('Enter');
  await t.type('%');
  await t.key('Enter');
  await t.key('r', true);
  await t.type('!');
  await t.key('Enter');
  expect(t.input()['value']).toBe('!');
  expect(t.stops.onPause).toHaveBeenCalledTimes(1);
  expect(t.stops.onStopJob).toHaveBeenCalledTimes(1);
  expect(t.motion).not.toHaveBeenCalled();
});

it('offers pasted lines as a job and keeps spindle start behind C24', async () => {
  const t = await mount();
  await t.event('onPaste', { clipboardData: { getData: () => 'G0 X1\nG0 X2' } });
  expect(t.output()).toContain('Open as a job');
  await t.type('M3 S1000');
  await t.key('Enter');
  expect(t.ask()['ask']).toMatchObject({ kind: 'button', command: { confirm: 'C24' } });
  await act(() => { (t.ask()['onResult'] as (answer: object) => void)({ kind: 'cancel' }); });
  expect(t.output()).toContain('Cancelled. Nothing was sent.');
  expect(t.motion).not.toHaveBeenCalled();
});

it('warns once and reports worker refusals without retrying a typed move', async () => {
  const t = await mount();
  for (const line of ['G0 X1', 'G0 X2']) {
    await t.type(line);
    await t.key('Enter');
    expect(t.motion).toHaveBeenLastCalledWith({ op: 'typedMove', line, travel: null, lowZ: null });
  }
  expect(t.motion).toHaveBeenCalledTimes(2);
  expect(t.output().split(FIRST_MOVE_NOTICE)).toHaveLength(2);
  expect(t.output()).toContain('Refused by test session.');
});

it('cycles completions and takes the chosen word without sending', async () => {
  const t = await mount();
  await t.type('g2');
  await t.key('Tab');
  expect(t.input()['aria-expanded']).toBe('true');
  await t.key('ArrowDown');
  await t.key('Tab');
  expect(t.input()['value']).toBe('G20');
  expect(t.input()['aria-expanded']).toBe('false');
  expect(t.motion).not.toHaveBeenCalled();
});
