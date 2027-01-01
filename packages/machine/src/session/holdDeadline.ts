import type { JogFeed } from './jogFeed.ts';
import { overrideView } from './overrides/model.ts';
import type { SessionState } from './types.ts';

// A rise above 100% changes the safe feed even if the rounded piece length stays the same.
export function phoneFeed(s: SessionState): number | null {
  const override = overrideView(s);
  return !override || override.busy ? null : override.standing.feed;
}

export function holdExpired(s: SessionState, jog: JogFeed, at: number): boolean {
  return at >= jog.until || (!!jog.phone && (at >= jog.phone.end || at > jog.phone.due + 50 || phoneFeed(s) !== jog.phone.percent));
}
