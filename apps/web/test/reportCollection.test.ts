import { useState } from 'preact/hooks';
import type { WorkspaceModel } from '../src/workspace/model.ts';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { ReportDialog } from '../src/report/ReportDialog.tsx';
import { closeReport, openReport } from '../src/report/state.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { useProgram, useWireTail } from '../src/report/useCollected.ts';
import { byAttr, one, root, type El } from './tree.ts';

const host = { childNodes: [] } as unknown as HTMLElement;
const file = { name: 'sample.nc', bytes: Uint8Array.of(71, 49) };
const spawn = (): never => { throw Error('worker failed'); };

afterEach(async () => {
  await act(() => { render(null, host); });
  closeReport();
  currentFile.value = null;
  vi.unstubAllGlobals();
});

async function mount(Probe: () => null) {
  vi.stubGlobal('requestAnimationFrame', vi.fn());
  await act(() => { render(h(Probe, {}), host); });
  await act(async () => { await Promise.resolve(); });
}

it('settles failed file preparation without leaving the report pending', async () => {
  let state: ReturnType<typeof useProgram> | undefined;
  await mount(() => {
    state = useProgram(spawn, { file, scope: 'excerpt', line: null, id: undefined });
    return null;
  });
  expect(state).toMatchObject({ facts: null, pending: false, error: 'Error: worker failed' });
});

it('allows filing without G-code after a file worker failure', async () => {
  currentFile.value = file;
  openReport({ origin: 'menu', kind: 'run' });
  let tree!: El;
  await mount(() => {
    tree = root(h(ReportDialog, { spawn, build: { version: '1', sha: 'a'.repeat(40) }, model: null, view: 'Run' }));
    return null;
  });
  for (const key of ['title', 'happened']) {
    const input = one(tree, byAttr('id', 'report-' + key)).props['onInput'] as (e: unknown) => void;
    await act(() => input({ currentTarget: { value: 'Test report' } }));
  }
  expect(one(tree, byAttr('data-action', 'report-copy')).props['disabled']).toBe(false);
  expect(one(tree, byAttr('data-report', 'open')).props['href']).toContain('github.com');
});

it('hides the previous program result while the new scope is pending', async () => {
  let change!: () => void;
  let first = true;
  let state!: ReturnType<typeof useProgram>;
  const worker = () => ({
    onmessage: null, onerror: null, terminate() {},
    postMessage(_: unknown, ports?: MessagePort[]) {
      if (first) ports![0]!.postMessage({ facts: { scope: 'excerpt' } });
      first = false;
    },
  });
  function Probe() {
    const [scope, set] = useState<'whole' | 'excerpt'>('excerpt');
    change = () => set('whole');
    state = useProgram(worker, { file, scope, line: null, id: undefined });
    return null;
  }
  await mount(Probe);
  await vi.waitFor(() => expect(state.facts?.scope).toBe('excerpt'));
  await act(change);
  expect(state).toMatchObject({ pending: true, facts: null, whole: undefined });
});

it('requests the cursor captured for this report only when selected', async () => {
  const read = vi.fn(async () => ({ events: 1, cursor: 7, jsonl: '' }));
  const model = { actions: { peek: () => ({ reportTranscript: read }) } } as unknown as WorkspaceModel;
  let select!: () => void;
  function Probe() {
    const [selected, set] = useState(false);
    select = () => set(true);
    useWireTail(model, spawn, selected);
    return null;
  }
  await mount(Probe);
  expect(read.mock.calls).toEqual([['count']]);
  await act(select);
  expect(read.mock.calls).toEqual([['count'], [7]]);
});
