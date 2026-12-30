/**
 * The Recovery card says "No firmware running" only when the flash was written to (owner report 2026-11-19:
 * the tag showed after a failure that wrote nothing). When nothing was written it says so plainly.
 */
import { expect, it } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { FirmwareTab } from '../src/workspace/views/FirmwareViews.ts';
import type { FlashView } from '../src/machine-worker/flashService.ts';
import type { LiveView } from '../src/workspace/model.ts';

const BOARD = { id: '3Y2462-WWR', hv: 8, fb: 449.01, fv: 0.97 };

function failed(wrote: boolean): LiveView {
  const flash: FlashView = {
    id: 1,
    phase: 'failed',
    done: 0,
    of: 385,
    note: null,
    source: 'release',
    target: { fb: 450.06, label: '450.06', sha256: 'a'.repeat(64) },
    boardId: BOARD.id,
    board: BOARD,
    countdown: null,
    wrote,
    message: null,
    recoveryOffered: true,
    versionCheck: null,
    result: null,
  };
  return { message: { snapshot: { base: 'NOT_CONNECTED', identity: null, classification: null, values: {} }, flash, flasher: true } } as unknown as LiveView;
}

it('after a failure that wrote to the flash: "No firmware running"', () => {
  const html = renderToString(h(FirmwareTab, { view: failed(true) }));
  expect(html).toContain('data-region="flash-recovery"');
  expect(html).toContain('No firmware running');
  expect(html).not.toContain('data-recovery-wrote="false"');
});

it('after a failure that wrote nothing: says Run wrote nothing, and claims nothing about the firmware', () => {
  const html = renderToString(h(FirmwareTab, { view: failed(false) }));
  expect(html).toContain('data-region="flash-recovery"');
  expect(html).not.toContain('No firmware running');
  expect(html).toContain('Nothing written');
  // A board found in its bootloader may hold no firmware even though Run wrote nothing (safety review 2026-11-20).
  expect(html).toContain('Run wrote nothing.');
  expect(html).not.toContain('old firmware is still there');
});

it('shows a plain USB failure without the previous successful comparison', () => {
  const view = failed(true);
  const message = view.message!;
  const stale = '105 of 186 settings compared. No differences found.';
  const interrupted = {
    ...view,
    message: { ...message, flash: { ...message.flash!, message: 'bootloader reader failed: NetworkError: The device has been lost.' },
      postFlash: { phase: 'clear', boardId: BOARD.id, differences: [], switchesChanged: false, inputs: [], baselineKeys: 186, restoreNotes: [stale] } },
  } as LiveView;
  const html = renderToString(h(FirmwareTab, { view: interrupted }));
  expect(html).not.toContain(stale);
  expect(html).toContain('The connection to the board is lost.');
  expect(html).not.toContain('NetworkError');
});
