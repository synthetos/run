/**
 * The LIVE session's page-side state and the parts that own it (live/mount.ts). mount.ts builds one
 * LiveContext per document; the helpers in liveBackups.ts, liveSnapshots.ts and liveActions.ts take it
 * and call `publish` after every change, exactly as the inline closures did.
 */
import type { AlarmTone } from '../machine-ui/alarm.ts';
import type { TranscriptStatus } from '../machine-ui/TranscriptSave.tsx';
import type { SnapshotMessage } from '../machine-worker/rpc.ts';
import type { BackupStatus, WorkspaceModel } from '../workspace/model.ts';
import type { AdvisoryCheck, AdvisoryPoller } from './advisoryGate.ts';
import type { AxisModeTracker } from './axisModeTracker.ts';
import type { SettingsBackup } from './backup.ts';
import type { ConsoleReader } from './consoleRead.ts';
import type { DeviceSafetyStore } from './deviceSafety.ts';
import type { mountFirmware } from './firmwareHub.ts';
import type { LineModeSync } from './lineModeSync.ts';
import type { LiveEntry } from './liveEntry.ts';
import type { SampleWindow } from './liveSamples.ts';
import type { Read } from './liveWorkerCalls.ts';
import type { MountOptions } from './mount.ts';
import type { LiveReadout } from './readout.ts';
import type { RereadOnceHeard } from './rereadOnceHeard.ts';
import type { ApplyState, SettingsApplier } from './settingsApply.ts';

export type FirmwareHub = Awaited<ReturnType<typeof mountFirmware>>;

/** Everything the views read that is not owned by one of the parts below. */
export interface LiveState {
  lostHere?: boolean;
  /** This page left its session without a clean Disconnect (LOST, or a moving board), and no known position came since. */
  leftOpen?: boolean;
  lostJob?: import('./linkHistory.ts').LostJob | undefined;
  advisoryBlocked: AdvisoryCheck | null;
  message: SnapshotMessage | null;
  receivedAt: number;
  staleSince: number | null;
  backup: BackupStatus;
  transcript: TranscriptStatus;
  apply: ApplyState;
  disconnectRefused: string | null;
  /** The refusal came from the machine's state (the allow matrix), so it ends when that state does. */
  refusedByState?: boolean;
  /** The Firmware and Backups tabs, once the records are open (null until then, and when IndexedDB fails). */
  firmwareHub: FirmwareHub | null;
  readoutSeq: number;
  readoutKind: string;
}

export function initialLiveState(): LiveState {
  return {
    advisoryBlocked: null, message: null, receivedAt: 0, staleSince: null,
    backup: { kind: 'idle' }, transcript: { kind: 'idle' }, apply: { kind: 'idle' },
    disconnectRefused: null, firmwareHub: null, readoutSeq: 0, readoutKind: '',
  };
}

/** The session's parts, shared by the helpers. Built once by mountLiveEntry. */
export interface LiveContext {
  readonly options: MountOptions;
  readonly worker: Worker | null;
  readonly store: DeviceSafetyStore;
  readonly read: Read;
  readonly state: LiveState;
  readonly entry: LiveEntry;
  readonly poller: AdvisoryPoller;
  readonly alarm: AlarmTone;
  readonly readout: LiveReadout;
  readonly reread: RereadOnceHeard;
  readonly backup: SettingsBackup;
  readonly applier: SettingsApplier;
  readonly consoleReader: ConsoleReader;
  readonly samples: SampleWindow;
  readonly lineMode: LineModeSync;
  readonly axes: AxisModeTracker;
  readonly publish: () => void;
}

/** The browser threw this page away and brought it back: not a reload the user asked for. */
export function pageWasDiscarded(): boolean {
  return (document as Document & { readonly wasDiscarded?: boolean }).wasDiscarded === true;
}

/** Publishes the current view to the workspace model (workspace/model.ts). */
export function publishLive(ctx: Omit<LiveContext, 'publish'>, model: WorkspaceModel): void {
  const { state, readout } = ctx;
  const message = state.message;
  const connected = message !== null && message.snapshot.base !== 'NOT_CONNECTED';
  model.live.value = Object.freeze({
    entry: ctx.entry.state,
    advisoryBlocked: state.advisoryBlocked,
    message,
    ...(state.lostHere && !message?.observer ? { lostHere: true } : {}),
    ...(state.leftOpen || pageWasDiscarded() ? { notReloaded: true } : {}),
    ...(state.lostJob ? { lostJob: state.lostJob } : {}),
    receivedAt: state.receivedAt,
    now: performance.now(),
    staleSince: state.staleSince,
    readout: { dialectId: readout.dialectId, phase: readout.phase, settingsEpoch: readout.settingsEpoch, settingsUnit: readout.settingsUnit, settings: readout.settings },
    axisModes: connected ? ctx.axes.view(message, { reading: readout.phase.kind === 'reading', settings: readout.settings }) : null,
    transcript: state.transcript,
    backup: state.backup,
    samples: ctx.samples.samples,
    apply: state.apply,
    disconnectRefused: state.disconnectRefused,
    ...(state.firmwareHub === null ? {} : { firmware: state.firmwareHub.view() }),
  });
}
