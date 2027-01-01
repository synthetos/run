import { w28 } from '@synthetos/safety';
import { checklistStep } from '../src/update/FlashSteps.ts';
import { updateView } from '../src/update/updateView.ts';
import { h, type ComponentChild, type VNode } from 'preact';
import { ConfirmFlash } from '../src/firmware/FlashViews.tsx';
import { renderToString } from 'preact-render-to-string';
import { signal } from '@preact/signals';
import { expect, it } from 'vitest';
import { UpdateFlow } from '../src/update/UpdateFlow.ts';
import { BoardBar } from '../src/update/BoardBar.ts';
import { initialUpdateState, type UpdateController, type UpdateState } from '../src/update/controller.ts';
import type { SnapshotMessage } from '../src/machine-worker/rpc.ts';
import { initialState, snapshotOf } from '@synthetos/machine';
function stub(patch: Partial<UpdateState> = {}) {
  return { state: signal({ ...initialUpdateState(), ...patch }), hub: {} } as UpdateController;
}
function html(patch: Partial<UpdateState> = {}, supported = true) {
  return renderToString(h(UpdateFlow, { controller: stub(patch), supported, failure: null }));
}
const message = (postFlash: Exclude<SnapshotMessage['postFlash'], undefined>): SnapshotMessage => ({ v: 3, kind: 'snapshot', snapshot: snapshotOf({ ...initialState(), base: 'CONNECTED_UNKNOWN', identity: { id: 'board', hv: 8, fb: 450.02 } }), dro: {} as SnapshotMessage['dro'], lag: { amberMs: 100, redMs: 200 }, motion: false, postFlash });
/** Done belongs to the session that saw the update finish (update/finished.ts). */
const finished = (m: SnapshotMessage): Partial<UpdateState> => ({ message: m, doneEpoch: m.snapshot.epoch });
const release = (fb: number) => ({ releases: { ok: true, list: { boards: [{ hv: 8, releases: [{ file: 'release.hex', fb, changelog: 'Release', dialect: 'tinyg-en', sha256: 'a'.repeat(64) }] }] } }, settings: [], step: { kind: 'idle' } }) as unknown as NonNullable<UpdateState['hub']>;
const updateButton = (out: string) => out.match(/<button[^>]*data-action="update-release"[^>]*>Update to [\d.]+/)?.[0];

it('has no Connect in an unsupported browser and no workspace controls or navigation', () => {
  expect(html({}, false)).toContain('Use Chrome or Edge');
  expect(html({}, false)).not.toContain('data-action="update-connect"');
  expect(html()).toContain('data-action="update-connect"');
  expect(html()).not.toContain('href="/"');
  for (const text of ['Jog', 'Home', 'Console', 'Sign in', 'Custom firmware']) expect(html()).not.toContain(text);
});
it('requires mains confirmation before showing switch controls, and shows the workspace link only when done', () => {
  const post = { boardId: 'board', phase: 'switchCheck' as const, differences: [], inputs: [], switchesChanged: true, baselineKeys: 1 };
  expect(html({ message: message(post) })).toContain('data-action="mains-confirm"');
  expect(html({ message: message(post) })).not.toContain('data-action="switch-test-done"');
  expect(html({ message: message(post), mainsConfirmed: true })).toContain('data-action="switch-test-done"');
  expect(html({ message: message(post), mainsConfirmed: true })).not.toContain('href="/"');
  // One card at a time: the switch check alone, no release card under it.
  expect(html({ message: message(post) })).not.toContain('data-step="release"');
  const done = html(finished(message({ ...post, phase: 'clear', verified: true })));
  expect(done).toContain('data-step="done"');
  expect(done).toContain('450.02');
  expect(done).toContain('href="/"');
  expect(done).toContain('Open the workspace');
});
it('asks for the checklist backup download and no second backup question', () => {
  const backup = { board: { id: 'board' }, takenAt: '2026-12-31T10:00:00Z', unanswered: [] } as unknown as NonNullable<UpdateState['checklistBackup']>;
  const m = { ...message(null), flasher: true, snapshot: { ...message(null).snapshot, base: 'IDLE_UNHOMED' as const } };
  const view = updateView(null, { ...initialUpdateState(), message: m, checklistBackup: backup });
  const image = { release: { file: 'release.hex', fb: 450.06, sha256: 'a'.repeat(64) } } as NonNullable<Parameters<typeof checklistStep>[1]>;
  const out = renderToString(h('div', null, checklistStep(view, image, () => {})));
  expect(out).toContain('data-action="checklist-backup"');
  expect(out).toContain('7. I have downloaded the settings backup.');
  expect(out).not.toContain('backup-continue');
});

