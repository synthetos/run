export type JogAxis = 'x' | 'y' | 'z' | 'a';

/** A jog being fed (SAFETY §4.5b, H50). */
export interface JogFeed {
  /** Only the first hold piece has priority for its immediate successor. */
  readonly awaitingFirstAck?: boolean;
  readonly axes: Readonly<Partial<Record<JogAxis, 1 | -1>>>;
  /** Distance still to feed per axis, mm; null for a hold jog (until released). */
  readonly remainingMm: number | null;
  readonly feed: number;
  /** Length of one piece, mm. */
  readonly pieceMm: number;
  /** When the page last renewed a hold jog. */
  readonly renewedAt: number;
}
