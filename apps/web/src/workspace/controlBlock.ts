import { pendingUpdate } from './pendingUpdate.ts';
import { canRecheckOrphan, historyLine, orphanAdvice, RECHECK, silentAdvice } from '../live/linkHistory.ts';
/**
 * Why the machine controls are blocked, in short sentences, and the one action that clears it (owner, 2026-11-09:
 * "if it's read only you cannot move ... this is dumb antipattern"). Pure: the Position panel draws the card
 * (ControlBlockCard.ts) and hides jog, home, zero and go-to-zero while a block holds.
 *
 * This decides nothing for the machine. It reads the same snapshot the session decides on (motion.ts `motionUi`
 * gives the gate and its precedence) and only picks the words and the way forward. A block is a state that needs
 * the user to act; a passing state (identifying the board, no status for a moment, a job or a move running) is not
 * a block, and its controls stay in place, disabled, with the reason in their titles.
 */
import type { LiveView } from './model.ts';
import { BOARD_NOT_STOPPED, BOARD_PAUSED_WITH_MOVES, RESET_AFTER_INTERRUPTED_HOME } from '@synthetos/safety';
import { type EventNotice, identificationAdvice, lostStopWarning, unconfirmedMotion } from '../report/notice.ts';
import type { SnapshotMessage } from '../machine-worker/rpc.ts';
import { coolantText, displayReadouts, spindleText } from './status.ts';
import { buildText, readOnlyWhy } from './readOnlyWhy.ts';
import { newerBuild } from '../firmware/updateNeeded.ts';
import { readOnlyCard } from './readOnlyState.ts';

export { buildText, readOnlyWhy };

type Snapshot = SnapshotMessage['snapshot'];

export type BlockKind =
  | 'observer'
  | 'flag-off'
  | 'lost'
  | 'fault'
  | 'orphaned'
  | 'unidentified'
  | 'not-approved'
  | 'unknown'
  | 'needs-review'
  | 'wrong-board'
  | 'alarm';

/** What a block's button does. The card wires each to an existing flow; none is new machine logic. */
export type BlockActionId = 'trust' | 'update' | 'review' | 'machines' | 'ack-fault' | 'clear-alarm' | 'disconnect' | 'reconnect';

export interface BlockAction {
  readonly id: BlockActionId;
  readonly label: string;
  readonly primary?: boolean;
}

export interface ControlBlock {
  readonly kind: BlockKind;
  /** The first sentence, shown in bold. */
  readonly title: string;
  /** The rest, one short sentence each. */
  readonly lines: readonly string[];
  readonly actions: readonly BlockAction[];
  /** The classification reason behind a read-only block (for tests and the card's data attribute). */
  readonly reason?: string;
  /** The session's own detail, shown small in Advanced. */
  readonly detail?: string | null;
  /** The long reason behind a short card (owner 150), shown by the card's "?". */
  readonly help?: string;
}

/** What the card needs beyond the snapshot. */
export interface BlockContext {
  /** Another tab of this browser controls a machine (this tab is not LIVE). */
  readonly observing: boolean;
  /** The existing trusted-build flow would offer to trust this board's build (Board → Firmware, C38, H87). */
  readonly trustOffered: boolean;
}

/** The verified release list, when loaded (it names the update target). */
function releasesOf(view: LiveView | null): import('@synthetos/protocol').FirmwareReleases | null {
  const releases = view?.firmware?.releases ?? null;
  return releases !== null && releases.ok ? releases.list : null;
}

/**
 * A read-only board (owner, 2026-11-18, picture 150: "another text runon"): a short title, then either the one
 * short line with the long reason behind the card's "?" (an update fixes it), or the reason and how to fix it.
 */
function notApproved(s: Snapshot, view: LiveView | null, ctx: BlockContext): ControlBlock {
  const c = s.classification;
  const detail = c?.detail ?? null;
  const why = readOnlyWhy(s);
  const { title, line } = readOnlyCard(s, releasesOf(view));
  const disconnect: BlockAction = { id: 'disconnect', label: 'Disconnect', primary: true };
  if (c?.reason === 'flowControl') {
    // An ex Run could not read or does not know (0, 1 and 2 are fine, OD-33). Run never writes ex (SAFETY H61): say how to fix it by hand.
    return { kind: 'not-approved', reason: 'flowControl', title, lines: [why, 'Set ex to 1 (XON/XOFF) with another program, then connect again.'], actions: [disconnect], detail };
  }
  if (c?.dialectId === null || c?.dialectId === undefined) {
    // Unidentified: nothing was read that names the firmware. Replies with no values usually mean $jv is below 4.
    const noValues = s.identity?.fb === undefined;
    return { kind: 'unidentified', reason: c?.reason ?? 'unknown', title, lines: [why, ...(noValues ? ['If its replies carry no values, set $jv to 4 on TinyG.'] : []), 'Then connect again.'], actions: [disconnect], detail };
  }
  if (c.reason === 'g2core-read-only' || newerBuild(s)) return { kind: 'not-approved', reason: c.reason, title, lines: [why], actions: [], detail };
  return { kind: 'not-approved', reason: c.reason, title, ...wayOut(c.reason, view, ctx, { why, line }), detail };
}

