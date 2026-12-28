import { expect, it } from 'vitest';
import { GuardedEngine, MockAiEngine, RulesEngine } from '../src/index.ts';

it('classifies unrounded feed ratios and rounds lost seconds only after summing', async () => {
  const programmed = { feed: 1000, rpm: 18_000 };
  const result = await new RulesEngine().review({
    operations: [
      { id: 'below', kind: 'profile', programmed, achievedFeed: 899, seconds: 4 },
      { id: 'edge', kind: 'profile', programmed, achievedFeed: 900, seconds: 4 },
      { id: 'above', kind: 'profile', programmed, achievedFeed: 1100, seconds: 4 },
    ],
  });
  expect(result.findings).toEqual([
    { level: 'warn', text: 'below (profile): 90 % of programmed feed.' },
    { level: 'info', text: 'edge (profile): 90 % of programmed feed.' },
    { level: 'info', text: 'above (profile): 100 % of programmed feed.' },
  ]);
  expect(result.summary).toBe('3 operation(s) reviewed; about 1 s lost to feeds the machine did not reach.');
});

it('keeps the canned review intact through the guard', async () => {
  const result = await new GuardedEngine(new MockAiEngine()).review({ operations: [] });
  expect(result).toEqual({
    engine: 'mock-ai',
    refused: [],
    review: {
      engine: 'mock-ai',
      preview: true,
      summary: 'AI assistant (preview): canned example review. No model was called.',
      findings: [{ level: 'info', text: 'Canned preview output.' }],
    },
  });
});
