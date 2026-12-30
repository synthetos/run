import { ChoiceModal } from '../src/workspace/run/ChoiceModal.ts';
import { h, render } from 'preact';
import { useState } from 'preact/hooks';
import { act } from 'preact/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { initialState, snapshotOf } from '@synthetos/machine';
import type { WorkspaceModel } from '../src/workspace/model.ts';
import { FIRST_MOVE_NOTICE } from '../src/terminal/format.ts';
import { TerminalView, resetFirstMoveNotice } from '../src/terminal/TerminalView.ts';
import { TerminalAsk } from '../src/terminal/TerminalAsk.ts';
import { all, byAttr, one, rootUntil, text, type El } from './tree.ts';

const host = { childNodes: [] } as unknown as HTMLElement;
afterEach(async () => {
  await act(() => { render(null, host); });
  vi.unstubAllGlobals();
  resetFirstMoveNotice();
});

it('explains the streaming restriction instead of suggesting moves', async () => {
  const terminal = await mount(true);
  expect(terminal.output()).toContain('A job is streaming');
  expect(terminal.input()['placeholder']).not.toContain('g0 x10');
});

async function mount(streaming = false) {
  vi.stubGlobal('requestAnimationFrame', vi.fn());
  vi.stubGlobal('localStorage', undefined);
  const motion = vi.fn(async (): Promise<string | null> => 'Refused by test session.');
  const snapshot = snapshotOf({ ...initialState(), base: streaming ? 'RUNNING' : 'CONNECTED_UNKNOWN' });
  const message = { snapshot };
  const model = { live: { value: { message, readout: { settings: {} } } }, actions: { value: { motion } } } as unknown as WorkspaceModel;
  const stops = { onPause: vi.fn(), onStopJob: vi.fn() };
  let tree: El;
  let refresh: () => void;
  function Probe() {
    const [, setVersion] = useState(0);
    refresh = () => setVersion(v => v + 1);
    tree = rootUntil(h(TerminalView, { model, stops }), [TerminalAsk]);
    return null;
  }
  const update = async (notices: Partial<typeof snapshot.notices>, connected = true) => {
    message.snapshot = { ...(connected ? snapshot : snapshotOf(initialState())), notices: { ...snapshot.notices, ...notices } };
    await act(() => refresh());
  };
  await act(() => { render(h(Probe, {}), host); });
  const entries = () => all(tree, byAttr('data-terminal-entry')).map(e => ({
    kind: e.props['data-terminal-entry'],
    line: text(one(e, byAttr('class', 'term-text'))),
  }));
  const send = () => one(tree, byAttr('data-action', 'terminal-send')).props;
  const submit = (value = input()['value']) => act(async () => {
    const currentTarget = { querySelector: () => ({ value }) };
    (one(tree, e => e.tag === 'form').props['onSubmit'] as (e: object) => void)({ preventDefault: vi.fn(), currentTarget });
  });
  const showStatus = () => act(async () => {
    (one(tree, byAttr('data-terminal-filter', 'status')).props['onChange'] as (e: object) => void)({ currentTarget: { checked: true } });
  });
  const input = () => one(tree, byAttr('data-terminal', 'input')).props;
  const event = (name: string, data: object) => act(async () => {
    (input()[name] as (event: object) => void)({ preventDefault: vi.fn(), ...data });
  });
  const type = (value: string) => event('onInput', { currentTarget: { value } });
  const key = (key: string, ctrlKey = false) => event('onKeyDown', { key, ctrlKey, currentTarget: input() });
  return { motion, update, entries, send, submit, showStatus, stops, input, type, key, event, output: () => text(tree), ask: () => one(tree, e => e.tag === 'TerminalAsk').props };
}

it('takes the current field value even when the previous draft has not rerendered', async () => {
  const t = await mount();
  await t.type('M8');
  await t.submit('M9');
  await t.type('M8');
  await t.event('onKeyDown', { key: 'Enter', currentTarget: { value: 'M5' } });
  expect(t.entries().filter(e => e.kind === 'sent').map(e => e.line)).toEqual(['M9', 'M5']);
});

it('leaving search with either history arrow first takes the visible match without sending', async () => {
  const t = await mount();
  await t.type('M9');
  await t.key('Enter');
  await t.type('M5');
  await t.key('Enter');
  for (const arrow of ['ArrowUp', 'ArrowDown']) {
    await t.type('M8');
    await t.key('r', true);
    await t.type('9');
    await t.key(arrow);
    expect(t.input()['value']).toBe('M9');
  }
  expect(t.motion).toHaveBeenCalledTimes(2);
});

