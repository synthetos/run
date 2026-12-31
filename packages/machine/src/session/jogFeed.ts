export type JogAxis = 'x' | 'y' | 'z' | 'a';

/** A jog being fed (SAFETY §4.5b, H50). */
export interface JogFeed {
  readonly bounds: readonly { axis: JogAxis; start: number; delta: number; edge: number | null }[];
  readonly sent: number;
  readonly owner: string | undefined;
  readonly holdId: string | undefined;
  readonly axes: Readonly<Partial<Record<JogAxis, 1 | -1>>>;
  /** Distance still to feed per axis, mm; null for a hold jog (until released). */
  readonly remainingMm: number | null;
  readonly feed: number;
  /** Length of one piece, mm; 0 while a hold jog waits for the `fr` it is sized from (motion/jogSpeed.ts). */
  readonly pieceMm: number;
  /** When the page last renewed a hold jog. */
  readonly renewedAt: number;
}
