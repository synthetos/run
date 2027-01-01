/** What the page sees of the lift. Nothing on a board that may not lift: there the snapshot is the same as without it. */
import type { SessionConfig, SessionState } from '../types.ts';
import { liftBuild } from './eligibility.ts';
import { homesAtTop, liftRange } from './target.ts';
import type { LiftBinding, LiftClosed } from './types.ts';

export type LiftOutcome = 'lifting' | 'atHeight' | 'unavailable';

export interface LiftView {
  /** The heights a lift may go to, machine mm; null when both ends of Z travel are not known. */
  readonly range: LiftBinding['travel'] | null;
  /** False: by its own settings this machine cannot home Z at its top, so it has no Automatic. Null: not read yet. */
  readonly homesAtTop: boolean | null;
  /** How the lift after the last Stop job stands. Absent when there was none to do. */
  readonly outcome?: LiftOutcome;
}

const AT_HEIGHT: ReadonlySet<LiftClosed> = new Set(['reached', 'atHeight']);

export function liftView(state: SessionState, config: SessionConfig | undefined): { readonly lift?: LiftView } {
  if (config === undefined || liftBuild(config, state) === null) return {};
  const outcome = liftOutcome(state);
  return { lift: Object.freeze({ range: liftRange(state), homesAtTop: homesAtTop(state), ...(outcome === undefined ? {} : { outcome }) }) };
}

function liftOutcome({ job, motion }: SessionState): LiftOutcome | undefined {
  if (motion?.phase === 'lift') return 'lifting';
  const lift = job?.lift;
  if (lift === undefined || job?.phase !== 'stopped') return undefined;
  return lift.state === 'closed' && AT_HEIGHT.has(lift.why) ? 'atHeight' : 'unavailable';
}
