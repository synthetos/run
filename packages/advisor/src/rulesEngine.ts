import type { AdvisorEngine, JobRecord, Recommendation, Review, ReviewFinding, Suggestion, TelemetrySummary } from './engine.ts';
import type { AdvisorContext } from './types.ts';
import { LEVELS, planOperation, type Level, type OperationPlan } from './plan.ts';

const fp = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const pct = (v: number): string => `${Math.round(v * 100)} %`;
const mm3 = (v: number): string => v.toFixed(3);

/** The rules engine's recommendation for one level of a plan. */
export function toRecommendation(plan: Extract<OperationPlan, { ok: true }>, level: Level, engine = 'rules'): Recommendation {
  const l = plan.levels[level];
  const reasons = l.checks.filter((c) => c.status !== 'ok').map((c) => c.reason.message);
  if (l.limitedBy.length > 0) reasons.push(`Limited by: ${l.limitedBy.join(', ')}.`);
  reasons.push(...plan.notes);
  if (plan.provenance.placeholder) reasons.push(`Placeholder data (${plan.provenance.placeholderInputs.join(', ')}): not advice until sourced.`);
  return Object.freeze({
    level,
    rpm: l.rpm,
    feed: l.feed,
    reasons: Object.freeze(reasons),
    preview: false,
    placeholder: plan.provenance.placeholder,
    engine,
    ...(l.dial === null ? {} : { dialSetting: l.dial.setting }),
  });
}

/**
 * The rules coach (§6.2, §6.3 Advise): when the live chipload is under the
 * floor, slow the spindle so the chip is the target again at the speed the
 * machine actually reaches. The feed scales with it (the envelope's ratio
 * rule) but never below the velocity already reached, where it changes
 * nothing.
 */
export function rulesCoach(summary: TelemetrySummary, engine = 'rules'): Suggestion[] {
  const { estimate: e, programmed, targetChipload, floorChipload } = summary;
  if (e.status !== 'ok' || !(fp(targetChipload) && fp(floorChipload) && fp(programmed.feed) && fp(programmed.rpm))) return [];
  const fzLive = e.fzLive as number;
  const meanVel = e.meanVel as number;
  if (fzLive >= floorChipload) return [];
  const scale = Math.max((e.rpm * fzLive) / (targetChipload * programmed.rpm), meanVel / programmed.feed);
  const cause =
    e.cause === 'planner-starving'
      ? ' The planner is starving: segments are short or the stream is slow.'
      : e.cause === 'machine-limited'
        ? ' Acceleration and jerk cap the speed at corners and short moves.'
        : '';
  const reason =
    `Slow down: averaging ${pct(e.feedRatio as number)} of programmed feed. Chipload ${mm3(fzLive)} mm is below the ${mm3(floorChipload)} mm floor. ` +
    `Spindle ${Math.round(programmed.rpm * scale)} rpm (${pct(scale - 1)}) keeps the chips thick.${cause}`;
  return [Object.freeze({ scale, reason, preview: false, engine })];
}

/** The rules review (§6.6): programmed against achieved feed per operation, and the time lost. */
export function rulesReview(job: JobRecord, engine = 'rules'): Review {
  const findings: ReviewFinding[] = [];
  let lost = 0;
  let counted = 0;
  for (const op of job.operations) {
    if (!(fp(op.programmed.feed) && fp(op.achievedFeed) && fp(op.seconds))) {
      findings.push({ level: 'info', text: `${op.id}: not enough data to review.` });
      continue;
    }
    counted++;
    const ratio = Math.min(1, op.achievedFeed / op.programmed.feed);
    const opLost = op.seconds * (1 - ratio);
    lost += opLost;
    findings.push({
      level: ratio < 0.9 ? 'warn' : 'info',
      text: `${op.id} (${op.kind}): ${pct(ratio)} of programmed feed${opLost >= 1 ? `, about ${Math.round(opLost)} s lost` : ''}.`,
    });
  }
  const summary = counted === 0 ? 'No operations to review.' : `${counted} operation(s) reviewed; about ${Math.round(lost)} s lost to feeds the machine did not reach.`;
  return Object.freeze({ summary, findings: Object.freeze(findings.map((f) => Object.freeze(f))), preview: false, engine });
}

export class RulesEngine implements AdvisorEngine {
  readonly id = 'rules';
  readonly kind = 'rules';

  async available(): Promise<boolean> {
    return true;
  }

  /** Three recommendations, or none when the plan is refused (call `planOperation` for the reason). */
  async plan(ctx: AdvisorContext): Promise<Recommendation[]> {
    const plan = planOperation(ctx);
    return plan.ok ? LEVELS.map((level) => toRecommendation(plan, level, this.id)) : [];
  }

  async coach(summary: TelemetrySummary): Promise<Suggestion[]> {
    return rulesCoach(summary, this.id);
  }

  async review(job: JobRecord): Promise<Review> {
    return rulesReview(job, this.id);
  }
}
