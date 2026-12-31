/**
 * The router dial table: an even spread from the lowest to the highest speed, until the user types over a position.
 * A typed speed stays when the range or the number of positions changes. Saved as "1=10000,2=14000,…". Pure.
 */
import { routerDial, type AdvisorFields } from '../../advisorModel.ts';

export interface DialRow {
  readonly setting: string;
  readonly rpm: number;
}

const DEFAULT_POSITIONS = 6;
export const MAX_POSITIONS = 100;

function spread(low: number, high: number, count: number): DialRow[] {
  if (!Number.isFinite(low) || !Number.isFinite(high) || low <= 0 || high < low) return [];
  return Array.from({ length: count }, (_, i) => ({
    setting: String(i + 1),
    rpm: i === 0 ? low : i === count - 1 ? high : Math.round(low + (high - low) * i / (count - 1)),
  }));
}

export const evenSpread = (fields: AdvisorFields, count: number): DialRow[] => spread(Number(fields['minRpm']), Number(fields['maxRpm']), count);

/** The saved table, or the even one until something is saved. */
export function dialRows(fields: AdvisorFields): DialRow[] {
  const saved = routerDial(fields);
  return saved.length > 0 ? saved : evenSpread(fields, DEFAULT_POSITIONS);
}

export const dialText = (rows: readonly DialRow[]): string => rows.map(({ setting, rpm }) => `${setting}=${rpm}`).join(',');

/** Per position: true when its speed is not the even one. */
export function editedRows(fields: AdvisorFields): boolean[] {
  const rows = dialRows(fields);
  const even = evenSpread(fields, rows.length);
  return rows.map((row, i) => row.rpm !== even[i]?.rpm);
}

/** An untouched table is even between its own ends, whatever the range says now. */
function typedRows(fields: AdvisorFields, rows: readonly DialRow[]): boolean[] {
  const own = spread(rows[0]?.rpm ?? NaN, rows[rows.length - 1]?.rpm ?? NaN, rows.length);
  if (rows.length > 2 && dialText(own) === dialText(rows)) return rows.map(() => false);
  return editedRows(fields);
}

function refill(before: AdvisorFields, after: AdvisorFields, count: number): string | null {
  const even = evenSpread(after, count);
  if (even.length === 0) return null;
  const rows = routerDial(before);
  const typed = typedRows(before, rows);
  return dialText(even.map((row, i) => {
    const old = rows[i];
    if (old === undefined) return row;
    return typed[i] === true ? old : { setting: old.setting, rpm: row.rpm };
  }));
}

/** The table with `count` positions, or null when it cannot be filled. */
export function withPositions(fields: AdvisorFields, count: number): string | null {
  return Number.isInteger(count) && count >= 2 && count <= MAX_POSITIONS ? refill(fields, fields, count) : null;
}

const RANGE_KEYS = ['spindle', 'minRpm', 'maxRpm'];

/** One machine answer, with the dial table filled or spread again when the answer changes its range. */
export function withMachineAnswer(fields: AdvisorFields, key: string, value: string): AdvisorFields {
  const next = { ...fields, [key]: value };
  if (next['spindle'] !== 'dial-router' || !RANGE_KEYS.includes(key)) return next;
  const dial = refill(fields, next, routerDial(fields).length || DEFAULT_POSITIONS);
  return dial === null ? next : { ...next, dial };
}
