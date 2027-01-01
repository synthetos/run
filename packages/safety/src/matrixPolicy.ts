import { BASE_STATES, OVERLAYS, PORT_OPEN_STATES, type BaseState, type Decision, type Intent, type IntentKind, type MatrixSnapshot, type Overlay, type Release } from './matrixStates.ts';

/** One row of the matrix. */
export interface Row {
  readonly kind: IntentKind;
  /** Base states in which the intent is allowed (before overlays). */
  readonly states: readonly BaseState[];
  /** Overlays under which it stays allowed. Any other active overlay denies it. */
  readonly overlays: readonly Overlay[];
  /** Why it is denied in any other base state, and what to do. */
  readonly denied: { readonly reason: string; readonly remedy: string };
  readonly citation: string;
  /** An overlay that must be active for the intent to make sense (ackFault needs FAULT). */
  readonly requires?: Overlay;
}

/** Why each overlay denies an intent it does not list. */
const OVERLAY_DENIAL: Readonly<Record<Overlay, { readonly reason: string; readonly remedy: string }>> = Object.freeze({
  FAULT: { reason: 'A fault is latched: only reads, stops, reset and acknowledging the fault are allowed.', remedy: 'Use Stop job or Reset controller, then acknowledge the fault.' },
  LOST: { reason: 'The connection is lost: nothing can be sent.', remedy: 'Use your E-stop, then acknowledge and reconnect.' },
  ORPHANED_MOTION: { reason: 'The machine has motion left from a previous session: it can only be stopped.', remedy: "Use Stop job, or press the controller's reset button, then disconnect and connect again." },
  UNKNOWN: { reason: 'The machine position is not trusted.', remedy: 'Home the machine or verify the position.' },
  STALE: { reason: 'The controller has stopped answering: only reads and stops are allowed.', remedy: 'Wait for the controller to answer, or use Stop job.' },
  READ_ONLY: { reason: 'This firmware is not approved for control: only reads and stops are allowed.', remedy: 'Update the firmware, or use your usual sender.' },
  NEEDS_REVIEW: { reason: "The board's settings differ from the profile.", remedy: 'Review the difference first.' },
});

const UNIDENTIFIED = { reason: 'Run could not identify this board: its replies carried no values (on TinyG, set $jv to 4), so only reads and stops are allowed.', remedy: 'Disconnect, fix the board setting, then connect again.' };

const NOT_IN_RELEASE = {
  reason: 'Not available in this release.',
  remedy: 'This version of run.synthetos.com does not connect to machines yet.',
};

function deny(reason: string, remedy: string, citation: string): Decision {
  return { allowed: false, reason, remedy, citation };
}

function unavailable(kind: IntentKind, release: Release): boolean {
  return (
    (kind === 'motion' && !release.motion) ||
    (kind === 'write' && !release.write) ||
    (kind === 'settings' && release.settings !== true) ||
    (kind === 'reports' && release.reports !== true) ||
    (kind === 'jobs' && release.jobs !== true) ||
    (kind === 'flash' && release.flash !== true) ||
    (kind === 'port' && !release.port)
  );
}

export function decide(row: Row | undefined, snapshot: MatrixSnapshot, intent: Intent, release: Release): Decision {
  if (row === undefined || !(BASE_STATES as readonly string[]).includes(snapshot.base)) {
    return deny('Unknown request.', 'Reload the page.', 'SAFETY §4.1 (fail closed)');
  }
  const overlays = new Set(snapshot.overlays);
  if (unavailable(row.kind, release)) {
    return deny(NOT_IN_RELEASE.reason, NOT_IN_RELEASE.remedy, `ROADMAP P0-10 (${release.name})`);
  }
  if (intent === 'postStopLift' && (!snapshot.classified || release.jobs !== true)) return deny(row.denied.reason, row.denied.remedy, row.citation);
  // The normative rule: stop-class depends on nothing but an open port.
  if (row.kind === 'stop') {
    return PORT_OPEN_STATES.has(snapshot.base) && !overlays.has('LOST') ? { allowed: true } : deny(row.denied.reason, row.denied.remedy, row.citation);
  }
  if (row.requires !== undefined && !overlays.has(row.requires)) return deny(row.denied.reason, row.denied.remedy, row.citation);
  if (!row.states.includes(snapshot.base)) return deny(row.denied.reason, row.denied.remedy, row.citation);
  return overlayDenial(row, snapshot, overlays) ?? checkIdentity(snapshot, intent, row.kind, overlays);
}

function overlayDenial(row: Row, snapshot: MatrixSnapshot, overlays: ReadonlySet<Overlay>): Decision | undefined {
  for (const overlay of OVERLAYS) {
    if (overlays.has(overlay) && !row.overlays.includes(overlay)) {
      // Read-only because the board could not be identified, not because its firmware is refused (bench 3, 2026-11-04).
      const d = overlay === 'READ_ONLY' && !snapshot.classified ? UNIDENTIFIED : OVERLAY_DENIAL[overlay];
      return deny(d.reason, d.remedy, `SAFETY §3 ${overlay}; §4.1 Anything else row`);
    }
  }
  return undefined;
}

function checkIdentity(snapshot: MatrixSnapshot, intent: Intent, kind: IntentKind, overlays: ReadonlySet<Overlay>): Decision {
  // ORPHANED_MOTION on an unclassified board: only `!` and Reset controller (SAFETY §3, T-S86).
  // Disconnect writes nothing and changes nothing on the board (OD-12): never refused here.
  // After Stop job and a reported hold also the remaining identification questions (SAFETY §4.4, amended 2026-12-31):
  // the session refuses every other read until the board is classified.
  const question = intent === 'read' && snapshot.identifyAfterStop === true;
  if (overlays.has('ORPHANED_MOTION') && !snapshot.classified && (kind === 'read' || kind === 'session') && intent !== 'disconnect' && !question) {
    return deny('The board is not identified yet: only Pause can be sent.', "Press the controller's reset button or power-cycle it, then disconnect and connect again.", 'SAFETY §3 ORPHANED_MOTION; T-S86');
  }
  if (intent === 'enq' && !(snapshot.classified && snapshot.enqCapable)) {
    return deny('This controller does not answer the liveness probe.', 'Nothing to do.', 'SAFETY §4.1 Liveness probe row; T-S24b');
  }
  return { allowed: true };
}
