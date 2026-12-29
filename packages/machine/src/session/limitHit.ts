import type { SessionState } from './types.ts';
import { typedNotice } from './typedNotice.ts';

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
  let reason = SOFT_LIMIT;
  if (typed && pending?.intent === 'typedMove' && pending.line && typed.pieces.includes(pending.line)) {
    reason = TYPED_SOFT_LIMIT;
    typedNotice(t, { kind: 'refused', line: typed.line, text: reason, at });
  }
  t.set({ notices: { ...t.s.notices, limitHit: reason } });
  return reason;
}

/** A reset or a verified exit from alarm retires the limit diagnosis. */
export function retireLimit(t: LimitTx): void {
  if (!t.s.notices.limitHit) return;
  const { limitHit: _cleared, ...notices } = t.s.notices;
  t.set({ notices });
}
