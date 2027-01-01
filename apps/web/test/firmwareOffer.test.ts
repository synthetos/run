import { createWorkspaceModel } from '../src/workspace/model.ts';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { FirmwareOffer } from '../src/workspace/FirmwareOffer.ts';
import type { WorkspaceModel } from '../src/workspace/model.ts';
/**
 * "Firmware update available" (owner, 2026-11-09): only a newer supported release for this board's hardware, never
 * while anything moves or over the Run step with a job loaded; "Don't show again" per board and version.
 */
import { describe, expect, it } from 'vitest';
import type { FirmwareRelease, FirmwareReleases } from '@synthetos/protocol';
import { fbText, offerText, updateOffer, type OfferInput } from '../src/firmware/updateOffer.ts';
import { OFFER_KEY, dismissOffer, offerDismissed } from '../src/firmware/offerMemory.ts';
import type { StorageLike } from '../src/workspace/storage.ts';

const rel = (fb: number, file = `tinyg-${fb.toFixed(2)}.hex`): FirmwareRelease =>
  ({ hv: 8, fb, fv: 0.97, dialect: 'tinyg-en', part: 'x192a3', file, sha256: 'a'.repeat(64), size: 1, date: '2026-11-09', changelog: '', recommended: false, simulatorOnly: false, repo: null, tag: null }) as FirmwareRelease;
const LIST = { env: 'staging', issuedMs: 0, expiresMs: 1, boards: [{ hv: 8, minimumFb: 440.21, releases: [rel(450.02), rel(450.06), rel(440.21)] }] } as unknown as FirmwareReleases;

type Snap = NonNullable<OfferInput['snapshot']>;
const snap = (over: Record<string, unknown> = {}): Snap => ({ epoch: 1, classification: { mode: 'full', dialectId: 'tinyg-en', reason: 'en-approved' }, live: { stat: 1, vel: 0, hold: 0, qr: 32 }, base: 'IDLE_UNHOMED', overlays: [], motion: null, job: null, identity: { id: 'B-1', hv: 8, fb: 450.02 }, ...over }) as unknown as Snap;
const input = (over: Partial<OfferInput> = {}): OfferInput => ({ snapshot: snap(), flashing: false, flasher: true, releases: LIST, onRunStep: false, fileOpen: false, messageUp: false, ...over });

describe('updateOffer', () => {
  it('offers the newest supported release newer than the board, in words', () => {
    const offer = updateOffer(input());
    expect(offer).toMatchObject({ boardId: 'B-1', current: 450.02, release: { fb: 450.06 } });
    expect(offerText(offer as NonNullable<typeof offer>)).toBe('This board runs 450.02. 450.06 is released.');
    expect(fbText(450.06)).toBe('450.06');
    // A string hv is read as the number it is.
    expect(updateOffer(input({ snapshot: snap({ identity: { id: 'B-1', hv: '8', fb: 450.02 } }) }))?.release.fb).toBe(450.06);
  });

  it('nothing when the board is up to date, the list is not verified, or the board is not known', () => {
    expect(updateOffer(input({ snapshot: snap({ identity: { id: 'B-1', hv: 8, fb: 450.06 } }) }))).toBeNull();
    expect(updateOffer(input({ releases: null }))).toBeNull();
    expect(updateOffer(input({ snapshot: null }))).toBeNull();
    expect(updateOffer(input({ snapshot: snap({ identity: { id: 'B-1', hv: 9, fb: 1 } }) }))).toBeNull();
    expect(updateOffer(input({ snapshot: snap({ identity: { hv: 8, fb: 1 } }) }))).toBeNull();
    expect(updateOffer(input({ snapshot: snap({ identity: { id: 'B-1', hv: 8 } }) }))).toBeNull();
    expect(updateOffer(input({ snapshot: snap({ identity: null }) }))).toBeNull();
  });

  it('never during a job, a hold, homing, a jog, an alarm, an update or another machine message', () => {
    for (const base of ['RUNNING', 'HELD', 'HOMING', 'JOGGING', 'ALARM', 'STOPPING_JOB', 'PREAMBLE', 'NOT_CONNECTED']) expect(updateOffer(input({ snapshot: snap({ base }) })), base).toBeNull();
    expect(updateOffer(input({ snapshot: snap({ motion: { op: 'jog' } }) }))).toBeNull();
    expect(updateOffer(input({ flashing: true }))).toBeNull();
    expect(updateOffer(input({ snapshot: snap({ overlays: ['UNKNOWN'] }) }))).toBeNull();
    // A STALE overlay holds a new offer back, but does not take down one already showing (no flicker on a busy computer).
    expect(updateOffer(input({ snapshot: snap({ overlays: ['STALE'] }) }))).toBeNull();
    expect(updateOffer(input({ snapshot: snap({ overlays: ['STALE'] }), showing: true }))).not.toBeNull();
    expect(updateOffer(input({ snapshot: snap({ overlays: ['STALE', 'UNKNOWN'] }), showing: true }))).toBeNull();
    expect(updateOffer(input({ messageUp: true }))).toBeNull();
    expect(updateOffer(input({ snapshot: snap({ job: { phase: 'running' } }) }))).toBeNull();
  });

  it('waits over the Run step while a job is loaded there; a finished job does not hold it back', () => {
    expect(updateOffer(input({ onRunStep: true, snapshot: snap({ job: { phase: 'ready' } }) }))).toBeNull();
    expect(updateOffer(input({ onRunStep: false, snapshot: snap({ job: { phase: 'ready' } }) }))).not.toBeNull();
    expect(updateOffer(input({ onRunStep: true, snapshot: snap({ job: { phase: 'done' } }) }))).not.toBeNull();
    expect(updateOffer(input({ onRunStep: true }))).not.toBeNull();
    // A file open on the Run step waits too (it is loaded to the board and may be started); elsewhere it does not.
    expect(updateOffer(input({ onRunStep: true, fileOpen: true }))).toBeNull();
    expect(updateOffer(input({ onRunStep: false, fileOpen: true }))).not.toBeNull();
  });
});

