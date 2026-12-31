/**
 * Board → Firmware in sub-tabs (owner walk 2026-11-19: no scrolling): Update, Firmware backups, Custom firmware;
 * while an update runs or its settings check is open, only Update is offered.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { signal } from '@preact/signals';
import { firmwareSubTab, openFirmwareUpdate, boardTab } from '../src/workspace/boardNavigation.ts';
import type { LiveView, WorkspaceModel } from '../src/workspace/model.ts';
import { FirmwareSection } from '../src/workspace/views/board/firmwareTabs.tsx';
import { boardView } from './boardViews.ts';

const model = (view: LiveView): WorkspaceModel => ({ live: signal(view), actions: signal(null) }) as unknown as WorkspaceModel;
const tabs = (out: string): string[] => [...out.matchAll(/data-subtab="([^"]+)"/g)].map((m) => m[1] as string);

afterEach(() => {
  firmwareSubTab.value = null;
});

describe('FirmwareSection', () => {
  it('three sub-tabs, Update first; each part shows alone', () => {
    const out = renderToString(h(FirmwareSection, { model: model(boardView()) }));
    expect(tabs(out)).toEqual(['update', 'images', 'custom']);
    expect(out).not.toContain('Firmware image backups');
    firmwareSubTab.value = 'images';
    expect(renderToString(h(FirmwareSection, { model: model(boardView()) }))).toContain('Firmware image backups');
    firmwareSubTab.value = 'custom';
    const custom = renderToString(h(FirmwareSection, { model: model(boardView()) }));
    expect(custom).toContain('Custom firmware');
    expect(custom).toContain('id="custom-build-help" role="tooltip">Unsigned builds are flashed after a backup');
    expect(custom).toContain('Trusted custom builds');
  });

  it.each([['release', true], ['custom', true], ['incomplete', false], ['unverified', false]] as const)('a %s copy offers Put back: %s', (imageKind, offered) => {
    const row = { id: 'f1', boardId: 'SIM-EN-0001', imageKind, fb: 450.07, fv: 0.97, takenAt: '2026-12-30T08:00:00.000Z', sha256: 'a'.repeat(64), size: 1024 };
    const view = { ...boardView(), firmware: { firmware: [row], notice: null } } as unknown as LiveView;
    firmwareSubTab.value = 'images';
    const out = renderToString(h(FirmwareSection, { model: model(view) }));
    expect(out).toContain('data-action="firmware-download"');
    expect(out.includes('data-action="firmware-put-back"')).toBe(offered);
  });

  it('only Update while a settings check after an update is open', () => {
    const v = boardView();
    const m = v.message as NonNullable<LiveView['message']>;
    const busy = { ...v, message: { ...m, postFlash: { boardId: 'SIM-EN-0001', phase: 'restoreRequired', differences: [] } } } as unknown as LiveView;
    firmwareSubTab.value = 'custom';
    expect(tabs(renderToString(h(FirmwareSection, { model: model(busy) })))).toEqual(['update']);
  });

  it('all three again once the settings check is clear, before the result is dismissed', () => {
    const v = boardView();
    const m = v.message as NonNullable<LiveView['message']>;
    const clear = { ...v, message: { ...m, postFlash: { boardId: 'SIM-EN-0001', phase: 'clear', differences: [] } } } as unknown as LiveView;
    expect(tabs(renderToString(h(FirmwareSection, { model: model(clear) })))).toEqual(['update', 'images', 'custom']);
  });

  it('the ways into Firmware open its Update sub-tab', () => {
    firmwareSubTab.value = 'custom';
    openFirmwareUpdate();
    expect(firmwareSubTab.value).toBe('update');
    expect(boardTab.value).toBe('firmware');
  });
});

it('shows the newest images first and explains the board restriction without needing a tooltip', async () => {
  const { uiLevel } = await import('../src/workspace/jobWorkflow.ts');
  const before = uiLevel.value.value;
  const row = { id: 'one', boardId: 'OTHER', imageKind: 'release', fb: 450.07, fv: 0.97, takenAt: '2026-12-30T08:00:00.000Z', sha256: 'a'.repeat(64), size: 1024 };
  const rows = [row, { ...row, id: 'two', imageKind: 'incomplete', takenAt: '2026-12-31T08:00:00.000Z' }];
  const view = { ...boardView(), firmware: { firmware: rows, notice: null } } as unknown as LiveView;
  firmwareSubTab.value = 'images';
  const render = () => renderToString(h(FirmwareSection, { model: model(view) }));
  try {
    uiLevel.value.value = 'simple';
    const out = render();
    expect(out.indexOf('Incomplete firmware copy')).toBeLessThan(out.indexOf('Firmware 450.07'));
    expect(out).toContain('>Only on the board it was read from.<');
    expect(out).not.toContain('sha256');
    expect(out.match(/data-action="firmware-put-back"/g)).toHaveLength(1);
    expect(out.match(/data-action="firmware-download"/g)).toHaveLength(2);
    expect(out.match(/data-action="firmware-delete"/g)).toHaveLength(2);
    uiLevel.value.value = 'advanced';
    expect(render()).toContain('fv 0.97 · sha256');
  } finally { uiLevel.value.value = before; }
});
