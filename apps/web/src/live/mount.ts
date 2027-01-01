import { confirming, reviewOpen } from '../workspace/settings/reviewState.ts';
/**
 * Wires LIVE entry into the workspace page (ROADMAP P1-05). Called by the
 * workspace entry after hydration with the build channel and the machine
 * worker. Everything here is UI/auth layer: the worker gets only `prepare`,
 * `open`, `close`, `subscribe`, `read`, `drift` and `transcript`, and never
 * learns about identity or the advisory.
 *
 * Stage 1 workspace: this module is the document-lifetime session owner.
 * It publishes what the views show through the workspace model's signals
 * (workspace/model.ts) instead of rendering into containers, so switching
 * views never re-creates the subscription, the Connect flow or the reads.
 *
 * The parts live beside it: liveState.ts (state and publish), liveSnapshots.ts
 * (the snapshot stream), liveBackups.ts, liveActions.ts, liveSamples.ts,
 * lineModeSync.ts, axisModeTracker.ts and liveWorkerCalls.ts.
 */
import type { Signal } from '@preact/signals';
import { environmentForOrigin } from '@synthetos/protocol';
import { fetchIdentity, fetchSafetyAdvisory } from '../cloud/live.ts';
import { mountFirmware } from './firmwareHub.ts';
import { activeTrust } from '../firmware/store.ts';
import type { BuildChannel } from '../channel/channel.ts';
import { AlarmTone } from '../machine-ui/alarm.ts';
import type { LiveMarkerView } from '../preview/PreviewPanel.tsx';
import { callMachineWorker } from '../machine-worker/client.ts';
import { RPC_VERSION } from '../machine-worker/rpc.ts';
import { AdvisoryPoller, checkAdvisory, type AdvisoryDeps } from './advisoryGate.ts';
import { AuthGate, providersFor, runSessionProvider } from './authGate.ts';
import { refreshAccount } from './account.ts';
import { restoreMotionAnswers } from './motionAnswers.ts';
import { memoryDeviceSafety, openDeviceSafety, type DeviceSafetyStore } from './deviceSafety.ts';
import { leaveFullscreen } from './fullscreen.ts';
import { LiveEntry } from './liveEntry.ts';
import { windowChooser } from './portChooser.ts';
import { LiveReadout } from './readout.ts';
import { RereadOnceHeard } from './rereadOnceHeard.ts';
import { SettingsBackup } from './backup.ts';
import { SettingsApplier } from './settingsApply.ts';
import { clearDraft, setDraft } from '../workspace/boardFacts.ts';
import { ConsoleReader } from './consoleRead.ts';
import type { WorkspaceModel } from '../workspace/model.ts';
import { installLiveLifecycle, previousSessionEnded, previousSessions, trackLive } from './liveMarker.ts';
import type { StopControls } from './stopControls.ts';
import { AxisModeTracker } from './axisModeTracker.ts';
import { LineModeSync } from './lineModeSync.ts';
import { liveActions } from './liveActions.ts';
import { backupDeps, runFirmwareBackup, saveBackupBeforeApply } from './liveBackups.ts';
import { SampleWindow } from './liveSamples.ts';
import { startDroTick, subscribeSnapshots } from './liveSnapshots.ts';
import { initialLiveState, pageWasDiscarded, publishLive, type LiveContext, type LiveState } from './liveState.ts';
import { sendCommand, TIMERS, UNAVAILABLE, workerRead, type Read } from './liveWorkerCalls.ts';

export { openRequest, openConfirmedPort } from './openPort.ts';
import { openConfirmedPort } from './openPort.ts';

export interface MountOptions {
  readonly channel: BuildChannel;
  readonly appSha: string;
  readonly worker: Worker | null;
  /** The workspace model the views read (workspace/model.ts). */
  readonly model: WorkspaceModel;
  readonly previousSession: Signal<boolean>;
  /** P1-06: told when this tab enters or leaves LIVE, and given each snapshot (W30, PAUSE REQUESTED). */
  readonly stopControls: StopControls;
  /** P1-07: the live position readout (the board's reported work position, G92 included). */
  readonly marker: Signal<LiveMarkerView | null>;
}