describe('offer memory', () => {
  function memory(): StorageLike & { readonly data: Map<string, string> } {
    const data = new Map<string, string>();
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
  }

  it('"Don\'t show again" is per board and version', () => {
    const s = memory();
    expect(offerDismissed('B-1', '451.00', s)).toBe(false);
    expect(dismissOffer('B-1', '451.00', s)).toBe(true);
    expect(dismissOffer('B-1', '451.00', s)).toBe(true);
    expect(offerDismissed('B-1', '451.00', s)).toBe(true);
    expect(offerDismissed('B-1', '452.00', s)).toBe(false);
    expect(offerDismissed('B-2', '451.00', s)).toBe(false);
    expect(JSON.parse(s.data.get(OFFER_KEY) as string)).toEqual({ 'B-1': ['451.00'] });
  });

  it('missing, throwing or junk storage: never dismissed, and the write says it did not keep', () => {
    expect(offerDismissed('B-1', '451.00', null)).toBe(false);
    expect(dismissOffer('B-1', '451.00', null)).toBe(false);
    const throwing: StorageLike = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    expect(offerDismissed('B-1', '451.00', throwing)).toBe(false);
    expect(dismissOffer('B-1', '451.00', throwing)).toBe(false);
    const junk = memory();
    junk.setItem(OFFER_KEY, '[1,2]');
    expect(offerDismissed('B-1', '451.00', junk)).toBe(false);
    junk.setItem(OFFER_KEY, '{"B-1":"451.00","B-2":["451.00",7]}');
    expect(offerDismissed('B-1', '451.00', junk)).toBe(false);
    expect(offerDismissed('B-2', '451.00', junk)).toBe(true);
    expect(() => offerDismissed('B-1', '451.00')).not.toThrow();
  });
});

const unapproved = (over: Record<string, unknown> = {}): Snap => snap({
  base: 'CONNECTED_UNKNOWN', overlays: ['READ_ONLY'],
  classification: { dialectId: 'tinyg-440', mode: 'readOnly', reason: 'tg440-not-approved' },
  identity: { id: 'OLD-1', hv: 8, fb: 440.20 },
  ...over,
});

