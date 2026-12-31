import type { FlashView } from '../src/machine-worker/flashService.ts';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import type { LiveView } from '../src/workspace/model.ts';
import { UpdateDone } from '../src/workspace/views/firmware/UpdateDone.tsx';
import { FirmwareTab, flashBlocked } from '../src/workspace/views/FirmwareViews.ts';

function board(message: Record<string, unknown>): LiveView {
  return {
    message: {
      snapshot: { base: 'NOT_CONNECTED', identity: null, classification: null, values: {} },
      flasher: true,
      ...message,
    },
  } as unknown as LiveView;
}

it('checks site and update state before accepting known bootloader hardware', () => {
  const flash = { phase: 'failed', bootloader: { startAllowed: true }, board: { hv: 8 } };
  expect(flashBlocked(null)).toBe('Connect a board first.');
  expect(flashBlocked(board({ flash, flasher: false }))).toBe('Firmware updates are not available on this site.');
  expect(flashBlocked(board({ flash: { ...flash, phase: 'write' } }))).toBe('An update is in progress.');
  expect(flashBlocked(board({ flash }))).toBeNull();
  expect(flashBlocked(board({ flash: { ...flash, board: null } }))).toBe('Connect the board first.');
});

it('shows the unavailable update plan without a connection', () => {
  expect(renderToString(h(FirmwareTab, { view: null }))).toMatchSnapshot();
});

it('keeps the known issue on older live boards only', () => {
  for (const fb of [450.01, 450.02]) {
    const view = board({ snapshot: { base: 'IDLE_HOMED', identity: { fb, hv: 8 }, classification: { dialectId: 'tinyg-en' }, values: {} } });
    expect(renderToString(h(FirmwareTab, { view })).includes('data-known-issue="n66"')).toBe(fb === 450.01);
  }
});

it.each(['RUNNING','JOGGING','HOMING','HELD','SETTINGS_WRITE'])('refuses to offer an update while %s', base => {
  const view = board({ snapshot: { base, overlays: [], identity: { fb: 450.01, hv: 8 }, classification: { dialectId: 'tinyg-en' }, values: {} } });
  expect(flashBlocked(view)).toContain('only while the machine is idle');
});

it('only says Updated for a matching read-back', () => {
  function card(versionCheck: FlashView['versionCheck']) {
    const flash = { id: 55, phase: 'done', board: null, target: { fb: 450.08 }, versionCheck, result: null, message: versionCheck ? null : 'The new firmware started, but Run lost the board while reconnecting.' } as FlashView;
    return renderToString(h(FirmwareTab, { view: board({ flash }) }));
  }
  expect(card(null)).toContain('Reconnect to finish');
  expect(card(null)).toContain('data-action="flash-reconnect"');
  expect(card(null)).not.toContain('Your board is up to date');
  expect(card({ expected: 450.08, reported: 450.07, ok: false })).toContain('The board still reports 450.07');
  const installed = card({ expected: 450.08, reported: 450.08, ok: true });
  expect(installed).toContain('Firmware installed');
  expect(installed).toContain('450.08');
  expect(installed).not.toContain('Your board is up to date');
});

