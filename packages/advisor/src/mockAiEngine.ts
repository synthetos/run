import type { AdvisorEngine, JobRecord, Recommendation, Review, Suggestion, TelemetrySummary } from './engine.ts';
import type { AdvisorContext } from './types.ts';

export const MOCK_AI_LABEL = 'AI assistant (preview)';

/** Canned output, labelled as a preview. It calls no model and reads nothing from its inputs. */
export class MockAiEngine implements AdvisorEngine {
  readonly id = 'mock-ai';
  readonly kind = 'ai';
  readonly label = MOCK_AI_LABEL;

  async available(): Promise<boolean> {
    return true;
  }

  async plan(_ctx: AdvisorContext): Promise<Recommendation[]> {
    return [
      {
        level: 'balanced',
        rpm: 18_000,
        feed: 1200,
        reasons: [`${MOCK_AI_LABEL}: canned example output, not advice.`],
        preview: true,
        placeholder: true,
        engine: this.id,
      },
    ];
  }

  async coach(_summary: TelemetrySummary): Promise<Suggestion[]> {
    return [{ scale: 0.9, reason: `${MOCK_AI_LABEL}: canned example suggestion.`, preview: true, engine: this.id }];
  }

  async review(_job: JobRecord): Promise<Review> {
    return {
      summary: `${MOCK_AI_LABEL}: canned example review. No model was called.`,
      findings: [{ level: 'info', text: 'Canned preview output.' }],
      preview: true,
      engine: this.id,
    };
  }
}
