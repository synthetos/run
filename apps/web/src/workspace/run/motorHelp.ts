import type { JobUi } from '../jobUi.ts';

type Reasons = NonNullable<NonNullable<JobUi['snapshot']>['positionCount']['inhibitedReasons']>;

function names(axes: readonly string[]): string {
  const letters = axes.map(axis => axis.toUpperCase());
  return letters.length < 2 ? letters.join('') : letters.slice(0, -1).join(', ') + ' and ' + letters.at(-1);
}

/** The worker supplies the axes and the remedy. Only offer Home for a configured group. */
export function motorHelp(reasons: Reasons, configured: readonly string[]): string {
  const zero = reasons.filter(r => r.needsZero).map(r => r.axis);
  const position = reasons.filter(r => !r.needsZero && 'xyz'.includes(r.axis)).map(r => r.axis);
  const steps: string[] = [];
  if (zero.length) steps.push(`${names(zero)} must read 0.`);
  if (position.length) {
    const axes = names(position);
    const canHome = position.length === reasons.length && position.every(a => configured.includes(a));
    steps.push(canHome ? `Home ${axes}, or set ${position.length === 1 ? 'its' : 'their'} position.` : `Set the position of ${axes}.`);
  }
  for (const r of reasons) {
    if (r.axis === 'a') steps.push(r.remedy);
    if (r.axis === 'b' || r.axis === 'c') steps.push(r.axis.toUpperCase() + ': ' + r.remedy);
  }
  return steps.join(' ');
}

/** Rotary remedies already appear in the summary. Give the linear axes one shared action. */
export function zeroRemedy(reasons: Reasons, configured: readonly string[]): string[] {
  const axes = reasons.filter(r => r.needsZero && 'xyz'.includes(r.axis));
  const first = axes[0];
  if (!first) return [];
  return [axes.every(r => configured.includes(r.axis)) ? first.remedy : 'Set machine zero.'];
}
