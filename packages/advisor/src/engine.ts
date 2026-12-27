/**
 * The engine seam (MACHINING_ASSISTANT §5.3; §1 principles 2 and 3).
 *
 * - `AdvisorEngine` is the interface of §5.3: `plan` before the job,
 *   `coach` periodically (never in the real-time loop), `review` after it.
 * - `RulesEngine` is the default: local, offline and deterministic.
 * - `MockAiEngine` returns canned output, clearly labelled
 *   "AI assistant (preview)". No model is called; a `CloudAiEngine` (later)
 *   calls an AI model (configured in the Worker) through the Worker, never from this package.
 * - `GuardedEngine` wraps ANY engine. AI proposes, rules decide: whatever an
 *   engine returns is checked against a schema (structured data only, never
 *   free text turned into commands), its numbers are bounded (plan values to
 *   the machine and tool limits; live suggestions through the §6.4 envelope,
 *   `decideOverride`), its preview and placeholder flags are forced on for
 *   AI output, and its engine name is the engine's own. A throwing,
 *   malformed or malicious engine yields refusals, never a value outside the
 *   envelope.
 */
import { validateSchema } from '@synthetos/schema/json-schema';
import { decideOverride, type EnvelopeDecision, type EnvelopeInput, type OverrideState } from './envelope.ts';
import type { LiveEstimate } from './live.ts';
import type { Level } from './plan.ts';
import { MAX_ENGINE_ITEMS, RECOMMENDATION_SCHEMA, REVIEW_SCHEMA, SUGGESTION_SCHEMA } from './schemas.ts';
import type { AdvisorContext, OperationKind, Programmed } from './types.ts';

export interface Recommendation {
  readonly level: Level;
  readonly rpm: number;
  readonly feed: number;
  readonly reasons: readonly string[];
  /** Preview output (any AI engine): shown as such, never as advice. */
  readonly preview: boolean;
  /** Computed from at least one placeholder value: shown with the flag, never as advice. */
  readonly placeholder: boolean;
  readonly engine: string;
  readonly dialSetting?: string;
}

/** A proposed live change: a scale, a feed or a spindle speed (the envelope makes it one joint scale). */
export interface Suggestion {
  readonly scale?: number;
  readonly feed?: number;
  readonly rpm?: number;
  readonly reason: string;
  readonly preview: boolean;
  readonly engine: string;
}

/** What `coach` sees: the live estimate and the targets, never a raw stream. */
export interface TelemetrySummary {
  readonly estimate: LiveEstimate;
  readonly programmed: Programmed;
  /** Target chipload, mm/tooth. */
  readonly targetChipload: number;
  /** Below this chipload the rules suggest slowing down, mm/tooth. */
  readonly floorChipload: number;
}

export interface JobOperationRecord {
  readonly id: string;
  readonly kind: OperationKind;
  readonly programmed: Programmed;
  /** The mean feed the machine achieved, mm/min. */
  readonly achievedFeed: number;
  readonly seconds: number;
}

export interface JobRecord {
  readonly operations: readonly JobOperationRecord[];
}

export interface ReviewFinding {
  readonly level: 'info' | 'warn';
  readonly text: string;
}

export interface Review {
  readonly summary: string;
  readonly findings: readonly ReviewFinding[];
  readonly preview: boolean;
  readonly engine: string;
}

export interface AdvisorEngine {
  readonly id: string;
  readonly kind: 'rules' | 'ai';
  available(): Promise<boolean>;
  /** Before the job. */
  plan(ctx: AdvisorContext): Promise<Recommendation[]>;
  /** Periodic, not real time. */
  coach(summary: TelemetrySummary): Promise<Suggestion[]>;
  /** After the job. */
  review(job: JobRecord): Promise<Review>;
}

const fp = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

export { MockAiEngine, MOCK_AI_LABEL } from './mockAiEngine.ts';
export { RulesEngine, rulesCoach, rulesReview, toRecommendation } from './rulesEngine.ts';

// --- The guard -------------------------------------------------------------

