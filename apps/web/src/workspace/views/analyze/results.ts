/**
 * One operation's results as rows: the value, a mark, and words only where something needs a look
 * (docs/design/ANALYZE.md §3). A result from placeholder data never carries the ok mark. Pure.
 */
import { nearestDialSetting, THRESHOLDS, type Check, type CheckKind, type Comparison, type DialSetting, type OperationPlan } from '@synthetos/advisor';
import type { AdvisorRow } from '../../advisorModel.ts';
import { displaySpeeds, plainReason, spaced } from './format.ts';
import type { MarkKind } from './Mark.tsx';

export interface ResultRow {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  readonly unit: string;
  readonly mark: MarkKind | null;
  readonly words: string | null;
}

type GoodPlan = Extract<OperationPlan, { ok: true }>;
const chip = (v: number): string => String(Number(v.toFixed(3)));

export const goodPlan = (row: AdvisorRow): GoodPlan | null => (row.plan?.ok === true ? row.plan : null);

const needsLook = (checks: readonly Check[]): Check[] => checks.filter((c) => c.status === 'warn' || c.status === 'fail');

function checked(plan: GoodPlan | null, kinds: readonly CheckKind[]): Pick<ResultRow, 'mark' | 'words'> {
  if (plan?.comparison == null) return { mark: null, words: null };
  const found = plan.comparison.checks.filter((c) => kinds.includes(c.kind));
  const bad = needsLook(found);
  if (bad.length > 0) return { mark: 'warn', words: bad.map((c) => plainReason(c.reason.message)).join(' ') };
  const clear = !plan.provenance.placeholder && found.length > 0 && found.every((c) => c.status === 'ok');
  return { mark: clear ? 'ok' : null, words: null };
}

function chipRow(plan: GoodPlan, comparison: Comparison, material: string): ResultRow {
  const low = plan.levels.conservative.fz, high = plan.levels.aggressive.fz;
  const over = comparison.fz > high * (1 + THRESHOLDS.chiploadTolerance);
  const rubbing = needsLook(comparison.checks).some((c) => c.kind === 'rubbing');
  const words = over || rubbing ? `${over ? 'High' : 'Low'} for ${material}: ${chip(low)} to ${chip(high)}` : null;
  return { key: 'chip', label: 'Chip load', value: chip(comparison.fz), unit: 'mm per tooth', mark: words !== null ? 'warn' : plan.provenance.placeholder ? null : 'ok', words };
}

/** Limits on an answer the user gave: a row only when one needs a look. */
const ANSWERS: readonly (readonly [CheckKind, string])[] = [['frame-ap', 'Depth of cut'], ['frame-ae', 'Stepover'], ['deflection', 'Tool'], ['coolant', 'Coolant']];

function answerRows(comparison: Comparison): ResultRow[] {
  const bad = needsLook(comparison.checks);
  return ANSWERS.flatMap(([kind, label]) => bad.filter((c) => c.kind === kind)
    .map((c) => ({ key: kind, label, value: '', unit: '', mark: 'warn' as const, words: plainReason(c.reason.message) })));
}

/** The dial position nearest the file's speed. On a router the dial sets the speed, so a different one is stated. */
function spindleUnit(rpm: number, dial: readonly DialSetting[]): string {
  const position = nearestDialSetting(rpm, dial);
  if (position === null) return 'rpm';
  return `rpm, dial ${position.setting}${position.rpm === rpm ? '' : ` (${spaced(position.rpm)} rpm)`}`;
}

export function resultRows(row: AdvisorRow, material: string, dial: readonly DialSetting[]): ResultRow[] {
  const { feed, rpm, summary } = row.operation;
  const plan = goodPlan(row);
  const rows: ResultRow[] = [
    { key: 'feed', label: 'Feed', value: feed === null ? '—' : spaced(feed), unit: feed === null ? '' : 'mm/min', ...checked(plan, ['axis-max']) },
    { key: 'spindle', label: 'Spindle', value: rpm === null ? '—' : spaced(rpm), unit: rpm === null ? '' : spindleUnit(rpm, dial), ...checked(plan, ['spindle-range', 'spindle-power']) },
  ];
  if (plan?.comparison) rows.push(chipRow(plan, plan.comparison, material));
  const plunges = summary.regimes.filter((r) => r.kind === 'plunge' && r.feed !== null);
  // A drill only plunges: that feed is already the first row.
  if (plunges.length < summary.regimes.length) {
    const most = plunges.reduce<(typeof plunges)[number] | null>((a, b) => (a === null || b.mm > a.mm ? b : a), null);
    if (most?.feed != null) rows.push({ key: 'plunge', label: 'Plunge', value: spaced(most.feed), unit: 'mm/min', mark: null, words: null });
  }
  return plan?.comparison ? [...rows, ...answerRows(plan.comparison)] : rows;
}

/** The list's mark for an operation, or null while it still waits for answers. */
export function operationMark(row: AdvisorRow): MarkKind | null {
  const plan = goodPlan(row);
  if (plan?.comparison == null) return null;
  const { verdict, checks } = plan.comparison;
  if (verdict === 'too-aggressive' || verdict === 'rubbing' || needsLook(checks).length > 0) return 'warn';
  return verdict === 'within' && !plan.provenance.placeholder ? 'ok' : 'info';
}

/** A better feed and speed for a cut that needs a look, or null. Never from placeholder data. */
export function suggestion(row: AdvisorRow): string | null {
  const plan = goodPlan(row);
  if (row.context === null || plan === null || plan.provenance.placeholder || operationMark(row) !== 'warn') return null;
  const { feed, rpm } = displaySpeeds(plan.levels.balanced, row.context);
  return `Try ${feed} mm/min at ${rpm} rpm. Change it in your CAM program and save the file again.`;
}
