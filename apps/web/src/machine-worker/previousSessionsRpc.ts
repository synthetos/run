/** What an `open` request says about unfinished sessions (SAFETY §4.6): the boards they name, and which boards were settled since. */
import { MAX_BOARD_ID_LENGTH } from './flashRpc.ts';

/** More unfinished sessions than this are treated as unknown boards. */
export const MAX_PREVIOUS_BOARDS = 256;

export interface PreviousSessions {
  /** The boards the markers name. */
  readonly previousBoards?: readonly string[];
  /** Pairs: a board in `previousBoards`, and a board every marker of it was settled for. A missing pair leaves the marker counting. */
  readonly settledBoards?: readonly (readonly [marked: string, settled: string])[];
}

export function isBoardId(id: unknown): id is string {
  return typeof id === 'string' && !!id.trim() && id.length <= MAX_BOARD_ID_LENGTH;
}

/** A plain list within the limit; null for anything else. */
function plainList(value: unknown): unknown[] | null {
  return Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype && value.length <= MAX_PREVIOUS_BOARDS ? Array.from(value as unknown[]) : null;
}

export function boardIds(value: unknown): string[] | null {
  const ids = plainList(value);
  return ids !== null && ids.every(isBoardId) ? ids : null;
}

function parsePairs(value: unknown, boards: readonly string[]): NonNullable<PreviousSessions['settledBoards']> | null {
  const out: (readonly [string, string])[] = [];
  for (const entry of plainList(value) ?? [null]) {
    const pair = boardIds(entry);
    if (pair?.length !== 2 || !boards.includes(pair[0]!)) return null;
    out.push(Object.freeze([pair[0]!, pair[1]!] as const));
  }
  return Object.freeze(out);
}

/** The boards come only with a session that did not end, and the pairs only with the boards. Null: not a valid request. */
export function parsePreviousSessions(data: Readonly<Record<string, unknown>>): PreviousSessions | null {
  const { previousSessionEnded: ended, previousBoards, settledBoards } = data;
  if (ended !== undefined && typeof ended !== 'boolean') return null;
  if (previousBoards === undefined) return settledBoards === undefined ? {} : null;
  const boards = boardIds(previousBoards);
  if (ended !== true || boards === null || boards.length === 0) return null;
  const known = { previousBoards: Object.freeze(boards) };
  if (settledBoards === undefined) return known;
  const pairs = parsePairs(settledBoards, boards);
  return pairs === null ? null : { ...known, settledBoards: pairs };
}
