/**
 * The notices a report can start from (REPORT_A_PROBLEM §2): a fault
 * (including an unexpected response from the board), motion this page did
 * not send (ORPHANED_MOTION), and an alarm the controller reports. Each
 * carries the event context the report pre-fills. Pure, from the snapshot
 * the worker already posted; it never asks the board anything.
 */
import { w12 } from '@synthetos/safety';
import type { WorkerStatus } from '../machine-worker/rpc.ts';
import { noContactBody } from './probeDetail.ts';
import type { ReportEvent } from './collect.ts';

type SessionSnapshot = WorkerStatus['session'];

export const NO_IDENTIFICATION = 'The board did not answer the identification questions.';

// The same interlock covers uncertainty and actual motion. A banner alone is neither
// a probe answer nor evidence of motion. The worker latches reports until a new probe.
export function unconfirmedMotion(s: Pick<SessionSnapshot, 'base' | 'live' | 'overlays'> & Partial<Pick<SessionSnapshot, 'probe'>>): string | null {
  return s.overlays.includes('ORPHANED_MOTION') && s.base === 'IDENTIFYING' &&
    (s.probe?.silentTimeout === true || s.probe?.legacySyntax === true) && !s.probe.motionReported && s.live.machineClass !== 'held' && !s.live.vel && !s.live.hold &&
    !(s.live.stat !== undefined && s.live.stat >= 5 && s.live.stat <= 10)
    ? NO_IDENTIFICATION : null;
}

export function identificationAdvice(s: Partial<Pick<SessionSnapshot, 'probe'>>): string {
  const stop = 'Look at the machine: if it moves, use your E-stop.';
  return s.probe?.legacySyntax
    ? stop + ' When the machine is safe, disconnect and open Connect. Note your settings first. Updating resets them to defaults. Press Reset on the board, then immediately choose the port. Open Board → Firmware to update.'
    : stop;
}

export interface EventNotice {
  readonly kind: 'fault' | 'unexpected-response' | 'orphaned-motion' | 'alarm' | 'settings-defaulted';
  readonly title: string;
  readonly detail: string;
  readonly event: ReportEvent;
  /** The spindle and coolant may still be on: "Don't show this again" is not offered and not followed (MW-3). */
  readonly outputs?: true;
}

/** What the person did with the messages: the one they pressed OK on, and the kinds not to show again in this browser. */
export interface NoticeChoices {
  readonly seen: string | null;
  readonly hidden: readonly string[];
}

export const noticeKey = (n: EventNotice | null): string | null => (n === null ? null : `${n.kind}:${n.title}:${n.detail}`);

/** The notice that stands in the window. */
export function shownNotice(n: EventNotice | null, { seen, hidden }: NoticeChoices): EventNotice | null {
  return n === null || noticeKey(n) === seen || (!n.outputs && hidden.includes(n.kind)) ? null : n;
}

const ALARM_CLASSES = new Set(['alarm', 'shutdown', 'panic', 'softAlarm', 'interlock']);

export const UNEXPECTED_REPLY = 'The board sent an answer run did not expect.';

const CAUSE_TEXT: Readonly<Record<string, string>> = {
  bannerAfterReady: 'The board printed its start-up banner after it was ready: it reset.',
  resetLoop: 'The board kept resetting while it was being identified.',
  writeFailed: 'Writing to the port failed.',
  writeRefused: 'run’s own write check refused bytes it had built.',
  unexpectedResponse: UNEXPECTED_REPLY,
  footerRevisionChanged: 'The board’s answer format changed during the session.',
  exceptionReport: 'The board reported an internal exception.',
};

/** The notice to show for this snapshot, or null. FAULT first, then ORPHANED_MOTION, then an alarm. */
export function eventNotice(s: (Pick<SessionSnapshot, 'base' | 'overlays' | 'fault' | 'live'> & Partial<Pick<SessionSnapshot, 'notices' | 'probe' | 'outputsMayBeOn'>>) | null, history: string | null = null): EventNotice | null {
  if (s === null || s.base === 'NOT_CONNECTED') return null;
  const context = { state: s.base, overlays: [...s.overlays], line: typeof s.live.line === 'number' ? s.live.line : null, stat: typeof s.live.stat === 'number' ? s.live.stat : null };
  if (s.overlays.includes('FAULT')) return faultNotice(s, context);
  if (s.overlays.includes('ORPHANED_MOTION')) {
    const reason = unconfirmedMotion(s);
    if (reason !== null) return {
      kind: 'orphaned-motion',
      title: reason,
      detail: identificationAdvice(s),
      event: { code: 'ORPHANED_MOTION', message: reason, ...context },
    };
    return {
      kind: 'orphaned-motion',
      ...orphanWords(history),
      event: { code: 'ORPHANED_MOTION', message: 'The board had held or queued moves when this page connected.', ...context },
    };
  }
  const cls = s.live.machineClass;
  if (cls !== undefined && ALARM_CLASSES.has(cls)) {
    return {
      kind: 'alarm',
      title: 'The controller reports an alarm.',
      detail: alarmDetail(cls, s.notices),
      event: { code: `ALARM ${cls}`, message: `The controller reported machine state ${cls}.`, ...context },
    };
  }
  // TinyG 450.02+ (N61): stored settings that would not load now run on their defaults.
  const defaulted = s.notices?.settingsDefaulted;
  if (defaulted !== undefined) {
    return {
      kind: 'settings-defaulted',
      title: 'Some saved settings were reset to their defaults.',
      detail: `The board could not load them at start-up: ${defaulted.text.replace(/^Settings restored to defaults - /i, '')}. Check them in Board, All settings, before you run a job.`,
      event: { code: 'STATUS 118', message: `The board reset stored settings to their defaults: ${defaulted.text}`, ...context },
    };
  }
  return null;
}

/** The spindle and coolant come first while they may still be on. W12 stays alone, as in the strip: it says to use the E-stop now. */
function withOutputs(detail: string, mayBeOn: string | undefined): string {
  return mayBeOn === undefined || detail === w12() ? detail : `${mayBeOn} ${detail}`;
}

function faultNotice(s: Pick<SessionSnapshot, 'fault' | 'outputsMayBeOn'>, context: Omit<ReportEvent, 'message' | 'code'>): EventNotice {
  const cause = s.fault?.cause ?? 'unknown';
  const unexpected = cause === 'unexpectedResponse';
  const raw = s.fault?.detail ?? CAUSE_TEXT[cause] ?? 'The session stopped trusting the link.';
  const detail = raw.charAt(0).toUpperCase() + raw.slice(1);
  return {
    kind: unexpected ? 'unexpected-response' : 'fault',
    title: unexpected ? 'Unexpected response.' : 'Fault.',
    detail: withOutputs(unexpected ? UNEXPECTED_REPLY : detail, s.outputsMayBeOn),
    event: { code: `FAULT ${cause}`, message: CAUSE_TEXT[cause] === undefined ? raw : `${CAUSE_TEXT[cause]} (${raw})`, ...context },
    ...(s.outputsMayBeOn === undefined ? {} : { outputs: true as const }),
  };
}

function alarmDetail(cls: string, notices: SessionSnapshot['notices'] | undefined): string {
  if (notices?.limitHit) return notices.limitHit;
  const descent = notices?.probeNoContact;
  return cls === 'alarm' && descent !== undefined ? noContactBody(descent) : `Machine state: ${cls}.`;
}

function orphanWords(history: string | null) {
  return history
    ? { title: 'Job connection lost', detail: history }
    : { title: 'Motion this page did not send.', detail: 'Held or queued moves from a previous session.' };
}