/** The props the checklist step hands to the C6 card (flash-checklist.test.ts checks that false locks box 7). */
function confirmProps(node: ComponentChild): Record<string, unknown> | null {
  if (node === null || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node as ComponentChild[]) {
      const found = confirmProps(child);
      if (found) return found;
    }
    return null;
  }
  const v = node as VNode<Record<string, unknown>>;
  return v.type === ConfirmFlash ? v.props : confirmProps(v.props.children as ComponentChild);
}

it('locks box 7 in the same render the checklist backup goes away; a board in its bootloader keeps box 7 as on the tab', () => {
  const backup = { board: { id: 'board' }, takenAt: '2026-12-31T10:00:00Z', unanswered: [] } as unknown as NonNullable<UpdateState['checklistBackup']>;
  const m = { ...message(null), flasher: true, snapshot: { ...message(null).snapshot, base: 'IDLE_UNHOMED' as const } };
  const image = { release: { file: 'release.hex', fb: 450.06, sha256: 'a'.repeat(64) } } as NonNullable<Parameters<typeof checklistStep>[1]>;
  const props = (patch: Partial<UpdateState>) => confirmProps(checklistStep(updateView(null, { ...initialUpdateState(), ...patch }), image, () => {}));
  expect(props({ message: m, checklistBackup: backup, checklistDownloaded: true })?.['backupDownloaded']).toBe(true);
  expect(props({ message: m, checklistBackup: backup, checklistDownloaded: false })?.['backupDownloaded']).toBe(false);
  expect(props({ message: m, checklistBackup: null, checklistDownloaded: false })?.['backupDownloaded']).toBe(false);
  expect(props({ message: m, checklistBackup: null, checklistDownloaded: true })?.['backupDownloaded']).toBe(false);
  const boot = { ...m, snapshot: { ...m.snapshot, base: 'NOT_CONNECTED' as const },
    flash: { id: 1, phase: 'failed', boardId: null, board: { id: null, hv: 8, fb: null, fv: null }, bootloader: { startAllowed: true }, message: null } } as unknown as SnapshotMessage;
  const inBootloader = props({ message: boot });
  expect(inBootloader).not.toBeNull();
  expect(inBootloader).not.toHaveProperty('backupDownloaded');
});

it('keeps Update off until the initial probe permits a settings backup', () => {
  const hub = release(450.06);
  const { postFlash: _post, ...probing } = message({ boardId: 'board', phase: 'clear', differences: [], inputs: [], switchesChanged: false, baselineKeys: 1 });
  const blocked = html({ hub, message: { ...probing, snapshot: { ...probing.snapshot, base: 'IDENTIFYING' } } });
  expect(blocked).toContain('Wait until the board is identified, read and at rest.');
  expect(updateButton(blocked)).toContain('disabled');
  const ready = html({ hub, message: { ...probing, flasher: true, snapshot: { ...probing.snapshot, classification: { dialectId: 'tinyg-en' } as NonNullable<SnapshotMessage['snapshot']['classification']> } } });
  expect(updateButton(ready)).toBeDefined();
  expect(updateButton(ready)).not.toContain('disabled');
  expect(ready).toContain('Other versions');
});

it('describes confirmation as settings restore, not workspace position verification', () => {
  const m = message({ boardId: 'board', phase: 'restoreRequired', differences: [], inputs: [], switchesChanged: false, baselineKeys: 1 });
  const out = html({ message: { ...m, snapshot: { ...m.snapshot, overlays: ['UNKNOWN'] } } });
  expect(out).toContain('Allow settings restore');
  expect(out).toContain('workspace needs its own position check');
  expect(out).not.toContain('position verified');
});

it('keeps mains isolation but no E-stop requirement on the open connect page', () => {
  const out = html({});
  expect(out).not.toContain('E-stop');
  expect(out).toContain('Spindle mains switched off');
});

it('does not guess numeric hardware from an unrecognized board identity string', () => {
  const hub = release(450.06);
  const { postFlash: _post, ...ready } = message({ boardId: 'board', phase: 'clear', differences: [], inputs: [], switchesChanged: false, baselineKeys: 1 });
  const out = html({ hub, message: { ...ready, snapshot: { ...ready.snapshot, identity: { ...ready.snapshot.identity!, hv: '8' } } } });
  expect(out).not.toContain('Update to 450.06');
  expect(out).toContain('No release for hardware version unknown yet.');
});

