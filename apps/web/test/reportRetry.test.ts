import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { ReportDialog } from '../src/report/ReportDialog.tsx';
import { copyText } from '../src/report/clipboard.ts';
import { prepareFile, type ReportWork } from '../src/report/preparation.ts';
import { closeReport, openReport } from '../src/report/state.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { byAttr, one, root, text, type El } from './tree.ts';

vi.mock('../src/report/clipboard.ts', () => ({ copyText: vi.fn(() => true) }));
const host = { childNodes: [] } as unknown as HTMLElement;
afterEach(async () => {
  await act(() => { render(null, host); });
  closeReport();
  currentFile.value = null;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function failedWhole(kind: 'run' | 'question') {
  vi.stubGlobal('requestAnimationFrame', vi.fn());
  vi.stubGlobal('document', { documentElement: { dataset: {} } });
  const scopes: string[] = [];
  const entries: string[] = [];
  const spawn = vi.fn(() => ({
    onmessage: null, onerror: null, terminate() {},
    postMessage(message: unknown, ports?: MessagePort[]) {
      const { work } = message as { work: ReportWork };
      if (work.job === 'zip') {
        entries.push(...work.entries.map(entry => entry.name));
        ports![0]!.postMessage(null); // Inspect the request without starting a browser download.
        return;
      }
      if (work.job !== 'file') throw Error('unexpected request');
      scopes.push(work.program.scope);
      ports![0]!.postMessage(scopes.length === 2 ? null : prepareFile(work.program));
    },
  }));
  currentFile.value = { name: 'sample.nc', bytes: new TextEncoder().encode('G1 X123') };
  openReport({ origin: 'menu', kind });
  let tree!: El;
  function Probe() {
    tree = root(h(ReportDialog, { spawn, build: { version: '1', sha: 'a'.repeat(40) }, model: null, view: 'Run' }));
    return null;
  }
  await act(() => { render(h(Probe, {}), host); });
  const props = (name: string, value: string) => one(tree, byAttr(name, value)).props;
  const action = (name: string) => props('data-action', 'report-' + name);
  const fire = (handler: unknown, value = {}) => act(() => (handler as (event: unknown) => void)(value));
  await vi.waitFor(() => expect(props('data-report', 'scope-whole')).toBeDefined());
  for (const id of ['report-title', 'report-happened']) {
    await fire(props('id', id)['onInput'], { currentTarget: { value: 'Report detail' } });
  }
  await fire(props('data-report', 'scope-whole')['onChange']);
  await fire(props('data-action', 'consent-whole')['onClick']);
  await vi.waitFor(() => expect(text(tree)).toContain('Report preparation interrupted.'));
  for (const name of ['copy', 'download', 'open']) expect(action(name)['disabled']).toBe(true);
  expect(text(tree)).toContain('Retry or untick G-code to continue.');
  expect(text(one(tree, byAttr('data-action', 'report-retry-file')))).toBe('Retry');
  const choice = props('id', 'report-item-gcode');
  expect(choice['checked']).toBe(true);
  expect(choice['disabled']).toBeFalsy();
  const attachments = async () => {
    await fire(action('download')['onClick']);
    return entries;
  };
  const status = () => text(one(tree, byAttr('data-report', 'status')));
  return { props, action, fire, choice, scopes, spawn, attachments, status };
}

for (const kind of ['run', 'question'] as const) {
  it(kind + ' lets the user omit a failed whole file without mentioning it', async () => {
    const { props, action, fire, choice, attachments, status } = await failedWhole(kind);
    await fire(choice['onChange'], { currentTarget: { checked: false } });
    expect(action('copy')['disabled']).toBe(false);
    expect(props('data-report', 'open')['href']).toBeTruthy();
    await fire(action('copy')['onClick']);
    expect(status()).toBe('Report copied as Markdown.');
    const text = vi.mocked(copyText).mock.calls[0]![1];
    expect(text).toContain('Report detail');
    expect(text).not.toMatch(/sample\.nc|G1 X123|whole file/);
    expect(await attachments()).not.toContain('sample.nc');
    await fire(props('id', 'report-item-gcode')['onChange'], { currentTarget: { checked: true } });
    expect(action('open')['disabled']).toBe(true);
  });

  it(kind + ' retries the chosen scope with a fresh worker and restores the attachment', async () => {
    const { props, action, fire, scopes, spawn, attachments } = await failedWhole(kind);
    await fire(action('retry-file')['onClick']);
    await vi.waitFor(() => expect(props('data-report', 'open')['href']).toBeTruthy());
    expect(spawn).toHaveBeenCalledTimes(3);
    expect(scopes).toEqual(['excerpt', 'whole', 'whole']);
    expect(props('data-report', 'scope-whole')['checked']).toBe(true);
    await fire(action('copy')['onClick']);
    expect(vi.mocked(copyText).mock.calls[0]![1]).toContain('sample.nc');
    expect(await attachments()).toContain('sample.nc');
  });
}
