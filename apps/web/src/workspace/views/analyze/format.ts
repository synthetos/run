/** Number and source words for the Analyze view (docs/design/ANALYZE.md slice 1). Short sentences. */
import { duration } from '../../jobUi.ts';

export const whole = (v: number): string => Math.round(v).toLocaleString('en-US');

/** A typed number with a thin space between thousands, as the readout wells show it. */
export function grouped(text: string): string {
  const [head, fraction] = text.split('.');
  const thousands = (head ?? '').replace(/\B(?=(\d{3})+(?!\d))/g, '\u2009');
  return fraction === undefined ? thousands : `${thousands}.${fraction}`;
}

/** A whole number with thin spaces, exactly as the file states it. */
export const spaced = (v: number): string => grouped(String(Math.round(v)));

const near = (v: number, step: number): string => spaced(v >= step * 10 ? Math.round(v / step) * step : v);
/** Worked-out speeds, in every place that shows one: a feed to the nearest 10 mm/min, a spindle to the nearest 100 rpm. */
export const tidyFeed = (v: number): string => near(v, 10);
export const tidyRpm = (v: number): string => near(v, 100);

/** The advisor's reason with the page's own spelling and thousands. */
export const plainReason = (message: string): string =>
  message.replace(/chipload/g, 'chip load').replace(/\b\d{4,}(?=(\.\d+)? (mm\/min|rpm))/g, (digits) => grouped(digits));

export function mm(v: number): string {
  if (v > 0 && v < 1) return v < 0.001 ? String(Number(v.toPrecision(3))) + ' mm' : shortMm(v);
  return v >= 10_000 ? `${(v / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })} m` : `${whole(v)} mm`;
}

/** A short length with enough digits to mean something: 0.04 mm, 0.3 mm, 2.5 mm, 12 mm. */
export function shortMm(v: number): string {
  const digits = v < 0.01 ? 3 : v < 1 ? 2 : v < 10 ? 1 : 0;
  return `${Number(v.toFixed(digits)).toLocaleString('en-US', { maximumFractionDigits: 3 })} mm`;
}

export function time(seconds: number): string {
  if (seconds > 0 && seconds < 1) return String(Number(seconds.toPrecision(3))) + ' s';
  return duration(seconds);
}

export function plural(n: number, one: string, many: string): string {
  return `${whole(n)} ${n === 1 ? one : many}`;
}

export function lineRange(from: number, to: number): string {
  return from === to ? `Line ${whole(from)}` : `Lines ${whole(from)}–${whole(to)}`;
}