it('blocks restore while position is unknown or a backup is underway', () => {
  const m = message({ boardId: 'board', phase: 'restoreRequired', differences: [{ key: 'xvm', backup: 500, board: null }], inputs: [], switchesChanged: false, baselineKeys: 1 });
  const disabled = /<button[^>]*disabled[^>]*>Restore my settings/;
  const ready = { ...m, snapshot: { ...m.snapshot, overlays: [] } };
  expect(html({ message: { ...m, snapshot: { ...m.snapshot, overlays: ['UNKNOWN'] } } })).toMatch(disabled);
  expect(html({ message: ready, apply: { kind: 'backingUp', done: 0, of: 1 } })).toMatch(disabled);
  const out = html({ message: ready });
  expect(out).toContain('<td>xvm</td><td>500</td><td>not read</td>');
  expect(out).toContain('data-safety="W45"');
  expect(out).not.toMatch(disabled);
});

it('requires both switch states for each configured input', () => {
  const switches = (seenOpen: boolean) => html({ mainsConfirmed: true, message: message({
    boardId: 'board', phase: 'switchCheck', differences: [], switchesChanged: true, baselineKeys: 1,
    inputs: [{ input: 1, label: 'X', seenOpen: true, seenClosed: true }, { input: 2, label: 'Y', seenOpen, seenClosed: true }],
  }) });
  const disabled = /<button[^>]*disabled[^>]*>All switches checked/;
  expect(switches(false)).toMatch(disabled);
  expect(switches(false)).toContain('Y: release it');
  expect(switches(true)).toContain('Y: pressed and released');
  expect(switches(true)).not.toMatch(disabled);
});

it('hides Disconnect during recovery and gates the bootloader and retry controls after failure', () => {
  const flash: NonNullable<SnapshotMessage['flash']> = {
    id: 1, phase: 'recovery', done: 0, of: 1, note: null, source: 'release', bootloader: { startAllowed: false },
    target: { fb: 450.06, label: 'release', sha256: 'a'.repeat(64) }, boardId: 'board', board: null,
    countdown: 3, wrote: true, message: null, recoveryOffered: false, versionCheck: null, result: null,
  };
  const { postFlash: _post, ...base } = message({ boardId: 'board', phase: 'clear', differences: [], inputs: [], switchesChanged: false, baselineKeys: 1 });
  const busy = html({ message: { ...base, flash } });
  expect(renderToString(h(BoardBar, { controller: stub({ message: { ...base, flash } }) }))).not.toContain('Disconnect');
  expect(renderToString(h(BoardBar, { controller: stub({ message: base }) }))).toContain('data-action="update-disconnect"');
  expect(busy).toContain('data-safety="W49"');
  expect(busy).not.toContain('Confirm hardware version');
  const failed = (allowed: boolean) => html({ message: { ...base, flash: { ...flash, phase: 'failed', bootloader: { startAllowed: allowed }, recoveryOffered: allowed } } });
  expect(failed(false)).toContain('data-safety="W28"');
  expect(failed(false)).not.toContain('Start firmware');
  expect(failed(false)).not.toContain('Try the update again');
  expect(failed(true)).toContain('Start firmware');
  expect(failed(true)).toContain('Try the update again');
  expect(failed(true)).not.toContain('data-action="update-connect"');
});

it('a matching baseline alone cannot certify an update, and Done needs the session that finished it', () => {
  const clear = { boardId: 'board', phase: 'clear' as const, differences: [], inputs: [], switchesChanged: false, baselineKeys: 1 };
  expect(html({ message: message(clear) })).not.toContain('data-step="done"');
  expect(html({ message: message({ ...clear, verified: true }) })).not.toContain('data-step="done"');
  expect(html(finished(message({ ...clear, verified: true })))).toContain('data-step="done"');
  const kept = 'The board keeps xvm at 100 (backup 200).';
  const named = html(finished(message({ ...clear, verified: true, restoreNotes: [kept] })));
  expect(named).toContain(kept);
});
function flashing(phase: string, patch = {}) {
  return { ...message(null), flash: { phase, board: { fb: 450.01 }, boardId: 'board', target: { label: 'test', sha256: '00000000' }, ...patch } } as SnapshotMessage;
}
it('offers Connect on recovery and never labels the old build as current', () => {
  const m = flashing('failed', { wrote: true, recoveryOffered: true });
  const out = html({ message: { ...m, snapshot: snapshotOf(initialState()) } });
  expect(out).toContain('data-action="update-connect"');
  expect(out).toContain('Try the update again');
  expect(out).not.toContain('Firmware 450.01');
});
it('removes Cancel after writing except during a recovery wait', () => {
  expect(html({ message: flashing('write', { wrote: true }) })).not.toContain('data-action="flash-cancel"');
  expect(html({ message: flashing('write', { wrote: true }) })).toContain('data-safety="W11"');
  expect(html({ message: flashing('backup', { wrote: false }) })).toContain('data-action="flash-cancel"');
  expect(html({ message: flashing('recovery', { wrote: true, countdown: 8 }) })).toContain('Cancel update');
});
it('immediately explains a lost connection even without release choices', () => {
  const m = message(null);
  const out = html({ message: { ...m, snapshot: { ...m.snapshot, overlays: ['LOST'] } } });
  expect(out).toContain('The connection was lost. Reconnect to back up the settings.');
});

