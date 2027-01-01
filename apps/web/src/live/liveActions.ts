/**
 * The actions the workspace views call (workspace/model.ts LiveActions), built from the session's
 * parts (live/mount.ts). Motion, job and flash commands go to the worker unchanged; the worker's
 * session decides, and the page never assumes a command took effect.
 */
import type { PlannedChange } from '@synthetos/schema';
import { callMachineWorker } from '../machine-worker/client.ts';
import { liftMessage } from '../machine-worker/liftMessage.ts';
import { RPC_VERSION, type JobCommand, type MotionCommand } from '../machine-worker/rpc.ts';
import type { LiveActions } from '../workspace/model.ts';
import { runManualBackup } from './liveBackups.ts';
import { cleanDisconnect } from './liveMarker.ts';
import type { LiveContext } from './liveState.ts';
import { sendCommand, TIMERS } from './liveWorkerCalls.ts';
import { downloadSavedTranscripts, readTranscriptText } from './transcriptDownload.ts';

/** P1-08: "Save transcript" asks the worker for the last connection's transcript (it only reads) and downloads it. */
export async function saveTranscript(ctx: Pick<LiveContext, 'worker' | 'state' | 'publish'>): Promise<void> {
  const { worker, state } = ctx;
  if (worker === null || state.transcript.kind === 'saving') return;
  state.transcript = { kind: 'saving' };
  ctx.publish();
  const reply = await callMachineWorker(worker, { v: RPC_VERSION, kind: 'transcript' }).catch((e: unknown) => ({ ok: false as const, message: e instanceof Error ? e.message : String(e) }));
  if (!reply.ok || reply.kind !== 'transcript') {
    state.transcript = { kind: 'failed', message: reply.ok ? 'unexpected reply' : reply.message };
  } else {
    state.transcript = downloadSavedTranscripts(document, reply, new Date());
  }
  ctx.publish();
}

/**
 * Only a close the worker confirmed removes the marker (W6). A refusal is shown in
 * the allow matrix's own words next to Disconnect, never swallowed.
 */
export async function disconnect(ctx: Pick<LiveContext, 'worker' | 'store' | 'poller' | 'entry' | 'state' | 'publish' | 'options'>): Promise<boolean> {
  const worker = ctx.worker;
  let refused: string | null = null;
  ctx.state.refusedByState = false;
  const lost = ctx.state.message?.snapshot.overlays.includes('LOST');
  const request = async () => {
    if (worker === null) return { ok: !lost };
    const reply = await callMachineWorker(worker, lost
      ? { v: RPC_VERSION, kind: 'intent', intent: 'acknowledgeLost' }
      : { v: RPC_VERSION, kind: 'close' });
    if (!reply.ok) refused = reply.decision === undefined ? `Disconnect failed: ${reply.message}` : `${reply.decision.reason} ${reply.decision.remedy}`;
    ctx.state.refusedByState = !reply.ok && reply.decision !== undefined;
    return reply;
  };
  const leave = () => {
    ctx.poller.stop();
    ctx.state.advisoryBlocked = null;
    ctx.entry.reset();
  };
  // Acknowledging LOST ends the session (§3) but is not a clean close. Preserve the W6 marker.
  const unclean = lost || ctx.state.message?.snapshot.overlays.includes('ORPHANED_MOTION') || ctx.state.message?.snapshot.motionUnjudged;
  const closed = unclean ? await request().then(reply => reply.ok, () => false) : await cleanDisconnect(request, ctx.store, leave);
  if (unclean && closed) {
    // The same page reads this signal, not the persisted marker, on the next open.
    ctx.options.previousSession.value = true;
    ctx.state.leftOpen = true;
    leave();
  }
  ctx.state.disconnectRefused = closed ? null : (refused ?? 'Disconnect failed.');
  ctx.publish();
  return closed;
}

function reconnectAction(ctx: LiveContext) {
  let pending = false;
  return () => {
    if (pending || !ctx.state.message?.snapshot.overlays.includes('LOST')) return;
    pending = true;
    ctx.alarm.unlock();
    void disconnect(ctx).then(async closed => {
      if (closed) await ctx.entry.begin();
    }).finally(() => { pending = false; });
  };
}

/** The frozen actions object the views read. */
export function liveActions(ctx: LiveContext): LiveActions {
  let sequence = 0;
  const { worker, entry, readout, applier, state } = ctx;
  const transcriptText = (): Promise<string | null> => readTranscriptText(worker, callMachineWorker);
  const firmware = state.firmwareHub === null || worker === null ? {} : { firmware: state.firmwareHub.actions };
  return Object.freeze({
    connect: () => void entry.begin(),
    reconnectLost: reconnectAction(ctx),
    confirm: (ticked: readonly boolean[]) => void entry.confirm(ticked),
    cancel: () => entry.reset(),
    ...commands(worker),
    bindRotary: (epoch, board) => worker?.postMessage({ kind: 'rotary', epoch, board, sequence: ++sequence }, []),
    bindLift: (setting) => worker?.postMessage(liftMessage({ ...setting, sequence: ++sequence }), []),
    disconnect: () => void disconnect(ctx),
    saveTranscript: () => void saveTranscript(ctx),
    keepBoardSettings: () => void readout.keepBoardSettings().catch(() => undefined),
    backup: () => void runManualBackup(ctx),
    transcriptText,
    reportTranscript: async (report: 'count' | number) => {
      if (worker === null) return null;
      const reply = await callMachineWorker(worker, { v: RPC_VERSION, kind: 'transcript', report });
      if (!reply.ok && report !== 'count') throw new Error(reply.message);
      return reply.ok && reply.kind === 'transcript' ? reply : null;
    },
    applySettings: (changes: readonly PlannedChange[]) => void applier.apply(changes),
    revertSettings: (plan: Parameters<LiveActions['revertSettings']>[0]) => void applier.revert(plan),
    clearApply: () => applier.reset(),
    ...firmware,
    position: { refresh: () => { void ctx.read(['mpo']).catch(() => undefined); } },
    consoleRead: (token: string) =>
      ctx.consoleReader.read(token, {
        snapshot: () => state.message?.snapshot ?? null,
        read: ctx.read,
        transcript: transcriptText,
        ...TIMERS,
      }),
  });
}

function commands(worker: LiveContext['worker']) {
  return {
    ackFault: () => sendCommand(worker, { kind: 'intent', intent: 'ackFault' }),
    motion: (command: MotionCommand) => sendCommand(worker, { kind: 'motion', command }),
    job: (command: JobCommand) => sendCommand(worker, { kind: 'job', command }),
  };
}
