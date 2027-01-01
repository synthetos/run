/** Types of the Z zero at a manual tool change (toolZero.ts); a leaf, so the session's own types can hold them. */
import type { Wcs, ZeroSetByFile } from '@synthetos/safety';
import type { Axis } from './liveState.ts';
import type { ReadValue } from './readTypes.ts';

/** Kept with the tool change the job stopped at. */
export interface ToolZeroState {
  /** The systems whose Z zero the file moves by from here up to the next tool change; absent when there is none. */
  readonly zSystems?: readonly Wcs[];
  /** The first line from here up to the next tool change with which the file sets Z itself; absent when there is none. */
  readonly zSetBy?: ZeroSetByFile;
  /** Z was zeroed at this stop, in this system (1..6). */
  readonly zeroed?: number;
  /** The read-back of that zero came and holds it. A read asked for by anything else does not count. */
  readonly zeroRead?: boolean;
}

/** Z was zeroed at the tool change on file line `line`, in `system` (1..6); `offsets` is what was read back after it. */
export interface ZeroedChange {
  readonly line: number;
  readonly system: number;
  readonly offsets: Readonly<Record<string, ReadValue>>;
  /** The line of the later change the job resumes at, when Z was not zeroed there. */
  readonly resumed?: number;
}

/** Kept with the job. */
export interface JobZero {
  /** The last Z zero of each system at a tool change that the job went on with. It counts until that system has another. */
  readonly lastZeros?: readonly ZeroedChange[] | undefined;
}

export type AxisGroup = Readonly<Partial<Record<Axis, number>>>;

/** For the page, when Z zero does not simply go to the active system. */
export interface ToolZeroView {
  readonly system: Wcs | null;
  /** Work position in `system`, and its saved offset; null until the offsets are read at the stop. */
  readonly work: AxisGroup | null;
  readonly offset: AxisGroup | null;
  /** Why Z cannot be zeroed here. */
  readonly refusal: string | null;
}