/** An update (or trusting the build) is the way out: the buttons, and the short line with the reason behind "?". */
function wayOut(reason: string, view: LiveView | null, ctx: BlockContext, words: { readonly why: string; readonly line: string | null }): Pick<ControlBlock, 'lines' | 'actions' | 'help'> {
  const flasher = view?.message?.flasher === true;
  const update: BlockAction[] = flasher ? [{ id: 'update', label: 'Update firmware', primary: !ctx.trustOffered }] : [];
  const trust: BlockAction[] = ctx.trustOffered && reason !== 'stock-449' ? [{ id: 'trust', label: 'Trust this firmware on this board', primary: true }] : [];
  const noUpdate = flasher ? [] : ['Firmware updates are not available on this site.'];
  const actions = [...trust, ...update];
  return words.line === null ? { lines: [words.why, ...noUpdate], actions } : { lines: [words.line, ...noUpdate], actions, help: words.why };
}

/**
 * The block that holds now, or null. Same order as the session's gate (motion.ts `why`); the passing states
 * return null so their controls stay where they are.
 */
export function controlBlock(view: LiveView | null, ctx: BlockContext): ControlBlock | null {
  const s = view?.message?.snapshot ?? null;
  if (observingBoard(view, ctx)) return { kind: 'observer', title: 'Another tab controls the machine.', lines: ['Use that tab, or close it and connect here.'], actions: [] };
  if (s === null || s.base === 'NOT_CONNECTED') return null;
  if (view?.message?.motion !== true) {
    const readOnly = s.overlays.includes('READ_ONLY') && s.classification !== null ? [readOnlyWhy(s)] : [];
    return { kind: 'flag-off', title: 'Run doesn’t move machines on this site yet.', lines: [...readOnly, 'Positions and settings are read only.'], actions: [] };
  }
  return connectionBlock(s, view) ?? boardBlock(s, view, ctx);
}

function observingBoard(view: LiveView | null, ctx: BlockContext): boolean {
  const message = view?.message;
  return message?.observer === true || (ctx.observing && (!message || message.snapshot.base === 'NOT_CONNECTED'));
}

/** The notice selects the action. The live block must still permit it. */
export function noticeAction(kind: EventNotice['kind'], block: ControlBlock | null): BlockAction | undefined {
  if (kind === 'alarm') return block?.actions.find(a => a.id === 'clear-alarm');
  if (kind === 'fault' || kind === 'unexpected-response') return block?.actions.find(a => a.id === 'ack-fault');
  return undefined;
}

function faultLines(s: Snapshot): string[] {
  const lines = s.fault ? [s.fault.detail] : [];
  const refusal = s.notices.ackFaultRefused;
  if (refusal) {
    const missing = refusal.startsWith('no answer') || refusal.endsWith('no value');
    const paused = refusal.endsWith('the board is paused with moves waiting');
    lines.push(missing ? 'No answer from the board.' : paused ? BOARD_PAUSED_WITH_MOVES : BOARD_NOT_STOPPED);
    const failedRestCheck = missing || paused || refusal.endsWith('the board has not stopped');
    const out = faultWayOut(s, failedRestCheck);
    if (out !== null && !s.fault?.detail.includes(out)) lines.push(out);
  }
  return lines;
}

/** What to do after a refused Acknowledge. Where Stop job would send only `!`, it is not the way out. */
function faultWayOut(s: Snapshot, failedRestCheck: boolean): string | null {
  if (failedRestCheck && s.fault?.cause === 'stopNotConfirmed' && s.live.interruptedHome) return RESET_AFTER_INTERRUPTED_HOME;
  if (s.fullStop !== false) return 'Use Stop job at the top first.';
  return s.overlays.includes('ORPHANED_MOTION') ? RESET_AFTER_INTERRUPTED_HOME : null;
}