describe('update needed', () => {
  it('offers an unapproved 440 board the newest hardware release', () => {
    const offer = updateOffer(input({ snapshot: unapproved() }));
    expect(offer).toMatchObject({ kind: 'needed', boardId: 'OLD-1', epoch: 1, current: 440.20, release: { fb: 450.06 } });
    expect(offerText(offer!)).toBe("Run can't control firmware 440.20. Install 450.06, the newest release Run supports.");
  });
  it('offers a classified full board below the minimum', () => {
    expect(updateOffer(input({ snapshot: snap({ identity: { id: 'B-1', hv: 8, fb: 440.20 } }) }))?.kind).toBe('needed');
  });
  it('offers stock 449 and unapproved EN, even if the listed release has the same build number', () => {
    for (const [dialectId, reason] of [['tinyg-449-stock', 'stock-449'], ['tinyg-en', 'en-not-approved']]) {
      expect(updateOffer(input({ snapshot: unapproved({ classification: { dialectId, mode: 'readOnly', reason }, identity: { id: 'B-1', hv: 8, fb: 450.06 } }) }))?.kind).toBe('needed');
    }
  });
  it.each([
    ['no classification', { classification: null }],
    ['unidentified', { classification: { dialectId: null, mode: 'readOnly', reason: 'probeFailed' } }],
    ['no fb / jv hint', { identity: { id: 'B-1', hv: 8 } }],
    ['g2core', { classification: { dialectId: 'g2core-edge', mode: 'readOnly', reason: 'g2core-read-only' } }],
    ['flow control', { classification: { dialectId: 'tinyg-en', mode: 'readOnly', reason: 'flowControl' } }],
    ['no hardware release', { identity: { id: 'B-1', hv: 9, fb: 440.20 } }],
    ['moving', { base: 'RUNNING' }],
    ['alarm', { base: 'ALARM' }],
    ['jog', { motion: { op: 'jog' } }],
    ['active job', { job: { phase: 'running' } }],
    ['alarm behind read-only', { live: { stat: 2, vel: 0, qr: 32, hold: 0 } }],
    ['moving behind read-only', { live: { stat: 5, vel: 0, qr: 32, hold: 0 } }],
    ['unknown telemetry', { live: {} }],
    ['velocity', { live: { stat: 1, vel: 1, qr: 32, hold: 0 } }],
    ['queued work', { live: { stat: 1, vel: 0, qr: 31, hold: 0 } }],
    ['hold', { live: { stat: 1, vel: 0, qr: 32, hold: 4 } }],
  ])('does not offer for %s', (_name, over) => {
    expect(updateOffer(input({ snapshot: unapproved(over) }))).toBeNull();
  });
  it.each(['LOST', 'UNKNOWN', 'STALE', 'FAULT', 'ORPHANED_MOTION', 'NEEDS_REVIEW'])('does not bypass %s, even while showing', overlay => {
    expect(updateOffer(input({ snapshot: unapproved({ overlays: ['READ_ONLY', overlay] }), showing: true }))).toBeNull();
  });
  it('waits behind messages, flashing and the loaded Run step; flasher-off sites never offer', () => {
    for (const over of [{ messageUp: true }, { flashing: true }, { onRunStep: true, fileOpen: true }, { flasher: false }, { releases: null }]) {
      expect(updateOffer(input({ snapshot: unapproved(), ...over }))).toBeNull();
    }
    expect(updateOffer(input({ flasher: false }))).toBeNull();
    expect(updateOffer(input({ snapshot: unapproved(), onRunStep: true, fileOpen: false }))).not.toBeNull();
  });
});

it('does not recommend unavailable or unsupported GitHub releases for machine control', () => {
  const releases = { ...LIST, boards: [{ hv: 8, minimumFb: 450.01, releases: [rel(450.11), { ...rel(450.06), unavailable: 'No digest' }, rel(450.05)] }] };
  expect(updateOffer(input({ releases }))?.release.fb).toBe(450.05);
  expect(updateOffer(input({ releases, snapshot: unapproved() }))?.release.fb).toBe(450.05);
  expect(fbText(451)).toBe('451.00');
});

describe('available offer boundaries', () => {
  it.each([
    ['blank ID', { identity: { id: '', hv: 8, fb: 450.02 } }],
    ['unknown hardware', { identity: { id: 'B', hv: 'unknown', fb: 450.02 } }],
    ['nonfinite build', { identity: { id: 'B', hv: 8, fb: Infinity } }],
    ['mixed case dialect', { classification: { dialectId: 'TinyG-en', mode: 'full' } }],
    ['flow control on an approved build', { classification: { dialectId: 'tinyg-en', mode: 'full', reason: 'flowControl' } }],
    ['read-only mode without an overlay', { classification: { dialectId: 'tinyg-en', mode: 'readOnly', reason: 'conflict' } }],
    ['read-only overlay alone', { overlays: ['READ_ONLY'] }],
    ['unrecognised job phase', { job: { phase: 'unknown' } }],
  ])('withholds a newer release for %s', (_name, change) => {
    expect(updateOffer(input({ snapshot: snap(change) }))).toBeNull();
  });

  it.each(['failed', 'blocked', 'stopped'])('offers again after a %s job on the empty Run step', (phase) => {
    const snapshot = snap({ base: 'IDLE_HOMED', job: { phase } });
    expect(updateOffer(input({ snapshot, onRunStep: true }))?.kind).toBe('available');
  });
});

