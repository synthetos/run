import type { SessionState } from './types.ts';

type LimitTx = { s: SessionState; set(patch: Partial<SessionState>): void };

const SOFT_LIMIT = 'The board reported a soft limit.';
const TYPED_SOFT_LIMIT = 'The board refused part of this move because it exceeded a soft limit.';

export function isSoftLimit(s: SessionState, status: number): boolean {
  return s.dialect?.id === 'tinyg-en' && s.dialect.status.get(status)?.statusClass === 'softLimit';
}

export function motionRefusal(s: SessionState, line: string | undefined, status: number): string {
  if (isSoftLimit(s, status)) return s.notices.limitHit === TYPED_SOFT_LIMIT ? TYPED_SOFT_LIMIT : SOFT_LIMIT;
  const meaning = s.dialect?.status.get(status)?.meaning;
  return `The controller refused ${String(line)}${meaning === undefined ? '' : `: ${meaning}`} (status ${status}).`;
}

/** EN emits the exception before the refused piece's answer. Require a pending typed
 * piece, not just an open Terminal or a previous move's notice. */
export function recordSoftLimit(t: LimitTx, at: number): string {
  const typed = t.s.motion?.typed;
  const pending = t.s.expected[0] ?? t.s.writing;
  const notices = t.s.notices;
  if (typed && pending?.intent === 'typedMove' && pending.line && typed.pieces.includes(pending.line)) {
    // Publish both notices together without pulling Terminal helpers into the firmware-only worker.
    t.set({ notices: { ...notices, limitHit: TYPED_SOFT_LIMIT,
      typed: { kind: 'refused', line: typed.line, text: TYPED_SOFT_LIMIT, at } } });
    return TYPED_SOFT_LIMIT;
  }
  t.set({ notices: { ...notices, limitHit: SOFT_LIMIT } });
  return SOFT_LIMIT;
}

/** A reset or a verified exit from alarm retires the alarm diagnosis. */
export function retireAlarmNotices(t: LimitTx): void {
  if (!t.s.notices.limitHit && t.s.notices.probeNoContact === undefined) return;
  const { limitHit: _cleared, probeNoContact: _probe, ...notices } = t.s.notices;
  t.set({ notices });
}
