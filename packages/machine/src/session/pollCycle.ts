/** What a poll cycle is. Apart from the motion layer: the update page loads the reads of a stop (stopReads.ts) too. */

/** The polled reads of the motion layer, in order; the cycle is complete when the last one is answered. */
export const POLL_TOKENS: readonly string[] = Object.freeze(['stat', 'hold', 'vel', 'qr']);

/** Consecutive poll cycles that must agree (SAFETY §4.2). */
export const POLL_CONFIRMATIONS = 2;
