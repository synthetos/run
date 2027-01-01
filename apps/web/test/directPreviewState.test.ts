import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { boardReading } from '../src/preview/boardReading.ts';
import { usePreviewFile } from '../src/preview/usePreviewFile.ts';
import type { JobUi } from '../src/workspace/jobUi.ts';
import { useToolColors } from '../src/preview/useToolColors.ts';
import { noteAction, useNoteAction, useNoteActions } from '../src/workspace/notes/noteActions.ts';

// Each effect-only probe owns its host so two views can overlap during navigation.
async function mount<T>(read: () => T) {
  const host = { childNodes: [] } as unknown as HTMLElement;
  let current: T;
  let revision = 0;
  function Probe(_props: { revision: number }) {
    current = read();
    return null;
  }
  const refresh = () => act(() => { render(h(Probe, { revision: ++revision }), host); });
  await refresh();
  return { get value() { return current; }, refresh, close: () => act(() => { render(null, host); }) };
}

it('leaves preview idle and returns no findings when the worker cannot start', async ({ onTestFinished }) => {
  const file = await mount(() => usePreviewFile({ spawn: null }));
  onTestFinished(file.close);
  await act(() => file.value.load(new File(['G0 X1'], 'part.nc'), 'tinyg-en', 'full'));
  expect(file.value.state).toMatchObject({ ready: false, status: 'idle' });
  expect(file.value.lastFile.current).toBeNull();
  expect(file.value.segments).toBeNull();
  await expect(file.value.fetchFindings(1, 10)).resolves.toEqual([]);
});

it('resets tool focus and the line palette when the preview closes', async ({ onTestFinished }) => {
  const bytes = new TextEncoder().encode('G21 G90\nG1 X1 F600\nG1 X2\n');
  const { result } = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' });
  let open = true;
  const view = await mount(() => useToolColors(open ? result : null, 1));
  onTestFinished(view.close);
  expect(view.value.colors?.palette).toBe(view.value.palette);
  const slot = view.value.entries[0]!.slot;
  await act(() => view.value.setFocus(slot));
  expect(view.value.focus).toBe(slot);
  open = false;
  await view.refresh();
  expect(view.value).toMatchObject({ focus: null, entries: [], colors: null });
});

it('removing an old view leaves a newer note handler in place until its own cleanup', async ({ onTestFinished }) => {
  const old = vi.fn();
  const newer = vi.fn();
  const first = await mount(() => useNoteActions(new Map([['edit', old], ['details', old]]), 'first'));
  onTestFinished(first.close);
  const second = await mount(() => useNoteAction('edit', newer));
  onTestFinished(second.close);
  expect(noteAction('details')).toBe(old);
  await first.close();
  expect(noteAction('details')).toBeNull();
  noteAction('edit')?.();
  expect(newer).toHaveBeenCalledOnce();
  expect(old).not.toHaveBeenCalled();
  await second.close();
  expect(noteAction('edit')).toBeNull();
});

it('reanalyses the open file on a build change once the job unlocks', async ({ onTestFinished }) => {
  const postMessage = vi.fn();
  const spawn = () => ({ onmessage: null, onerror: null, postMessage, terminate() {} });
  let firmwareBuild = 450.06;
  let analysisLocked = false;
  const file = await mount(() => usePreviewFile({ spawn, analysisDialect: 'tinyg-en', firmwareBuild, analysisLocked }));
  onTestFinished(file.close);
  const blob = new File(['G28 Z0'], 'return.nc');
  await act(() => file.value.load(blob, 'tinyg-en', 'full'));
  analysisLocked = true;
  firmwareBuild = 450.07;
  await file.refresh();
  expect(postMessage).toHaveBeenCalledTimes(1);
  analysisLocked = false;
  await file.refresh();
  expect(postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'load', blob, request: expect.objectContaining({ firmwareBuild }) }));
});

it('reanalyses the open file when the board turns its optional stop on or off', async ({ onTestFinished }) => {
  const postMessage = vi.fn();
  const spawn = () => ({ onmessage: null, onerror: null, postMessage, terminate() {} });
  let os = 0;
  const board = () => boardReading({ connected: true, snapshot: { identity: { fb: 450.08 }, values: { os: { value: os, status: 0, at: 1 } } } } as unknown as JobUi);
  const file = await mount(() => usePreviewFile({ spawn, analysisDialect: 'tinyg-en', ...board() }));
  onTestFinished(file.close);
  await act(() => file.value.load(new File(['M1'], 'check.nc'), 'tinyg-en', 'full'));
  for (os of [1, 0]) {
    await file.refresh();
    expect(postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ request: expect.objectContaining({ optionalStop: os === 1, firmwareBuild: 450.08 }) }));
  }
  expect(postMessage).toHaveBeenCalledTimes(3);
});

it('reads nothing from a board that is not connected or did not answer', () => {
  const snapshot = (status: number) => ({ identity: null, values: { os: { value: 1, status, at: 1 } } }) as unknown as JobUi['snapshot'];
  expect(boardReading({ connected: false, snapshot: snapshot(0) })).toEqual({});
  expect(boardReading({ connected: true, snapshot: null })).toEqual({});
  expect(boardReading({ connected: true, snapshot: snapshot(-1) })).toEqual({});
});
