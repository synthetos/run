import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { noiseFixture } from './noiseFixture.ts';

it('regenerates the independent Node transcripts byte for byte', () => {
  const bytes = readFileSync(new URL('fixtures/noise.json', import.meta.url), 'utf8');
  expect(JSON.stringify(noiseFixture(), null, 2) + '\n').toBe(bytes);
});
