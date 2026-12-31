import { TYPED_TEXT } from './typedNotice.ts';
import type { PendingRead, SessionState } from './types.ts';

/** Names the written line whose answer never came: "the stat read", or the line itself. */
export function unanswered(missed: PendingRead): string {
  return missed.line ?? `the ${missed.token} read`;
}

type UnsentWords = Readonly<Record<'notSent' | 'noAnswer', string>>;

/** For a press that is no move and has no check reads of its own: a spindle or coolant start, Clear alarm. */
export const OUTPUT_UNSENT: UnsentWords = Object.freeze({ notSent: 'Not sent.', noAnswer: 'Not sent: the board did not answer in time.' });

/**
 * Why nothing of a press was sent: the board did not answer (`noAnswer`), or the line itself was held back on a link
 * that answers (`notSent`).
 */
export function unsentText(s: SessionState, dropped: readonly PendingRead[], missed: PendingRead, words: UnsentWords = TYPED_TEXT): string {
  return dropped.includes(missed) && !s.overlays.includes('STALE') ? words.notSent : words.noAnswer;
}
