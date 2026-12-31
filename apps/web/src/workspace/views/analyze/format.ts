/** Number and source words for the Analyze view (docs/design/ANALYZE.md slice 1). Short sentences. */
import type { AdvisorContext } from '@synthetos/advisor';
import { duration } from '../../jobUi.ts';

export const whole = (v: number): string => Math.round(v).toLocaleString('en-US');

/** A typed number with a thin space between thousands, as the readout wells show it. */
export function grouped(text: string): string {
  const [head, fraction] = text.split('.');
  const thousands = (head ?? '').replace(/\B(?=(\d{3})+(?!\d))/g, '\u2009');
  return fraction === undefined ? thousands : `${thousands}.${fraction}`;
}

/** A number rounded to whole units with thin spaces. */
export const spaced = (v: number): string => grouped(String(Math.round(v)));

function near(v: number, step: number, min: number, max: number): string {
  const unit = v >= step * 10 ? step : 1;
  const low = Math.ceil(min / unit), high = Math.floor(max / unit);
  // A narrow range may contain no round setting.
  if (low > high) return grouped(String(v));
  return spaced(Math.min(high, Math.max(low, Math.round(v / unit))) * unit);
}
export const tidyFeed = (v: number, max = Infinity): string => near(v, 10, 0, max);
export const tidyRpm = (v: number, min = 0, max = Infinity): string => near(v, 100, min, max);

export function displaySpeeds(value: { feed: number; rpm: number }, context: AdvisorContext) {
  const { spindle, maxFeed } = context.machine;
  return {
    feed: tidyFeed(value.feed, context.operation.kind === 'drill' ? maxFeed.z : maxFeed.xy),
    rpm: tidyRpm(value.rpm, spindle.minRpm, Math.min(spindle.maxRpm, context.toolMaxRpm ?? Infinity)),
  };
}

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