export type BoundLimit = 'spindle-max' | 'tool-max' | 'spindle-min' | 'axis-max';

export interface BoundRecommendation extends Recommendation {
  readonly clampedBy: readonly BoundLimit[];
}

export interface EngineRefusal {
  /** The item's index, or -1 for the whole call. */
  readonly index: number;
  readonly reason: string;
}

export interface GuardedPlan {
  readonly engine: string;
  readonly recommendations: readonly BoundRecommendation[];
  readonly refused: readonly EngineRefusal[];
}

export interface GuardedCoach {
  readonly engine: string;
  readonly decisions: readonly { readonly suggestion: Suggestion; readonly decision: EnvelopeDecision }[];
  readonly refused: readonly EngineRefusal[];
  /** The override state after the decisions (unchanged unless one applied or reset). */
  readonly state: OverrideState;
}

export interface GuardedReview {
  readonly engine: string;
  readonly review: Review | null;
  readonly refused: readonly EngineRefusal[];
}

/**
 * Why plan values cannot be bounded for this context (its limits are not
 * valid numbers, or the tool's maximum is below the spindle's minimum), or
 * null. The guard refuses the whole call rather than pass a value it cannot
 * bound.
 */
export function planLimitsProblem(ctx: AdvisorContext): string | null {
  const { spindle, maxFeed } = ctx.machine;
  const spindleOk = Number.isFinite(spindle.minRpm) && spindle.minRpm >= 0 && fp(spindle.maxRpm) && spindle.minRpm <= spindle.maxRpm;
  if (!spindleOk || !fp(maxFeed.xy) || !fp(maxFeed.z)) return 'The machine limits are not valid numbers, so no engine value can be bounded.';
  if (ctx.toolMaxRpm !== undefined && !(fp(ctx.toolMaxRpm) && ctx.toolMaxRpm >= spindle.minRpm)) {
    return "The tool's maximum speed is not a number at or above the spindle minimum, so no engine value can be bounded.";
  }
  return null;
}

/** Bounds a plan value to the spindle's range, the tool's maximum and the axis maximum (limits checked by `planLimitsProblem`). */
export function boundRecommendation(rec: Recommendation, ctx: AdvisorContext): BoundRecommendation {
  const { spindle, maxFeed } = ctx.machine;
  const clampedBy: BoundLimit[] = [];
  let rpm = rec.rpm;
  if (ctx.toolMaxRpm !== undefined && ctx.toolMaxRpm < spindle.maxRpm && rpm > ctx.toolMaxRpm) {
    rpm = ctx.toolMaxRpm;
    clampedBy.push('tool-max');
  } else if (rpm > spindle.maxRpm) {
    rpm = spindle.maxRpm;
    clampedBy.push('spindle-max');
  }
  if (rpm < spindle.minRpm) {
    rpm = spindle.minRpm;
    clampedBy.push('spindle-min');
  }
  const feedMax = ctx.operation.kind === 'drill' ? maxFeed.z : maxFeed.xy;
  let feed = rec.feed;
  if (feed > feedMax) {
    feed = feedMax;
    clampedBy.push('axis-max');
  }
  return Object.freeze({ ...rec, rpm, feed, clampedBy: Object.freeze(clampedBy) });
}

type Settled<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };

async function settle<T>(call: () => Promise<T>): Promise<Settled<T>> {
  try {
    return { ok: true, value: await call() };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: `The engine failed: ${detail.slice(0, 200)}` };
  }
}

function schemaReason(errors: readonly { path: string; message: string }[]): string {
  return `Not a valid engine result: ${errors
    .slice(0, 3)
    .map((e) => `${e.path || '/'} ${e.message}`)
    .join('; ')}`;
}

