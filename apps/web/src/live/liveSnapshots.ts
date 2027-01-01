/**
 * The worker's snapshot stream on the page side (live/mount.ts): one subscription for the document's
 * lifetime, each snapshot handed to the parts in a fixed order, then published. Also the DRO tick.
 */
import { allowed } from '@synthetos/safety';
import type { FlashBackupsPost, SnapshotMessage } from '../machine-worker/rpc.ts';
import { RPC_VERSION } from '../machine-worker/rpc.ts';
import { startPagePulse, tellLeaving } from '../machine-worker/pagePulse.ts';
import { linkHistory } from './linkHistory.ts';
import { trackLive } from './liveMarker.ts';
import { markerFrom } from './liveSamples.ts';
import type { LiveContext } from './liveState.ts';

/** How often the window re-renders the DRO's age and lag badge between snapshots. */
export const DRO_TICK_MS = 250;

/** The preview's live marker from the latest snapshot. */
export function updateMarker(ctx: Pick<LiveContext, 'options' | 'state'>): void {
  ctx.options.marker.value = markerFrom(ctx.state.message, ctx.state.receivedAt, performance.now());
}

/** Re-renders the DRO's age between snapshots while the board reports a machine position age. */
export function startDroTick(ctx: Pick<LiveContext, 'options' | 'state' | 'publish'>): void {
  setInterval(() => {
    const message = ctx.state.message;
    if (message !== null && message.dro.machineSource.ageMs !== null) {
      updateMarker(ctx);
      ctx.publish();
    }
  }, DRO_TICK_MS);
}

/** The row the worker refused by, read again: "Disconnecting now would leave the machine running" is over when it allows. */
function mayDisconnect({ base, overlays }: SnapshotMessage['snapshot']): boolean {
  return allowed({ base, overlays, classified: true, enqCapable: false }, 'disconnect').allowed;
}

/** The markers of unfinished sessions follow only the session this tab drives. */
function markBoard(ctx: LiveContext, message: SnapshotMessage): void {
  if (!message.observer && ctx.entry.state.step === 'live') trackLive(ctx.store, message.snapshot);
}

/** One snapshot, handed to every part in the same order as before the split, then published. */
export function onSnapshot(ctx: LiveContext, message: SnapshotMessage): void {
  const { state, readout } = ctx;
  state.lostHere = lostOnPage(message, state.lostHere);
  state.leftOpen = stillOpen(message, state.leftOpen);
  state.lostJob = linkHistory(state.message, message, state.lostJob);
  state.message = message;
  markBoard(ctx, message);
  state.receivedAt = performance.now();
  const snapshot = message.snapshot;
  readout.onSnapshot(snapshot);
  ctx.backup.onSnapshot(snapshot);
  ctx.applier.onSnapshot(snapshot, message.postFlash);
  ctx.reread.onSnapshot(snapshot);
  ctx.consoleReader.onSnapshot(snapshot);
  ctx.samples.add(message, state.receivedAt);
  ctx.lineMode.sync(message);
  updateMarker(ctx);
  state.staleSince = snapshot.overlays.includes('STALE') ? (state.staleSince ?? Date.now()) : null;
  if (state.refusedByState && mayDisconnect(snapshot)) state.disconnectRefused = null;
  if (snapshot.base === 'NOT_CONNECTED') {
    state.disconnectRefused = null;
    if (message.flash?.phase === 'failed' && ctx.entry.state.step === 'live') ctx.entry.reset();
  }
  ctx.alarm.sync(snapshot);
  ctx.options.stopControls.setSnapshot(snapshot, message.observer);
  const kind = readout.phase.kind;
  if (kind !== state.readoutKind) {
    state.readoutKind = kind;
    if (kind !== 'reading' && kind !== 'idle') state.readoutSeq++;
  }
  state.firmwareHub?.onSnapshot(message, kind !== 'reading' && kind !== 'idle', state.readoutSeq);
  ctx.publish();
}

/** Subscribes to the worker's snapshots and firmware backup posts for the document's lifetime. */
export function subscribeSnapshots(ctx: LiveContext): void {
  const worker = ctx.worker;
  if (worker === null) return;
  const bind = startPagePulse(worker);
  tellLeaving(worker, { addEventListener: (type, listener) => addEventListener(type, listener) }, typeof navigation === 'undefined' ? undefined : navigation);
  const channel = new MessageChannel();
  channel.port1.onmessage = (event: MessageEvent) => {
    const message = event.data as SnapshotMessage | FlashBackupsPost | { kind?: unknown };
    if (message.kind === 'flashBackups') {
      ctx.state.firmwareHub?.onBackups(message as FlashBackupsPost);
      return;
    }
    if (message.kind !== 'snapshot') return;
    const { epoch, base, overlays } = (message as SnapshotMessage).snapshot;
    bind(epoch, base !== 'NOT_CONNECTED' && !overlays.includes('LOST'));
    onSnapshot(ctx, message as SnapshotMessage);
  };
  worker.postMessage({ v: RPC_VERSION, kind: 'subscribe' }, [channel.port2]);
}

// A reload carries only the persisted W6 marker. Keep the cause across the
// closed port and identification until the position question clears.
function lostOnPage(message: SnapshotMessage, prior = false): boolean {
  if (message.observer) return false;
  if (message.snapshot.overlays.includes('LOST')) return true;
  return positionKnown(message) ? false : prior;
}

/** Another tab's machine says nothing about the session this page left. */
function stillOpen(message: SnapshotMessage, prior = false): boolean {
  return prior && (message.observer === true || !positionKnown(message));
}

/** Idle with no question left. */
function positionKnown({ snapshot }: SnapshotMessage): boolean {
  return snapshot.base.startsWith('IDLE_') && !snapshot.overlays.includes('UNKNOWN');
}