function offerMarkup(snapshot: Snap | null, flashing = false): string {
  const message = { flasher: true, snapshot, flash: flashing ? { phase: 'writing' } : null };
  const model = { live: { value: { message, firmware: { releases: { ok: true, list: LIST } } } } } as unknown as WorkspaceModel;
  return renderToString(h(FirmwareOffer, { model, role: null, live: true }));
}

it('renders no offer for missing, busy or current boards', () => {
  expect(offerMarkup(null)).toBe('');
  expect(offerMarkup(snap(), true)).toBe('');
  expect(offerMarkup(snap({ identity: { id: 'B-1', hv: 8, fb: 450.06 } }))).toBe('');
});

it('renders the available and required updates with their respective actions', () => {
  expect(offerMarkup(snap())).toBe('<div class="dialog-wrap confirm-modal" role="presentation"><div class="dialog motion-confirm firmware-offer" role="alertdialog" aria-modal="true" aria-labelledby="firmware-offer-title" data-region="firmware-offer"><h2 id="firmware-offer-title" class="firmware-offer-title">Firmware update available</h2><p data-firmware-offer="text">This board runs 450.02. 450.06 is released.</p><div class="motion-confirm-actions"><button type="button" class="small quiet-link" data-action="firmware-offer-never">Don’t show again for this version</button><button type="button" class="small" data-action="firmware-offer-later">Not now</button><button type="button" class="small primary" data-action="firmware-offer-go">Go to update</button></div></div></div>');
  expect(offerMarkup(unapproved())).toBe('<div class="dialog-wrap confirm-modal" role="presentation"><div class="dialog motion-confirm firmware-offer" role="alertdialog" aria-modal="true" aria-labelledby="firmware-offer-title" data-region="firmware-offer"><h2 id="firmware-offer-title" class="firmware-offer-title">Firmware update needed</h2><p data-firmware-offer="text">Run can\'t control firmware 440.20. Install 450.06, the newest release Run supports.</p><div class="motion-confirm-actions"><button type="button" class="small" data-action="firmware-offer-later">Not now</button><button type="button" class="small primary" data-action="firmware-offer-go">Go to update</button></div></div></div>');
});

it('never offers an older release to a newer unapproved board', () => {
  expect(updateOffer(input({ snapshot: unapproved({ classification: { dialectId: 'tinyg-en', mode: 'readOnly', reason: 'en-not-approved' },
    identity: { id: 'B-1', hv: 8, fb: 450.11 } }) }))).toBeNull();
});

it('a wizard deferral covers only the optional release on the same board connection', () => {
  const model = createWorkspaceModel();
  const show = (snapshot: Snap) => {
    model.live.value = { message: { flasher: true, snapshot }, firmware: { releases: { ok: true, list: LIST } } } as unknown as typeof model.live.value;
    return renderToString(h(FirmwareOffer, { model, role: null, live: true }));
  };
  expect(show(snap())).toContain('Firmware update available');
  model.deferredFirmware.value = { boardId: 'B-1', epoch: 1, fb: 450.06 };
  expect(show(snap())).toBe('');
  expect(show(unapproved())).toContain('Firmware update needed');
  expect(show(snap({ epoch: 2 }))).toContain('Firmware update available');
});

it('offers 450.08 to 450.07 only when the verified releases actually contain it', () => {
  const snapshot = snap({ identity: { id: 'B-1', hv: 8, fb: 450.07 } });
  expect(updateOffer(input({ snapshot }))).toBeNull();
  const releases = { ...LIST, boards: [{ hv: 8, minimumFb: 450.01, releases: [rel(450.07), rel(450.08)] }] };
  expect(updateOffer(input({ snapshot, releases }))).toMatchObject({ current: 450.07, release: { fb: 450.08 } });
});

it.each([450.07,450.08])('offers the verified 450.09 update to %s without requiring it', current => {
  const snapshot = snap({ identity: { id: 'B-1', hv: 8, fb: current } });
  const releases = { ...LIST, boards: [{ hv: 8, minimumFb: 450.01, releases: [rel(450.07), rel(450.08), rel(450.09)] }] };
  expect(updateOffer(input({ snapshot, releases }))).toMatchObject({ current, release: { fb: 450.09 } });
});
