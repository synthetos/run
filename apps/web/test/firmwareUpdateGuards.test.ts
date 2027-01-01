import { PORT_STUCK_ADVICE } from '../src/machine-worker/bootloaderAdvice.ts';
import { uiLevel } from '../src/workspace/jobWorkflow.ts';
import { ConnectNotice } from '../src/workspace/views/run/connect.tsx';
import { VersionDiffers } from '../src/workspace/views/firmware/VersionDiffers.tsx';
import type { Choices } from '../src/workspace/views/firmware/OtherVersions.tsx';
import { h, options, type VNode } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it, vi } from 'vitest';
import type { FlashView, PostFlashView } from '../src/machine-worker/flashTypes.ts';
import { UpdateController, type UpdateState } from '../src/update/controller.ts';
import { UpdateFlow } from '../src/update/UpdateFlow.ts';
import { createWorkspaceModel, type FirmwareHubView, type LiveActions } from '../src/workspace/model.ts';
import { FirmwareTab } from '../src/workspace/views/FirmwareViews.ts';
import { snap, view } from './runMotionHarness.ts';

// SSR omits event handlers. Capture the real button props during the same render.
function renderButtons<P>(node: VNode<P>) {
  const buttons = new Map<string, { disabled?: boolean; onClick: () => void }>();
  const previous = options.vnode;
  options.vnode = vnode => {
    previous?.(vnode);
    if (vnode.type !== 'button') return;
    const props = vnode.props as { 'data-action'?: string; children: string; disabled?: boolean; onClick: () => void };
    buttons.set(props['data-action'] ?? props.children, props);
  };
  try {
    const html = renderToString(node);
    return { html, buttons };
  } finally {
    if (previous) options.vnode = previous;
    else delete options.vnode;
  }
}

function updater(patch: Partial<UpdateState>) {
  const controller = new UpdateController({} as Worker);
  controller.patch(patch);
  return { controller, render: () => renderButtons(h(UpdateFlow, { controller, supported: true, failure: null })) };
}

function message(phase: PostFlashView['phase']) {
  return {
    ...view(snap()).message!,
    postFlash: { boardId: 'SIM-EN-0001', phase, differences: [{ key: 'xvm', backup: 200, board: 100 }],
      inputs: [], switchesChanged: false, baselineKeys: 1 },
  };
}

it('disables Restore while a settings write is in progress', () => {
  const { controller, render } = updater({ message: message('restoreRequired') });
  expect(render().buttons.get('restore-after-flash')?.disabled).toBe(false);
  controller.patch({ apply: { kind: 'writing', steps: [], mode: 'apply', backupName: 'before.json' } });
  expect(render().buttons.get('restore-after-flash')?.disabled).toBe(true);
});

it('opens box 7 only through the checklist’s own download, and only for that backup', () => {
  const file = { board: { id: 'SIM-EN-0001' }, takenAt: '2026-12-31T10:00:00Z', unanswered: [] } as unknown as NonNullable<UpdateState['checklistBackup']>;
  const { controller } = updater({ checklistBackup: file });
  const saved = vi.fn();
  vi.stubGlobal('document', { createElement: () => ({ click: saved }) });
  try {
    controller.downloadBackup({ ...file });
    expect(controller.state.value.checklistDownloaded).toBe(false);
    controller.downloadBackup(file);
    expect(controller.state.value.checklistDownloaded).toBe(true);
    expect(saved).toHaveBeenCalledTimes(2);
  } finally { vi.unstubAllGlobals(); }
});

it.each(['restoreRequired', 'awaitingRead', 'switchCheck', 'clear'] as const)('guards a pending restore in %s', phase => {
  const { controller, render } = updater({ message: message(phase), changes: [{
    key: 'xvm', label: 'Velocity', from: 100, to: 200, words: '100 to 200',
    risk: { category: 'other', highRisk: false, consequence: null, afterWrite: null },
  }] });
  const apply = vi.spyOn(controller, 'applyRestore').mockResolvedValue(undefined);
  const button = render().buttons.get('confirm-apply')!;
  expect(button.disabled).toBe(phase !== 'restoreRequired');
  if (!button.disabled) button.onClick();
  expect(apply).toHaveBeenCalledTimes(phase === 'restoreRequired' ? 1 : 0);
});