it.each(['RUNNING', 'HELD', 'JOGGING', 'HOMING'] as const)('retires the update-page checklist in %s', base => {
  const m = message(null);
  const state = { ...initialUpdateState(), message: { ...m, flasher: true, snapshot: { ...m.snapshot, base } } };
  const view = updateView(null, state);
  expect(checklistStep(view, { release: { file: 'test', sha256: '00000000' } } as NonNullable<Parameters<typeof checklistStep>[1]>, () => {})).toBeNull();
});

it('removes the selected image confirmation on link loss', () => {
  const m = message(null);
  const state = { ...initialUpdateState(), message: { ...m, snapshot: { ...m.snapshot, overlays: ['LOST' as const] } } };
  const view = updateView(null, state);
  expect(checklistStep(view, { release: { file: 'test', sha256: '00000000' } } as NonNullable<Parameters<typeof checklistStep>[1]>, () => {})).toBeNull();
});
it('does not present a retained identity as current after losing the updated board', () => {
  const m = flashing('failed', { wrote: true });
  const out = html({ message: { ...m, snapshot: { ...m.snapshot, overlays: ['LOST'] } } });
  expect(out).not.toContain('Firmware 450.02');
});

it.each(['Safety storage failed.', 'No update to check.'])('shows compare refusal %s instead of perpetual progress', error => {
  const m = message({ boardId: 'board', phase: 'awaitingRead', differences: [], inputs: [], switchesChanged: false, baselineKeys: 1 });
  const hub = { step: { kind: 'failed', source: 'compare', message: error }, settings: [] } as unknown as UpdateState['hub'];
  const out = html({ message: m, hub });
  expect(out).toContain(error);
  expect(out).not.toContain('Reading and comparing');
});

it('allows cancellation during the first recovery probe before the countdown', () => {
  expect(html({ message: flashing('recovery', { wrote: true, countdown: null }) })).toContain('Cancel update');
});

it('does not repeat the previous flash failure during restore', () => {
  const m = message({ boardId: 'board', phase: 'restoreRequired', differences: [], inputs: [], switchesChanged: false, baselineKeys: 1 });
  const hub = { step: { kind: 'failed', message: 'Previous flash failure' }, settings: [] } as unknown as UpdateState['hub'];
  const out = html({ message: m, hub });
  expect(out).toContain('Restore my settings');
  expect(out).not.toContain('Previous flash failure');
});

it('withdraws Cancel once the bootloader answered and writing cannot be cancelled', () => {
  const message = flashing('recovery', { wrote: true, countdown: null, canCancel: false, note: 'The bootloader answered.' });
  expect(html({ message })).not.toContain('Cancel update');
});

it.each([true, false])('after cancellation offers Connect only when restart is confirmed (waiting=%s)', restarting => {
  const failed = flashing('failed', { cancelled: true, restarting, marked: restarting, wrote: false });
  const out = html({ message: { ...failed, snapshot: snapshotOf(initialState()) } });
  expect(out).toContain('Update cancelled');
  expect(out).toContain(restarting ? 'Nothing was changed. The board is starting again.' :
    'Nothing was changed. Connect to use your board again.');
  expect(/<button[^>]*disabled[^>]*>Connect</.test(out)).toBe(restarting);
  expect(out).not.toContain('Update stopped');
  expect(out).not.toContain('Try the update again');
});

it.each(['failed', 'recovery'])('shows the complete W28 once on the %s card', phase => {
  const m = flashing(phase, { wrote: true, countdown: 8 });
  const out = html({ message: { ...m, snapshot: snapshotOf(initialState()) } });
  const warning = renderToString(h('p', { 'data-safety': 'W28' }, w28()));
  expect(out.replace(/<\/?strong[^>]*>/g, '')).toContain(warning);
  expect(out.match(/data-safety="W28"/g)).toHaveLength(1);
  expect(out).toContain(phase === 'recovery' ? 'Keep USB connected.' : 'Follow the recovery instructions before trying again.');
  expect(out).not.toContain('Keep spindle mains off.');
  if (phase === 'recovery') expect(out).toContain('data-safety="W49"');
});

it.each([true, false])('says W28 once for a board found in its bootloader (start allowed=%s)', startAllowed => {
  const m = flashing('failed', { wrote: true, bootloader: { startAllowed } });
  const out = html({ message: { ...m, snapshot: snapshotOf(initialState()) } });
  expect(out.match(/data-safety="W28"/g)).toHaveLength(1);
});
