import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { ResultList } from '../src/workspace/views/analyze/ResultList.tsx';
import { all, root, type El } from './tree.ts';

it('starts each report on its first result even when operation ids repeat', async ({ onTestFinished }) => {
  const previous = currentFile.peek();
  const host = { childNodes: [] } as unknown as HTMLElement;
  onTestFinished(async () => {
    await act(() => render(null, host));
    currentFile.value = previous;
  });
  const items = ['one', 'two'].map(id => ({ id, label: id, blocker: id === 'one', card: () => null }));
  let buttons: El[] = [];
  function Probe() {
    const tree = root(h(ResultList, { items, name: 'Operations', list: 'ops' }));
    buttons = all(tree, el => el.tag === 'button');
    return null;
  }
  const load = (x: number) => act(() => {
    const bytes = new TextEncoder().encode(`G21 G90\nG1 X${x} F100\nM30\n`);
    const preview = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result;
    currentFile.value = { name: 'job.nc', bytes, preview };
    render(h(Probe, null), host);
  });
  const selection = () => buttons.map(b => b.props['aria-pressed']);
  await load(1);
  expect(buttons[0]!.props['aria-label']).toMatch(/^Must fix/);
  expect(selection()).toEqual([true, false]);
  await act(() => (buttons[1]!.props['onClick'] as () => void)());
  expect(selection()).toEqual([false, true]);
  await load(2);
  expect(selection()).toEqual([true, false]);
});

it('shows the second of two results that share an id', async ({ onTestFinished }) => {
  const host = { childNodes: [] } as unknown as HTMLElement;
  onTestFinished(async () => { await act(() => render(null, host)); });
  const shown: boolean[] = [];
  const items = [0, 1].map(n => ({ id: 'x', label: `result ${n}`, card: (current: boolean) => { shown[n] = current; return null; } }));
  let buttons: El[] = [];
  function Probe() {
    const tree = root(h(ResultList, { items, name: 'What to fix', list: 'fixes' }));
    buttons = all(tree, el => el.tag === 'button');
    return null;
  }
  await act(() => render(h(Probe, null), host));
  expect(buttons.map(b => b.props['aria-pressed'])).toEqual([true, false]);
  await act(() => (buttons[1]!.props['onClick'] as () => void)());
  expect(buttons.map(b => b.props['aria-pressed'])).toEqual([false, true]);
  expect(shown).toEqual([false, true]);
});