it('lists and exports only the connected board’s saved settings', () => {
  const backup = { trigger: 'before-update', dialect: 'tinyg-en', fv: 0.97, fb: 450.01, settingsCount: 1 } as const;
  const hub: FirmwareHubView = {
    releases: { ok: false, reason: 'offline' }, step: { kind: 'idle' }, firmware: [], trust: [], installed: null,
    pollingSwitches: false, notice: null, download: null,
    settings: [
      { ...backup, boardId: 'SIM-EN-0001', id: 'current', takenAt: '2026-01-01T12:00:00Z' },
      { ...backup, boardId: 'other', id: 'other', takenAt: '2026-02-02T12:00:00Z' },
    ],
  };
  const { controller, render } = updater({ hub, message: message('clear') });
  const exportSettings = vi.fn(async () => null);
  controller.hub = { actions: { exportSettings } } as unknown as UpdateController['hub'];
  const { html, buttons } = render();
  expect(html).toContain('2026-01-01 12:00');
  expect(html).not.toContain('2026-02-02');
  buttons.get('Download')!.onClick();
  expect(exportSettings.mock.calls).toEqual([['current']]);
});

function firmware(patch: Partial<FlashView>, flasher = true) {
  const flash: FlashView = {
    id: 1, phase: 'failed', done: 0, of: 385, source: 'release', boardId: 'board', board: null,
    target: { fb: 450.06, label: 'release', sha256: 'a'.repeat(64) }, note: null, countdown: null,
    wrote: false, message: null, recoveryOffered: false, versionCheck: null, result: null, ...patch,
  };
  const base = view(snap({ base: 'NOT_CONNECTED', identity: null, classification: null }));
  const model = createWorkspaceModel();
  model.live.value = { ...base, message: { ...base.message!, flash, flasher } };
  const actions = { cancel: vi.fn(async () => null), dismiss: vi.fn(), recover: vi.fn(async () => null) };
  model.actions.value = { firmware: actions } as unknown as LiveActions;
  return { ...renderButtons(h(FirmwareTab, { model })), actions, live: model.live.value };
}

it.each([false, true])('gates the bootloader update on site flasher=%s', flasher => {
  const { html } = firmware({ bootloader: { startAllowed: false } }, flasher);
  const button = html.match(/<button[^>]*data-action="bootloader-update"[^>]*>/)?.[0];
  expect(button).toBeDefined();
  expect(button?.includes('disabled')).toBe(!flasher);
});

it.each([false, true])('offers Cancel only before writing, wrote=%s', wrote => {
  const { html, buttons, actions } = firmware({ phase: wrote ? 'write' : 'backup', wrote });
  expect(html).toContain('data-region="firmware-update"');
  expect(html.includes('data-action="flash-cancel"')).toBe(!wrote);
  if (!wrote) buttons.get('flash-cancel')!.onClick();
  expect(actions.cancel).toHaveBeenCalledTimes(wrote ? 0 : 1);
});

it.each([false, true])('renders only the applicable failure card, recoveryOffered=%s', recoveryOffered => {
  const { html, buttons, actions } = firmware({ recoveryOffered });
  expect(html.includes('data-region="flash-failed"')).toBe(!recoveryOffered);
  expect(html.includes('data-region="flash-recovery"')).toBe(recoveryOffered);
  buttons.get(recoveryOffered ? 'flash-recover' : 'flash-dismiss')!.onClick();
  expect(actions.recover).toHaveBeenCalledTimes(recoveryOffered ? 1 : 0);
  expect(actions.dismiss).toHaveBeenCalledTimes(recoveryOffered ? 0 : 1);
});