async function openStore(): Promise<DeviceSafetyStore> {
  try {
    return await openDeviceSafety(globalThis.indexedDB);
  } catch {
    return memoryDeviceSafety();
  }
}

interface EntryParts {
  readonly options: MountOptions;
  readonly store: DeviceSafetyStore;
  readonly advisoryDeps: AdvisoryDeps;
  readonly poller: AdvisoryPoller;
  readonly alarm: AlarmTone;
}

function createEntry({ options, store, advisoryDeps, poller, alarm }: EntryParts): LiveEntry {
  const auth = new AuthGate(providersFor(options.channel, advisoryDeps.environment, runSessionProvider(async () => {
    const identity = await fetchIdentity();
    if (identity === null) void refreshAccount().catch(() => undefined);
    return identity;
  })));
  const worker = options.worker;
  return new LiveEntry({
    auth,
    checkAdvisory: () => checkAdvisory(advisoryDeps),
    store,
    now: () => new Date(),
    // OD-3 (approved 2026-11-02): the browser's port chooser, from the C1 confirm click (the user
    // gesture), only after sign-in (in the bench build, the localhost bench identity), the advisory and
    // C1 have passed. Its PortSelector goes to the machine worker's `open`, which finds the same granted
    // port or refuses. Pause, Escape and the stop requests never pass through here.
    choosePort: () => windowChooser(),
    open: async (port, confirm) => {
      if (worker === null) return { ok: false, message: UNAVAILABLE.message };
      const trusted = (await activeTrust(store).catch(() => [])).map((t) => ({ boardId: t.boardId, sha256: t.sha256, dialect: t.dialect, fb: t.fb, fbs: t.fbs, name: t.name }));
      const prior = await previousSessions(store);
      // A discarded page, or a link this page lost or left, keeps its own check: only a reload names the boards.
      const { lostHere, notReloaded } = options.model.live.peek();
      const previous = !lostHere && !notReloaded && prior?.previousBoards.length ? prior : options.previousSession.value || prior?.previousBoards.length !== 0;
      return openConfirmedPort((request) => callMachineWorker(worker, request), port, confirm, previous, trusted);
    },
    leaveFullscreen: () => leaveFullscreen(document),
    unlockAlarm: () => alarm.unlock(),
    onLive: () => {
      const m = options.model.live.peek().message;
      if (m && !m.observer) trackLive(store, m.snapshot);
      options.previousSession.value = false;
      poller.start();
    },
  });
}

/** P1-07: the connect-time settings read and the drift check. Reads go through the worker's `read`; nothing here writes. */
function createReadout(worker: Worker | null, read: Read, store: DeviceSafetyStore, publish: () => void): LiveReadout {
  return new LiveReadout({
    read,
    drift: (epoch) => (worker === null ? Promise.resolve() : callMachineWorker(worker, { v: RPC_VERSION, kind: 'drift', epoch })),
    resolveDrift: (epoch) => (worker === null ? Promise.resolve() : callMachineWorker(worker, { v: RPC_VERSION, kind: 'drift', epoch, resolved: true })),
    store,
    now: () => new Date(),
    onChange: () => publish(),
  });
}

type ApplierParts = Pick<LiveContext, 'worker' | 'read' | 'backup' | 'reread' | 'store' | 'state' | 'publish'>;

