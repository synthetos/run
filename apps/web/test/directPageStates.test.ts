import { afterEach, expect, it, vi } from 'vitest';
import { renderToString } from 'preact-render-to-string';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { ContextHelp } from '../src/shell/ContextHelp.tsx';
import { motionView } from '../src/workspace/analysisState.ts';
import { boardTab, viewRequest } from '../src/workspace/boardNavigation.ts';
import { buildText, readOnlyWhy } from '../src/workspace/readOnlyWhy.ts';
import { HeadlineStrip } from '../src/workspace/views/analyze/HeadlineStrip.tsx';
import { boardSnapshot, OWNER_449 } from './boardViews.ts';
import { byAttr, one, rootUntil, text } from './tree.ts';

it('distinguishes a missing flow control reading from a returned value', () => {
  const s = boardSnapshot({ readOnly: true });
  const classification = { ...s.classification!, reason: 'flowControl' as const };
  expect(readOnlyWhy({ ...s, classification })).toContain('couldn’t read its flow control setting');
  expect(readOnlyWhy({ ...s, classification, live: { ...s.live, ex: 2 } })).toContain('ex = 2');
});

it('identifies stock firmware and abbreviates a supplied build id', () => {
  const s = boardSnapshot(OWNER_449);
  expect(readOnlyWhy(s)).toContain('stock TinyG firmware (449.01, no build id)');
  expect(buildText({ ...s, identity: { ...s.identity!, fb: 450.1, fbs: '123456789abc' } })).toBe('450.10, build 12345678');
  expect(buildText({ ...s, identity: null })).toBe('unknown build, no build id');
});

it('names missing settings and opens the Board settings tab from Analyze', () => {
  const bytes = new TextEncoder().encode('G21 G90\nG1 X10 F60\nM30\n');
  const report = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result.analysis;
  const view = motionView(report, { live: null, saved: null, profile: null });
  const el = rootUntil(HeadlineStrip({ view, connected: true, reading: true, missing: ['jerk'] }), [ContextHelp]);
  expect(text(one(el, byAttr('data-analyze', 'settings')))).toBe('Missing: jerk.');
  const originalTab = boardTab.value, originalRequest = viewRequest.value;
  try {
    boardTab.value = 'overview';
    viewRequest.value = null;
    (one(el, byAttr('data-action', 'open-board-settings')).props['onClick'] as () => void)();
    expect([viewRequest.value, boardTab.value]).toEqual(['board', 'settings']);
  } finally {
    boardTab.value = originalTab;
    viewRequest.value = originalRequest;
  }
});

it('keeps the file lower bound and coverage warning visible while a closer estimate is pending', () => {
  const bytes = new TextEncoder().encode('G21 G90\nG1 X10 F60\nG1 X20\nM30\n');
  const report = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result.analysis;
  const view = motionView(report, { live: null, saved: null, profile: null });
  const offline = rootUntil(HeadlineStrip({ view, connected: false }), [ContextHelp]);
  expect(text(one(offline, byAttr('data-analyze', 'connect')))).toContain('Connect');
  const limited = { ...view, report: { ...report, coverage: { ...report.coverage, reasons: ['First limit.', 'Second limit.'] } } };
  const pending = rootUntil(HeadlineStrip({ view: limited, connected: true, modelled: true }), [ContextHelp]);
  expect(text(one(pending, byAttr('data-analyze', 'time')))).toMatch(/^At least /);
  expect(text(one(pending, byAttr('data-analyze', 'pending')))).toContain('Working out');
  expect(text(one(pending, byAttr('data-analyze', 'coverage')))).toBe('First limit. Second limit.');
  expect(text(one(pending, byAttr('data-fact', 'feed-mm')))).toBe(text(one(offline, byAttr('data-fact', 'feed-mm'))));
});

// Exercise only the update page's boot decisions. Never construct a real Worker.
const boot = vi.hoisted(() => ({
  render: vi.fn(), chooser: vi.fn(), start: vi.fn(), init: vi.fn(), terminate: vi.fn(),
}));
vi.mock('preact', async original => ({ ...await original<typeof import('preact')>(), render: boot.render }));
vi.mock('../src/security/tt.ts', () => ({ installTrustedTypes: () => ({}) }));
vi.mock('../src/theme/theme.ts', () => ({ startTheme: vi.fn() }));
vi.mock('../src/live/portChooser.ts', () => ({ portChooserAvailable: boot.chooser }));
vi.mock('../src/live/firmwareCatalog.ts', () => ({ serveFirmwareCatalog: vi.fn() }));
vi.mock('../src/machine-worker/firmwareClient.ts', () => ({ startFirmwareWorker: boot.start }));
vi.mock('../src/update/controller.ts', async original => ({
  ...await original<typeof import('../src/update/controller.ts')>(),
  UpdateController: class { init = boot.init; },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function loadUpdate(supported: boolean) {
  vi.resetModules();
  boot.chooser.mockReturnValue(supported);
  boot.start.mockReturnValue({ terminate: boot.terminate });
  const dataset: Record<string, string> = {};
  const root = { replaceChildren: vi.fn() };
  vi.stubGlobal('document', { documentElement: { dataset }, querySelector: () => null, getElementById: () => root });
  await import('../src/entries/update.ts');
  expect(dataset['ready']).toBe('true');
  expect(root.replaceChildren).toHaveBeenCalledOnce();
}

it('shows browser guidance without starting the worker when the port chooser is unavailable', async () => {
  await loadUpdate(false);
  expect(boot.start).not.toHaveBeenCalled();
  expect(renderToString(boot.render.mock.calls[0]![0])).toContain('Use Chrome or Edge');
});

it('terminates the worker and explains how to recover when local backup storage fails', async () => {
  boot.init.mockRejectedValueOnce(new Error('storage blocked'));
  await loadUpdate(true);
  await vi.waitFor(() => expect(boot.terminate).toHaveBeenCalledOnce());
  const html = renderToString(boot.render.mock.calls.at(-1)![0]);
  expect(html).toContain('Allow this site to store data, then reload.');
  expect(html).not.toContain('Use Chrome or Edge');
  expect(html).not.toContain('data-step="unsupported"');
  expect(html).not.toContain('data-action="update-connect"');
});