it('retries only the failed release for the connected hardware, through the checked download path', () => {
  const release = { hv: 8, fb: 450.06, file: 'tinyg.hex', sha256: 'a'.repeat(64), date: '2026-01-01', changelog: '', size: 1024, dialect: 'tinyg-en' };
  const firmware = {
    releases: { ok: true, list: { boards: [{ hv: 8, minimumFb: 440.2, releases: [release] }] } },
    download: { phase: 'failed', file: release.file, received: 0, total: 1024, message: 'Not downloaded' },
    settings: [], trust: [], firmware: [], step: { kind: 'idle' }, notice: null, installed: null,
  } as unknown as FirmwareHubView;
  const model = createWorkspaceModel();
  const downloadRelease = vi.fn(async () => ({ ok: false, message: 'Not downloaded' }));
  model.actions.value = { firmware: { downloadRelease } } as unknown as LiveActions;
  const button = (hv: number) => {
    const base = view(snap({ identity: { ...snap().identity, hv } }));
    model.live.value = { ...base, firmware, message: { ...base.message!, flasher: true } };
    return renderButtons(h(FirmwareTab, { model })).buttons.get('Try again');
  };
  expect(button(7)).toBeUndefined();
  button(8)!.onClick();
  expect(downloadRelease).toHaveBeenCalledWith(release);
});

it('acknowledges backup cancellation without offering the same action again', () => {
  const { html } = firmware({ phase: 'backup', cancelling: true });
  expect(html).toContain('Stopping');
  expect(html).not.toContain('data-action="flash-cancel"');
});

it('keeps a refused begin visible when the checklist view was replaced', () => {
  const base = view(snap());
  const firmware = {
    releases: { ok: false, reason: 'offline' }, settings: [], trust: [], firmware: [], notice: null, installed: null,
    step: { kind: 'failed', source: 'begin', message: 'Restore your settings first: the update changed them.' },
  } as unknown as FirmwareHubView;
  const html = renderToString(h(FirmwareTab, { view: { ...base, firmware, message: { ...base.message!, flasher: true } } }));
  expect(html).toContain('data-flash-message="true">Restore your settings first');
});

it('offers Connect on both pages when cancelled after marking but before asking the board to restart', () => {
  const { html, live } = firmware({ cancelled: true, restarting: false, marked: true, recoveryOffered: false });
  const standalone = updater({ message: live!.message }).render();
  for (const card of [html, standalone.html]) {
    expect(card).toContain('Nothing was changed. Connect to use your board again.');
    expect(card).not.toMatch(/bootloader|press Reset|Try the update again|starting again/i);
  }
  // The open page shows the tab's own cancelled card, with its Connect.
  expect(standalone.buttons.get('Connect')?.disabled).toBe(false);
});

it('shows the advice, not "Update cancelled", when a cancelled view with a mark carries one', () => {
  const { html, live } = firmware({ cancelled: true, restarting: false, marked: true, recoveryOffered: false, message: PORT_STUCK_ADVICE });
  for (const card of [html, updater({ message: live!.message }).render().html]) {
    expect(card).toContain(PORT_STUCK_ADVICE);
    expect(card).not.toContain('Nothing was changed. Connect to use your board again.');
  }
});

it('only the guarded Connect is offered on cancel, with recovery if startup was not heard', () => {
  const state = { cancelled: true, marked: true, recoveryOffered: true };
  for (const patch of [{ restarting: true }, {}, { restarting: false, marked: false }]) {
    const { html } = firmware({ ...state, ...patch });
    expect(html).toContain('Update cancelled');
    expect(html).not.toContain('press Reset');
    expect(html).not.toContain('flash-recover');
    expect(html).toContain(patch.restarting ? 'The board is starting again.' : 'Connect to use your board again.');
  }
  const { html } = firmware({ ...state, restarting: false });
  expect(html).toContain('flash-recover');
  expect(html).toContain('press Reset');
  expect(html).not.toContain('Update cancelled');
});

