import { useMemo, useState } from 'preact/hooks';
import type { WorkspaceModel } from '../src/workspace/model.ts';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { ReportDialog } from '../src/report/ReportDialog.tsx';
import { closeReport, openReport } from '../src/report/state.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { programInput } from '../src/report/preparation.ts';
import { useProgram, useWireTail } from '../src/report/useCollected.ts';
import { byAttr, one, root, type El } from './tree.ts';
import { text } from './tree.ts';

const host = { childNodes: [] } as unknown as HTMLElement;
const file = { name: 'sample.nc', bytes: Uint8Array.of(71, 49) };
const spawn = (): never => { throw Error('worker failed'); };

async function wireDialog(kind: 'question' | 'run') {
  let finish!: (tail: { events: number; jsonl: string } | null) => void;
  const read = vi.fn((cursor: number | 'count') => cursor === 'count'
    ? Promise.resolve({ events: 4, cursor: 7, jsonl: '' })
    : new Promise(resolve => { finish = resolve; }));
  const model = { live: { value: null }, actions: { peek: () => ({ reportTranscript: read }) } } as unknown as WorkspaceModel;
  const worker = () => ({
    onmessage: null, onerror: null, terminate() {},
    postMessage(_: unknown, ports?: MessagePort[]) { ports![0]!.postMessage({ text: 'wire data', lines: 4 }); },
  });
  openReport({ origin: 'menu', kind });
  let tree!: El;
  await mount(() => {
    tree = root(h(ReportDialog, { spawn: worker, build: { version: '1', sha: 'a'.repeat(40) }, model, view: 'Run' }));
    return null;
  });
  const props = (key: string, attr = 'data-action') => one(tree, byAttr(attr, key)).props;
  for (const key of ['title', 'happened']) {
    const input = props('report-' + key, 'id')['onInput'] as (e: unknown) => void;
    await act(() => input({ currentTarget: { value: 'Test report' } }));
  }
  const box = () => props('report-item-transcript', 'id');
  return { read, props, box, content: () => text(tree), settle: (ok: boolean) => act(async () => {
    finish(ok ? { events: 4, jsonl: 'tail' } : null);
    await Promise.resolve();
  }) };
}

it('defaults the forum transcript on and blocks all actions until the tail arrives', async () => {
  const d = await wireDialog('question');
  expect(d.box()['checked']).toBe(true);
  expect(d.read.mock.calls).toEqual([['count'], [7]]);
  expect(d.content()).toContain('Loading transcript');
  for (const button of ['report-copy', 'report-download', 'report-open']) expect(d.props(button)['disabled']).toBe(true);
  await d.settle(true);
  await vi.waitFor(() => expect(d.content()).toContain('wire data'));
  expect(d.props('report-copy')['disabled']).toBe(false);
});

it('leaves the GitHub transcript off and requests only its count', async () => {
  const d = await wireDialog('run');
  expect(d.box()).toMatchObject({ checked: false, disabled: false });
  expect(d.read.mock.calls).toEqual([['count']]);
  expect(d.props('report-copy')['disabled']).toBe(false);
});

it.each(['retry', 'untick'])('keeps a failed tail selected until %s', async action => {
  const d = await wireDialog('question');
  expect(d.box()['checked']).toBe(true);
  await d.settle(false);
  expect(d.props('report-copy')['disabled']).toBe(true);
  expect(d.box()['disabled']).toBe(false);
  if (action === 'retry') {
    await act(d.props('retry-transcript')['onClick'] as () => void);
    expect(d.read.mock.calls).toEqual([['count'], [7], [7]]);
    await d.settle(true);
    await vi.waitFor(() => expect(d.content()).toContain('wire data'));
  } else {
    await act(() => (d.box()['onChange'] as (e: unknown) => void)({ currentTarget: { checked: false } }));
    expect(d.box()['checked']).toBe(false);
  }
  expect(d.props('report-copy')['disabled']).toBe(false);
});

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
    state = useProgram(spawn, useMemo(() => programInput(file, null, 'excerpt'), []));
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
    state = useProgram(worker, useMemo(() => programInput(file, null, scope), [scope]));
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