it('offers one recommended update and puts only eligible alternatives behind Advanced', async () => {
  const { UpdateCard } = await import('../src/workspace/views/firmware/UpdateCard.tsx');
  const { verifyFirmwareReleases, FIRMWARE_RELEASES_FORMAT } = await import('@synthetos/protocol');
  const releases = ['450.08', '450.07', '450.06'].map(tag => ({
    repo: 'synthetos/TinyG', tag, file: 'tinyg-' + tag + '.hex', date: '2026-11-15T00:00:00Z',
    notes: '## For users\n- Smoother stops', prerelease: true, sha256: 'a'.repeat(64), size: 100, unavailable: null,
  }));
  const catalog = await verifyFirmwareReleases({ format: FIRMWARE_RELEASES_FORMAT, releases }, { environment: 'production', now: new Date() });
  if (!catalog.ok) throw Error('catalog');
  const show = (advanced: boolean, fb: number) => renderToString(h(UpdateCard, {
    board: { on: true, shown: { kind: 'live', fb, hv: 8 } },
    releases: { advanced, hub: { releases: { ok: true, list: catalog.releases } }, enabled: true, blocked: null },
  } as unknown as Parameters<typeof UpdateCard>[0]));
  expect(show(false, 450.07)).toContain('Firmware 450.08 is ready');
  expect(show(false, 450.07)).toContain('Smoother stops');
  expect(show(false, 450.07)).not.toContain('Other versions');
  expect(show(true, 450.08)).toContain('Your board is up to date');
  expect(show(true, 450.08)).toContain('Install 450.07');
  expect(show(true, 450.08)).not.toContain('450.06');
  expect(show(true, 450.08)).toContain('data-release-note="downgrade"');
});

it('keeps the verified result for this visit and offers releases again on the next connection', () => {
  function show(ok: boolean | null, phase: 'clear' | 'awaitingRead', epoch = 1) {
    const view = board({
      snapshot: { epoch, base: 'IDLE_UNHOMED', overlays: [], identity: { fb: 450.02, hv: 99 }, classification: { dialectId: 'tinyg-en' }, values: {} },
      flash: { id: 71, checkedEpoch: 1, phase: 'done', result: null, message: null,
        versionCheck: ok === null ? null : { expected: 450.02, reported: ok ? 450.02 : 450.01, ok } },
      postFlash: { phase, differences: [] },
    });
    return renderToString(h(FirmwareTab, { view })).includes('data-region="firmware-releases"');
  }
  expect(show(null, 'clear')).toBe(false);
  expect(show(false, 'clear')).toBe(false);
  expect(show(true, 'awaitingRead')).toBe(false);
  expect(show(true, 'clear')).toBe(false);
  expect(show(true, 'awaitingRead', 2)).toBe(false);
  expect(show(true, 'clear', 2)).toBe(true);
});

it('a failed update still owns the page even when the version check belongs to an earlier connection', () => {
  const view = board({
    snapshot: { epoch: 2, base: 'IDLE_UNHOMED', overlays: [], identity: { fb: 450.02, hv: 99 }, classification: { dialectId: 'tinyg-en' }, values: {} },
    flash: { id: 72, checkedEpoch: 1, phase: 'failed', result: null, message: null,
      versionCheck: { expected: 450.02, reported: 450.02, ok: true } },
  });
  const out = renderToString(h(FirmwareTab, { view }));
  expect(out).toContain('data-region="flash-failed"');
  expect(out).not.toContain('data-region="firmware-releases"');
});

it('does not claim an intermediate version is current when a newer release is offered', () => {
  const flash = { id: 76, phase: 'done', board: { fb: 450.06, hv: 8 }, target: { fb: 450.07 },
    versionCheck: { ok: true, expected: 450.07, reported: 450.07 } };
  const list = { boards: [{ hv: 8, minimumFb: 450.07, releases: [{ fb: 450.08, recommended: true, dialect: 'tinyg-en' }] }] };
  const firmware = { releases: { ok: true, list }, step: { kind: 'idle' }, settings: [], firmware: [], trust: [] };
  const props = { flash, hub: firmware, post: null, advanced: false, defaulted: false } as unknown as Parameters<typeof UpdateDone>[0];
  expect(renderToString(h(UpdateDone, props))).toContain('Firmware installed');
  expect(renderToString(h(UpdateDone, { ...props, hub: null }))).toContain('Firmware installed');
  flash.versionCheck.reported = flash.versionCheck.expected = 450.08;
  expect(renderToString(h(UpdateDone, props))).toContain('Your board is up to date');
  flash.board.hv = 99;
  expect(renderToString(h(UpdateDone, props))).toContain('Firmware installed');
});
