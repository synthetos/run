import type { PendingRead } from './types.ts';

/** Names the written line whose answer never came: "the stat read", or the line itself. */
export function unanswered(missed: PendingRead): string {
  return missed.line ?? `the ${missed.token} read`;
}