/** Valid items of a list result, and refusals for the rest. */
function readList<T>(value: unknown, schema: Parameters<typeof validateSchema>[0]): { items: { index: number; item: T }[]; refused: EngineRefusal[] } {
  if (!Array.isArray(value)) return { items: [], refused: [{ index: -1, reason: 'The engine did not return a list.' }] };
  const items: { index: number; item: T }[] = [];
  const refused: EngineRefusal[] = [];
  value.forEach((item: unknown, index) => {
    if (index >= MAX_ENGINE_ITEMS) {
      refused.push({ index, reason: `More than ${MAX_ENGINE_ITEMS} items: ignored.` });
      return;
    }
    const errors = validateSchema(schema, item);
    if (errors.length > 0) refused.push({ index, reason: schemaReason(errors) });
    else items.push({ index, item: item as T });
  });
  return { items, refused };
}

export class GuardedEngine {
  readonly engine: AdvisorEngine;

  constructor(engine: AdvisorEngine) {
    this.engine = engine;
  }

  get id(): string {
    return this.engine.id;
  }

  /** AI output is always a preview and never counts as sourced. */
  get isAi(): boolean {
    return this.engine.kind !== 'rules';
  }

  async available(): Promise<boolean> {
    const r = await settle(() => this.engine.available());
    return r.ok && r.value === true;
  }

  async plan(ctx: AdvisorContext): Promise<GuardedPlan> {
    const limits = planLimitsProblem(ctx);
    if (limits !== null) return Object.freeze({ engine: this.id, recommendations: [], refused: [{ index: -1, reason: limits }] });
    const r = await settle(() => this.engine.plan(ctx));
    if (!r.ok) return Object.freeze({ engine: this.id, recommendations: [], refused: [{ index: -1, reason: r.reason }] });
    const { items, refused } = readList<Recommendation>(r.value, RECOMMENDATION_SCHEMA);
    const recommendations = items.map(({ item }) =>
      boundRecommendation({ ...item, engine: this.id, preview: item.preview || this.isAi, placeholder: item.placeholder || this.isAi }, ctx),
    );
    return Object.freeze({ engine: this.id, recommendations: Object.freeze(recommendations), refused: Object.freeze(refused) });
  }

  /**
   * Passes each valid suggestion through the envelope, in order, threading
   * the override state so that several suggestions in one call still obey
   * the rate limit. Forced returns to 100 % do not depend on an engine: the
   * caller runs `superviseOverride` on every status report.
   */
  async coach(summary: TelemetrySummary, envelope: EnvelopeInput): Promise<GuardedCoach> {
    const r = await settle(() => this.engine.coach(summary));
    if (!r.ok) return Object.freeze({ engine: this.id, decisions: [], refused: [{ index: -1, reason: r.reason }], state: envelope.state });
    const { items, refused } = readList<Suggestion>(r.value, SUGGESTION_SCHEMA);
    let state = envelope.state;
    const decisions = items.map(({ item }) => {
      const suggestion: Suggestion = Object.freeze({ ...item, engine: this.id, preview: item.preview || this.isAi });
      const proposal = { ...(item.scale === undefined ? {} : { scale: item.scale }), ...(item.feed === undefined ? {} : { feed: item.feed }), ...(item.rpm === undefined ? {} : { rpm: item.rpm }) };
      const decision = decideOverride({ ...envelope, state }, proposal);
      if (decision.kind === 'apply' || decision.kind === 'reset') state = decision.state;
      return Object.freeze({ suggestion, decision });
    });
    return Object.freeze({ engine: this.id, decisions: Object.freeze(decisions), refused: Object.freeze(refused), state });
  }

  async review(job: JobRecord): Promise<GuardedReview> {
    const r = await settle(() => this.engine.review(job));
    if (!r.ok) return Object.freeze({ engine: this.id, review: null, refused: [{ index: -1, reason: r.reason }] });
    const errors = validateSchema(REVIEW_SCHEMA, r.value);
    if (errors.length > 0) return Object.freeze({ engine: this.id, review: null, refused: [{ index: -1, reason: schemaReason(errors) }] });
    const review = r.value;
    return Object.freeze({ engine: this.id, review: Object.freeze({ ...review, engine: this.id, preview: review.preview || this.isAi }), refused: [] });
  }
}