it('offers a release after confirming the printed hardware in a bootloader with no saved update', () => {
  const release = { hv: 8, fb: 450.08, file: 'tinyg.hex', sha256: 'a'.repeat(64), date: '2026-01-01', changelog: '', size: 1024, dialect: 'tinyg-en' };
  const firmware = {
    releases: { ok: true, list: { boards: [{ hv: 8, minimumFb: 450.07, releases: [release] }] } },
    download: null, settings: [], trust: [], firmware: [], step: { kind: 'idle' }, notice: null, installed: null,
  } as unknown as FirmwareHubView;
  const model = createWorkspaceModel();
  const downloadRelease = vi.fn(async () => ({ ok: false, message: 'Not downloaded' }));
  model.actions.value = { firmware: { downloadRelease } } as unknown as LiveActions;
  const base = view(snap({ base: 'NOT_CONNECTED', identity: null, classification: null }));
  function buttons(hv: number | null, recoveryOffered = false) {
    const flash = { phase: 'failed', bootloader: { startAllowed: false }, recoveryOffered, message: null,
      board: { id: null, hv, fb: null, fv: null } } as FlashView;
    model.live.value = { ...base, firmware, message: { ...base.message!, flash, flasher: true } };
    return renderButtons(h(FirmwareTab, { model })).buttons;
  }
  expect(buttons(null).has('update-release')).toBe(false);
  expect(buttons(8, true).has('update-release')).toBe(false);
  const install = buttons(8).get('update-release');
  expect(install?.disabled).toBe(false);
  install!.onClick();
  expect(downloadRelease).toHaveBeenCalledWith(release);
});

it('keeps Restore off until the restart position is checked and reports 118 only with the notice', () => {
  function card(unknown: boolean, defaulted: boolean) {
    const snapshot = snap({ overlays: unknown ? ['UNKNOWN'] : [],
      notices: defaulted ? { settingsDefaulted: { text: 'Settings restored to defaults - xvm', at: 125 } } : {} });
    const live = { ...view(snapshot), message: { ...message('restoreRequired'), snapshot } };
    return renderButtons(h(FirmwareTab, { view: live }));
  }
  const first = card(true, true);
  expect(first.html).toContain('Check your settings');
  expect(first.html).toContain('Some saved settings were reset to their defaults.');
  expect(first.buttons.has('post-flash-verify')).toBe(true);
  expect(first.buttons.get('restore-after-flash')?.disabled).toBe(true);
  const ready = card(false, false);
  expect(ready.html).not.toContain('Some saved settings');
  expect(ready.buttons.has('post-flash-verify')).toBe(false);
  expect(ready.buttons.get('restore-after-flash')?.disabled).toBe(false);
});

it.each([['restoreRequired', undefined, true], ['switchCheck', 'zsn', true], ['switchCheck', undefined, false]] as const)(
  '"I’ve checked the machine" opens the settings through the update, not the position: %s %s', (phase, disableKey, offered) => {
    const snapshot = snap({ overlays: ['UNKNOWN'] });
    const input = { input: 5, label: 'Z min', seenOpen: false, seenClosed: false, ...(disableKey ? { disableKey } : {}) };
    const base = message(phase);
    const model = createWorkspaceModel();
    model.live.value = { ...view(snapshot), message: { ...base, snapshot, postFlash: { ...base.postFlash, inputs: [input] } } };
    const machineChecked = vi.fn(async () => null);
    const motion = vi.fn(async () => null);
    model.actions.value = { firmware: { machineChecked }, motion } as unknown as LiveActions;
    const button = renderButtons(h(FirmwareTab, { model })).buttons.get('post-flash-verify');
    expect(button !== undefined).toBe(offered);
    button?.onClick();
    expect(machineChecked).toHaveBeenCalledTimes(offered ? 1 : 0);
    expect(motion).not.toHaveBeenCalled();
  });

it.each([true, false])('offers only allowed bootloader actions, startAllowed=%s', startAllowed => {
  const { html, buttons } = firmware({ bootloader: { startAllowed } });
  expect(html).toContain('Your board is in its bootloader');
  expect(html).toContain('Install firmware');
  expect(buttons.has('start-firmware')).toBe(startAllowed);
  expect(buttons.has('update-release')).toBe(false);
  expect(buttons.has('flash-recover')).toBe(false);
});

