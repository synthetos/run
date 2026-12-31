import { FlashDoneCard } from '../src/workspace/views/flashCards.tsx';
import type { FlashView } from '../src/machine-worker/flashService.ts';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import type { LiveView } from '../src/workspace/model.ts';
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
    const flash = { versionCheck, result: null, message: versionCheck ? null : 'Run lost the board while reconnecting.' } as FlashView;
    return renderToString(h(FlashDoneCard, { flash, actions: null, onMessage: () => {} }));
  }
  expect(card(null)).toContain('Reconnect to finish');
  expect(card(null)).toContain('data-action="flash-reconnect"');
  expect(card(null)).not.toContain('Updated');
  expect(card({ expected: 450.08, reported: 450.07, ok: false })).toContain('Not updated');
  expect(card({ expected: 450.08, reported: 450.08, ok: true })).toContain('Updated');
});
