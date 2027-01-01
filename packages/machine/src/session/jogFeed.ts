import type { Shifted } from './liveState.ts';
import type { ReadValue } from './readTypes.ts';

export type JogAxis = 'x' | 'y' | 'z' | 'a';

export interface PendantOwner {
  readonly pendantId: string;
  readonly n: number;
  readonly gesture: number;
}

export interface JogContext {
  readonly repeatPhoneStop?: number | undefined;
  readonly phoneRefusal?: 'slowBoard' | 'late';
  readonly jogOwner?: PendantOwner | 'page';
  readonly jog: JogFeed | null;
  /** Shared only by a jog and its first piece, including while a stop awaits the answer. */
  readonly firstJogPiece?: object;
  /** A Stop job (of a jog or of anything else) whose M5 or M9 got no answer or was refused: it does not say they are off. */
  readonly outputsUnconfirmed?: true;
  /** `change`: its line was written and got no answer. */
  readonly changeUnanswered?: true;
  /** `change`: the position was known when it was pressed. */
  readonly positionKnown?: true;
  /** `change`: G92 as read before the press. A read answered while the change runs may already show the new one. */
  readonly temporaryBefore?: ReadValue | undefined;
  /** `change`, a Set zero: `G92.1` goes before its line (clearFirst.ts). `done`: the board took it. */
  readonly clearFirst?: 'due' | 'done';
  /** `change`: the `G92.1` once a job was stopped. Nobody pressed it. */
  readonly afterStop?: true;
  /** `change`, a Set zero under a G92: what was kept before it, should the board not take it (shiftedZeros.ts). */
  readonly before?: { readonly shifted: Shifted };
}

export type JogIntent =
  | { readonly intent: 'jog'; readonly owner?: string | PendantOwner; readonly holdId?: string; readonly until?: number; readonly axes: Readonly<Partial<Record<JogAxis, 1 | -1>>>; readonly distanceMm: number | null; readonly feed: number }
  | { readonly intent: 'jog'; readonly renew: true; readonly owner: string; readonly holdId: string }
  | { readonly intent: 'jog'; readonly renew: true; readonly owner: PendantOwner; readonly until: number; readonly holdId?: never };

export function copyOwner(owner: JogFeed['owner']) {
  return typeof owner === 'object' ? { ...owner } : owner;
}

export function sameOwner(a: JogFeed['owner'], b: JogFeed['owner']): boolean {
  if (typeof a !== 'object' || typeof b !== 'object') return a === b;
  return a.pendantId === b.pendantId && a.n === b.n && a.gesture === b.gesture;
}

/** A jog being fed (SAFETY §4.5b, H50). */
export interface JogFeed {
  readonly phone?: { readonly percent: number; readonly count: number; readonly fullAt: number; readonly due: number; readonly end: number };
  readonly bounds: readonly { axis: JogAxis; start: number; delta: number; edge: number | null }[];
  readonly sent: number;
  readonly owner: PendantOwner | string | undefined;
  readonly holdId: string | undefined;
  readonly axes: Readonly<Partial<Record<JogAxis, 1 | -1>>>;
  /** Distance still to feed per axis, mm; null for a hold jog (until released). */
  readonly remainingMm: number | null;
  readonly feed: number;
  /** Length of one piece, mm; 0 while a hold jog waits for the `fr` it is sized from (motion/jogSpeed.ts). */
  readonly pieceMm: number;
  /** When the owner last renewed a hold jog. */
  readonly until: number;
  readonly renewedAt: number;
}
