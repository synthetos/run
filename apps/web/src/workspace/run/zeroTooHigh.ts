/** The words for a job blocked only because Z zero was set above the stock. The machine session decides when that is. */
import type { JobSnapshot } from '../jobUi.ts';

type Report = NonNullable<JobSnapshot['report']>;

export const Z_ZERO_TOO_HIGH = Object.freeze({
  title: 'Z zero is too high.',
  body: 'Lower the tool to the stock and set Z again.',
});

export function zeroTooHigh(report: Report | null | undefined): boolean {
  return report?.blocked === true && report.travel?.block?.lowerZero === true;
}

export function zeroTooHighText(): string {
  return `${Z_ZERO_TOO_HIGH.title} ${Z_ZERO_TOO_HIGH.body}`;
}