it.each([
  ['Dismiss', {}],
  ['Cancel', { cancelled: true, restarting: false, recoveryOffered: true }],
  ['marked Connect', { recoveryOffered: true }],
  ['detected mark', { bootloader: { startAllowed: true } }],
  ['known hardware', { bootloader: { startAllowed: false }, board: { id: null, hv: 8, fb: null, fv: null } }],
] as const)('only offers unplug and Connect on a stuck port after %s', (name, patch) => {
  const before = uiLevel.value.value;
  try {
    for (const level of ['simple', 'advanced'] as const) {
      uiLevel.value.value = level;
      const { html, buttons, live } = firmware({ marked: true, message: PORT_STUCK_ADVICE, ...patch });
      const standalone = updater({ message: live!.message }).render();
      expect(standalone.html).toContain(PORT_STUCK_ADVICE);
      expect(standalone.html).not.toMatch(/Try the update again|Start firmware|Confirm and install/);
      expect(standalone.buttons.has('update-connect')).toBe(true);
      expect(html.split(PORT_STUCK_ADVICE)).toHaveLength(2);
      expect(html).not.toMatch(/To clear the mark|Check the cable|Try the update again|Start its firmware|Install firmware/);
      for (const action of ['flash-recover', 'start-firmware', 'bootloader-update', 'update-release']) {
        expect(buttons.has(action)).toBe(false);
      }
      if (name === 'Dismiss') expect(buttons.has('flash-dismiss')).toBe(true);
      if ('recoveryOffered' in patch) expect(html).toContain('data-safety="W28"');
    }
  } finally { uiLevel.value.value = before; }
});

it.each([
  { step: 'idle' },
  { step: 'refused', refusal: { kind: 'open-failed', message: 'Port busy' } },
] as const)('disables strip Connect in $step only while waiting for the cancelled update to restart', entry => {
  const model = createWorkspaceModel();
  const base = view(snap({ base: 'NOT_CONNECTED', identity: null, classification: null }));
  for (const [phase, cancelling, restarting, disabled] of [
    ['backup', true, false, true], ['failed', false, true, true], ['failed', false, false, false],
    ['failed', true, false, false],
  ] as const) {
    const flash = { phase, cancelling, restarting } as FlashView;
    model.live.value = { ...base, entry, message: { ...base.message!, flash } };
    const button = renderButtons(h(ConnectNotice, { model, compact: true })).buttons.get('connect');
    expect(button).toBeDefined();
    expect(!!button?.disabled).toBe(disabled);
  }
});

it('labels an older verified installation without claiming it is current', () => {
  const { html } = firmware({ phase: 'done', board: { id: 'board', hv: 8, fb: 450.08, fv: 0.97 },
    versionCheck: { expected: 450.07, reported: 450.07, ok: true } });
  expect(html).toContain('Firmware installed');
  expect(html).toContain('450.07');
  expect(html).toContain('was 450.08');
  expect(html).not.toContain('Your board is up to date');
});

it.each([
  [450.07, 'a', undefined, true],
  [450.06, 'a', undefined, false],
  [450.07, 'b', undefined, false],
  [450.07, 'a', 'withdrawn', false],
  [450.08, 'a', undefined, false],
] as const)('retry requires the allowed, available, identical image %s %s %s', (fb, hash, unavailable, allowed) => {
  const target = { fb, sha256: hash.repeat(64), unavailable };
  const expected = fb === 450.08 ? 450.07 : fb;
  const flash = { target: { sha256: 'a'.repeat(64) }, versionCheck: { ok: false, expected, reported: 450.05 } } as FlashView;
  const pick = vi.fn();
  const list = { boards: [{ hv: 8, minimumFb: 450.07, releases: [target] }] };
  const releases = { hub: { releases: { ok: true, list } }, shown: { hv: 8 }, enabled: true, running: false, fetching: false, pick } as unknown as Choices;
  const { buttons, html } = renderButtons(h(VersionDiffers, { flash, releases }));
  const button = buttons.get('update-release');
  expect(!!button).toBe(allowed);
  if (allowed) {
    expect(html).toContain('Update to 450.07');
    expect(button!.disabled).toBe(false);
    button!.onClick();
    expect(pick).toHaveBeenCalledWith(target);
  }
});