function faultBlock(s: Snapshot, disconnect: BlockAction): ControlBlock {
  const lines = faultLines(s);
  const busy = s.ackVerifying || s.motion != null || s.job?.stopping;
  return { kind: 'fault', title: 'Run stopped on a fault.', lines,
    actions: busy || !s.classification ? [disconnect] : [{ id: 'ack-fault', label: 'Acknowledge fault', primary: true }, disconnect] };
}

function connectionBlock(s: Snapshot, view: LiveView | null): ControlBlock | null {
  const history = historyLine(view);
  const disconnect: BlockAction = { id: 'disconnect', label: 'Disconnect' };
  const o = s.overlays;
  if (o.includes('LOST')) return { kind: 'lost', title: 'The connection to the board is lost.', lines: [lostStopWarning(s) ?? 'Check the cable and the power, then press Reconnect.'], actions: [{ id: 'reconnect', label: 'Reconnect', primary: true }] };
  if (o.includes('FAULT')) return faultBlock(s, disconnect);
  const reason = unconfirmedMotion(s);
  if (reason !== null) return { kind: 'orphaned', title: reason, lines: [s.probe?.legacySyntax ? identificationAdvice(s) : silentAdvice(view)], actions: [] };
  if (history && o.includes('ORPHANED_MOTION')) {
    const recovery = pendingUpdate(view);
    if (recovery) return { kind: 'orphaned', title: recovery, lines: [orphanAdvice(s, !!history, true)], actions: [] };
    const canRecheck = canRecheckOrphan(s);
    return { kind: 'orphaned', title: 'Job connection lost', lines: [canRecheck ? RECHECK : orphanAdvice(s, true, true), history], actions: canRecheck ? [disconnect] : [] };
  }
  if (o.includes('ORPHANED_MOTION')) return { kind: 'orphaned', title: 'The machine is moving and this page didn’t start it.', lines: [orphanAdvice(s, !!history, true)], actions: [] };
  return null;
}

function boardBlock(s: Snapshot, view: LiveView | null, ctx: BlockContext): ControlBlock | null {
  const o = s.overlays;
  if (s.classification === null || s.base === 'IDENTIFYING' || s.base === 'READING' || s.base === 'OPENING' || s.base === 'PORT_REQUEST') return null;
  if (o.includes('READ_ONLY') || s.classification.mode !== 'full') return notApproved(s, view, ctx);
  if (o.includes('STALE')) return null;
  if (o.includes('UNKNOWN') && !canClearHomeAlarm(s)) return unverifiedBlock(s);
  if (o.includes('NEEDS_REVIEW')) return { kind: 'needs-review', title: 'The board’s settings differ from this machine’s.', lines: ['Keep the board’s settings or review them before moving.'], actions: [{ id: 'review', label: 'Review settings', primary: true }] };
  if (s.base === 'BLOCKED') return { kind: 'wrong-board', title: 'This isn’t the board saved for this machine.', lines: ['Choose the machine that uses this board, or connect the right board.'], actions: [{ id: 'machines', label: 'Choose the machine', primary: true }] };
  if (s.base === 'ALARM') return { kind: 'alarm', title: 'The controller is in alarm, so it stopped.', lines: [s.notices.limitHit ?? 'Clear the alarm before moving.'], actions: [{ id: 'clear-alarm', label: 'Clear alarm', primary: true }] };
  return null;
}

/**
 * The board reports the spindle and the coolant off. While a block holds, the Spindle section is drawn only when this
 * is false (on, or not known), so its Off (stop-class, never gated) is there when it could matter.
 */
export function outputsOff(view: LiveView | null): boolean {
  const r = displayReadouts(view?.message?.snapshot ?? null);
  return spindleText(r) === 'Off' && ['Off', 'Flood off', 'Mist off'].includes(coolantText(r));
}

function canClearHomeAlarm(s: Snapshot): boolean {
  return s.base === 'ALARM' && s.live.homeAlarm === 'clearable' && s.overlays.length === 1;
}

function unverifiedBlock(s: Snapshot): ControlBlock {
  // No confirmed clearable Home alarm. Keep the reset exit visible after Later.
  if (s.base === 'ALARM' && s.live.interruptedHome) return {
    kind: 'alarm', title: 'The controller is in alarm, so it stopped.',
    lines: [RESET_AFTER_INTERRUPTED_HOME], actions: [],
  };
  // UNKNOWN uses the machine check. After Later, Home is in the Position card.
  return { kind: 'unknown', title: 'Position not verified.', lines: [], actions: [] };
}
