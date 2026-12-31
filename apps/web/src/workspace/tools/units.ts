import { readNumber } from '../views/fields/readNumber.ts';

export type ToolUnit = 'mm' | 'in';
export const MM_PER_INCH = 25.4;
export function formatLength(mm: number, unit: ToolUnit): string {
  const value = unit === 'mm' ? mm : mm / MM_PER_INCH;
  const rounded = Number(value.toFixed(unit === 'mm' ? 3 : 4));
  // Keep tiny positive lengths in decimal notation so the editor can read them back.
  if (value > 0 && rounded === 0) return value.toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: 10 });
  return String(rounded);
}
/** Strict positive decimal, or (in inches) fraction and mixed fraction. Never accepts trailing junk. */
export function parseLength(raw: string, unit: ToolUnit): number | null {
  let n = readNumber(raw);
  if (n === null) {
    const m = unit === 'in' ? /^(?:(\d+)\s+)?(\d+)\/(\d+)$/.exec(raw.trim()) : null;
    if (m === null || Number(m[3]) === 0) return null;
    n = Number(m[1] ?? 0) + Number(m[2]) / Number(m[3]);
  }
  const mm = unit === 'in' ? n * MM_PER_INCH : n;
  return Number.isFinite(mm) && mm >= 0 ? mm : null;
}

/** Cutting data stays metric in storage; imperial values are display-only. */
export function formatChipload(mmPerTooth: number, unit: ToolUnit): string {
  return unit === 'in' ? formatLength(mmPerTooth, unit) : String(Number(mmPerTooth.toFixed(6)));
}
export function formatSurfaceSpeed(metresPerMinute: number, unit: ToolUnit): string {
  return unit === 'in' ? String(Math.round(metresPerMinute / 0.3048)) : String(metresPerMinute);
}