/** Settings writes (SAFETY §4.6, amendment 2026-11-02): backup first, then one write at a time through the worker. */
function createApplier(ctx: ApplierParts): SettingsApplier {
  const { worker, state } = ctx;
  return new SettingsApplier({
    writeSetting: async (key, value, guard) => {
      if (worker === null) return UNAVAILABLE;
      const reply = await callMachineWorker(worker, { v: RPC_VERSION, kind: 'settingWrite', key, value, guard });
      if (reply.ok && reply.kind === 'settingWrite') return { ok: true as const, id: reply.id };
      return { ok: false as const, message: reply.ok ? 'unexpected reply' : reply.message };
    },
    backup: (onProgress) => ctx.backup.run(backupDeps(ctx.read, (p) => onProgress(p.done, p.of))),
    saveBackup: (file) => saveBackupBeforeApply(ctx, file),
    ...TIMERS,
    onChange: (next) => {
      if (typeof confirming.peek() === 'object') confirming.value = false;
      if (next.kind === 'idle') reviewOpen.value = false;
      state.apply = next;
      if ((next.kind === 'done' || next.kind === 'failed') && next.revert !== null) {
        // Verified changes are on the board now: drop them from the pending tray, and read the settings again.
        if (next.mode === 'apply') clearDraft(next.steps.filter((x) => x.status === 'verified').map((x) => x.key));
        ctx.reread.ended(next);
      }
      ctx.publish();
    },
  });
}

/** The Firmware and Backups tabs (SAFETY §4.8 as amended 2026-11-03 and 2026-11-09): the records, the update's page side, the release list. */
function openFirmwareHub(ctx: LiveContext): Promise<LiveState['firmwareHub']> {
  return mountFirmware({
    store: ctx.store,
    flash: (command) => sendCommand(ctx.worker, { kind: 'flash', command }),
    read: ctx.read,
    runBackup: () => runFirmwareBackup(ctx),
    boardSettings: () => ctx.readout.settings,
    stageRestore: (changes) => {
      for (const c of changes) setDraft(c.key, c.to, 'stored');
    },
    reread: () => ctx.reread.want(),
    onChange: () => ctx.publish(),
  }).catch(() => null);
}

export async function mountLiveEntry(options: MountOptions): Promise<LiveEntry> {
  const store = await openStore();
  await restoreMotionAnswers(store);
  options.previousSession.value = await previousSessionEnded(store, pageWasDiscarded());

  const environment = options.channel.kind === 'bench' ? 'staging' : environmentForOrigin(location.origin);
  const advisoryDeps: AdvisoryDeps = { fetchAdvisory: () => fetchSafetyAdvisory(), store, environment, appSha: options.appSha, now: () => new Date() };
  const state = initialLiveState();
  let ctx: LiveContext | null = null;
  const publish = (): void => {
    if (ctx !== null) publishLive(ctx, options.model);
  };
  const poller = new AdvisoryPoller(
    advisoryDeps,
    { setInterval: (fn, ms) => setInterval(fn, ms), clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>) },
    (blocked) => {
      state.advisoryBlocked = blocked;
      publish();
    },
  );
  const alarm = new AlarmTone(typeof AudioContext === 'function' ? () => new AudioContext() : null);
  const entry = createEntry({ options, store, advisoryDeps, poller, alarm });
  installLiveLifecycle({ addEventListener: (type, listener) => addEventListener(type, listener) }, document, store, () => entry.state.step === 'live', () => new Date());

  const worker = options.worker;
  const read = workerRead(worker);
  const readout = createReadout(worker, read, store, publish);
  const backup = new SettingsBackup();
  const reread = new RereadOnceHeard((steps) => readout.reread(steps));
  const applier = createApplier({ worker, read, backup, reread, store, state, publish });
  const live: LiveContext = {
    options, worker, store, read, state, entry, poller, alarm, readout, reread, backup, applier, publish,
    consoleReader: new ConsoleReader(),
    samples: new SampleWindow(),
    lineMode: new LineModeSync(worker, store),
    axes: new AxisModeTracker(),
  };
  ctx = live;
  state.firmwareHub = await openFirmwareHub(live);
  startDroTick(live);
  subscribeSnapshots(live);
  options.model.actions.value = liveActions(live);
  entry.subscribe(() => {
    options.stopControls.setLive(entry.state.step === 'live');
    publish();
  });
  publish();
  return entry;
}