it('Down at the end keeps a replacement draft', async () => {
  const t = await mount();
  await t.type('M9');
  await t.key('Enter');
  await t.type('G1 X23 F100');
  await t.key('ArrowUp');
  await t.key('ArrowDown');
  expect(t.input()['value']).toBe('G1 X23 F100');
  await t.type('M5');
  await t.key('ArrowDown');
  expect(t.input()['value']).toBe('M5');
});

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

it('enables Send only for a connected nonempty line and echoes it before a refusal', async () => {
  const t = await mount();
  expect(t.send()['disabled']).toBe(true);
  await t.type('G0 X1');
  expect(t.send()['disabled']).toBe(false);
  await t.submit();
  expect(t.motion).toHaveBeenCalledTimes(1);
  expect(t.entries().filter(e => e.kind !== 'note')).toEqual([
    { kind: 'sent', line: 'G0 X1' },
    { kind: 'error', line: '✕ Refused by test session.' },
  ]);
  await t.type('G0 X2');
  await t.update({}, false);
  expect(t.input()['value']).toBe('G0 X2');
  expect(t.send()['disabled']).toBe(true);
});

async function pendingMove() {
  const t = await mount();
  t.motion.mockResolvedValue(null);
  await t.type('G0 X1');
  await t.key('Enter');
  expect(t.motion).toHaveBeenCalledTimes(1);
  expect(t.ask()['ask']).toBeNull();
  return t;
}

it('asks about travel only after a matching typed outcome arrives', async () => {
  const t = await pendingMove();
  const travel = { kind: 'outside', line: 1, text: 'Past X travel.',
    past: { axis: 'X', reach: 160, limit: 150, unit: 'mm', more: 0 } } as const;
  const outcome = { kind: 'confirm', line: 'G0 X1', text: travel.text, at: 1, travel } as const;
  await t.update({ typed: { ...outcome, line: 'G0 X2' } });
  expect(t.ask()['ask']).toBeNull();
  await t.update({ typed: outcome });
  expect(t.ask()['ask']).toEqual({ kind: 'travel', line: 'G0 X1', finding: travel, lowZ: null });
  expect(t.motion).toHaveBeenCalledTimes(1);
});

it('retains the low-Z question and the offered safe height', async () => {
  const t = await pendingMove();
  const notice = { kind: 'lowZ', line: 'G0 X1', text: 'Z is low. Raise Z first?', at: 1,
    lowZ: { raise: true, safeZ: 74, z: 1, why: null } } as const;
  await t.update({ typed: notice });
  expect(t.ask()['ask']).toEqual({ kind: 'lowZ', line: 'G0 X1', notice, travel: null });
  expect(t.motion).toHaveBeenCalledTimes(1);
});

it.each([
  ['done', 'note', '✓ G0 X1: Done.'],
  ['refused', 'error', '✕ G0 X1: Refused.'],
] as const)('logs a delayed %s result once', async (kind, entry, line) => {
  const t = await pendingMove();
  const typed = { kind, line: 'G0 X1', text: kind === 'done' ? 'Done.' : 'Refused.', at: 1 };
  await t.update({ typed });
  await t.update({ typed: { ...typed, at: 2 } });
  expect(t.entries().filter(e => e.line === line)).toEqual([{ kind: entry, line }]);
});

it('skips the initial motion notice and logs later Pause, Resume and Stop once per timestamp', async () => {
  const t = await mount();
  await t.showStatus();
  await t.update({ motion: { at: 1, kind: 'done', text: 'Old result.' } });
  expect(t.entries()).toEqual([]);
  await t.update({ motion: { at: 2, kind: 'paused', text: 'Paused.' } });
  await t.update({ motion: { at: 2, kind: 'paused', text: 'Duplicate.' } });
  await t.update({ motion: { at: 3, kind: 'resumed', text: 'Resumed.' } });
  await t.update({ motion: { at: 4, kind: 'stopped', text: 'Stopped.' } });
  expect(t.entries()).toEqual([
    { kind: 'status', line: '⏸ Paused.' },
    { kind: 'status', line: 'Resumed.' },
    { kind: 'status', line: 'Stopped.' },
  ]);
});

async function spindleAsk() {
  const t = await mount();
  t.motion.mockResolvedValue(null);
  await t.type('M3 S1000');
  await t.key('Enter');
  expect(t.ask()['ask']).toMatchObject({ kind: 'button', command: { confirm: 'C24' } });
  expect(t.motion).not.toHaveBeenCalled();
  const answer = (result: object) => act(async () => { (t.ask()['onResult'] as (a: object) => void)(result); });
  return { ...t, answer };
}

