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
