/** What the Zero card asks for besides the jog, and where it must not ask for a press this page does not offer. */
import type { ControlBlock } from './controlBlock.ts';
import type { JobUi } from './jobUi.ts';
import { severalSystems, systemBeforeZero, systemOffered, systemToWrite, zeroStops } from './zeroSystem.ts';

export interface ZeroAsk {
  /** The system to select before the next zero, as the button under Position says it. */
  readonly select: string | null;
  /** The file's systems when it cuts in more than one. */
  readonly systems: readonly string[];
  /** `check`: the zero buttons come back with the position (Check… in Position). `elsewhere`: another tab has them. */
  readonly press: 'here' | 'check' | 'elsewhere';
  /** A cut is past travel from the zero the file has now: it is not done, also when it was set here. */
  readonly stops: boolean;
  /** The system to write into the file's first part, which names none, before its other zeros can be set. */
  readonly unnamed: string | null;
}

export const PRESS_HERE: ZeroAsk = { select: null, systems: [], press: 'here', stops: false, unnamed: null };

export const writeSystemText = (system: string): string => `Write ${system} into the first part of the file, then open it again to set each zero.`;
export const WRITE_SYSTEM_WHY = 'The first part names no system, so it cuts in the one the board is in.';

/** "The file cuts in G54 and G55. Each has its own zero.", or null for a file with one. */
export function systemsText(systems: readonly string[]): string | null {
  if (systems.length < 2) return null;
  // `board`: the file's first part names no system, so it cuts in the one the board is in.
  const names = systems.map((system) => (system === 'board' ? "the board's system" : system));
  return `The file cuts in ${names.slice(0, -1).join(', ')} and ${names.at(-1) as string}. Each has its own zero.`;
}

export function zeroAsk(s: JobUi['snapshot'], block: ControlBlock | null): ZeroAsk {
  return {
    select: systemBeforeZero(s) ?? systemOffered(s),
    systems: severalSystems(s),
    press: block?.kind === 'observer' ? 'elsewhere' : block?.kind === 'unknown' ? 'check' : 'here',
    stops: zeroStops(s) !== null,
    unnamed: systemToWrite(s),
  };
}