it('sends the confirmed spindle command once and identifies the original line', async () => {
  const t = await spindleAsk();
  const command = { op: 'spindleOn', direction: 'cw', rpm: 1000 };
  await t.answer({ kind: 'send', command });
  expect(t.motion.mock.calls).toEqual([[command]]);
  expect(t.entries().at(-1)).toEqual({ kind: 'note', line: '✓ M3 S1000: sent.' });
});

it('requires a fresh C4 confirmation before homing Z', async () => {
  const t = await spindleAsk();
  await t.answer({ kind: 'home', axis: 'z' });
  expect(t.ask()['ask']).toEqual({ kind: 'button', command: {
    kind: 'home', command: { op: 'home', axes: ['z'] }, confirm: 'C4', line: 'G28.2 Z0',
  } });
  expect(t.motion).not.toHaveBeenCalled();
});

it.each(['lowZ', 'travel'] as const)('keeps both typed move answers when %s is asked first', async (first) => {
  const t = await pendingMove();
  const line = 'G0 X1';
  const travel = { kind: 'outside', line: 1, text: 'Past X travel.',
    past: { axis: 'X', reach: 160, limit: 150, unit: 'mm', more: 0 } } as const;
  const raise = { kind: 'lowZ', line, text: 'Z is low. Raise Z first?', at: first === 'lowZ' ? 1 : 2,
    lowZ: { raise: true, safeZ: 74, z: 1, why: null } } as const;
  const confirm = { kind: 'confirm', line, text: travel.text, at: first === 'travel' ? 1 : 2, travel } as const;
  const choose = async (id: string) => {
    const modal = rootUntil(TerminalAsk(t.ask() as Parameters<typeof TerminalAsk>[0]), [ChoiceModal]);
    const choices = modal.props['choices'] as { id: string; onClick: () => void }[];
    const choice = choices.find(c => c.id === id);
    if (!choice) throw new Error('Missing choice ' + id);
    await act(async () => choice.onClick());
  };
  const lowFirst = first === 'lowZ';
  const move = { op: 'typedMove', line };
  await t.update({ typed: lowFirst ? raise : confirm });
  await choose(lowFirst ? 'terminal-lowz-raise' : 'terminal-travel-move');
  expect(t.motion).toHaveBeenNthCalledWith(2, { ...move, lowZ: lowFirst ? 'raise' : null, travel: lowFirst ? null : travel.text });
  await t.update({ typed: lowFirst ? confirm : raise });
  expect(t.ask()['ask']).toEqual(lowFirst
    ? { kind: 'travel', line, finding: travel, lowZ: 'raise' }
    : { kind: 'lowZ', line, notice: raise, travel: travel.text });
  await choose(lowFirst ? 'terminal-travel-move' : 'terminal-lowz-raise');
  expect(t.motion).toHaveBeenCalledTimes(3);
  expect(t.motion).toHaveBeenNthCalledWith(3, { ...move, lowZ: 'raise', travel: travel.text });
});

it.each([
  ['G92 X0', { op: 'tempOffset', axes: ['x'] }],
  ['G92.1', { op: 'clearTempOffset' }],
  ['G55', { op: 'selectCoord', system: 2 }],
] as const)('submitting %s sends exactly one command without a dialog', async (line, command) => {
  const t = await mount();
  await t.type(line);
  await t.key('Enter');
  expect(t.ask()['ask']).toBeNull();
  expect(t.motion.mock.calls).toEqual([[command]]);
});

it.each([0, 1])('only offers an X search for a configured homing switch (xsx %i)', xsx => {
  const snapshot = snapshotOf({ ...initialState(), base: 'IDLE_UNHOMED' });
  const settings = { xam: 1, xsn: 0, xsx, xsv: 500, xtn: 0, xtm: 150, xlb: 2 };
  const model = { live: { value: { message: { snapshot }, readout: { settings } } } } as unknown as WorkspaceModel;
  const finding = { kind: 'outside', line: 1, text: 'Past X travel.', past: { axis: 'X', reach: -40.339, limit: 0, unit: 'mm', more: 0 } } as const;
  const modal = rootUntil(TerminalAsk({ model, ask: { kind: 'travel', line: 'G0 X-72', finding, lowZ: null }, onResult: vi.fn() }), [ChoiceModal]);
  expect(modal.props['title']).toBe('X travel limit');
  expect((modal.props['choices'] as { id: string }[]).some(c => c.id === 'terminal-travel-home')).toBe(xsx === 1);
});
