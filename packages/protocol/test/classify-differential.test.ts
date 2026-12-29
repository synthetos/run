import { classify } from '../src/dialects/classify.ts';
import * as baseline from '../../../test-fixtures/a16f520d/classify.ts';
import { outcome } from '../../../test-fixtures/a16f520d/outcome.ts';
import fc from 'fast-check';
import { expect, it } from 'vitest';
import type { ApprovedBuilds, Footer, ProbeObservations, ProbeResult } from '../src/index.ts';
import { buildProbeResult } from '../src/index.ts';
import { EN_450, G2_EDGE, STOCK_449, TG_440 } from './fixtures/probeFixtures.ts';

function probe(transcript: ProbeObservations): ProbeResult {
  const parsed = buildProbeResult(transcript);
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.result;
}

const en = probe(EN_450());
const incomplete = fc.tuple(fc.constantFrom(en, probe(G2_EDGE())), fc.subarray(['fb', 'hp', 'fv'], { minLength: 1 }))
  .map(([source, keys]) => {
    const copy = { ...source };
    for (const key of keys) Reflect.deleteProperty(copy, key);
    return copy;
  });
const board = fc.oneof(incomplete, fc.constantFrom(en, probe(TG_440()), probe(STOCK_449()), probe(G2_EDGE()),
  { ...en, fb: 450.04, spph: 'value' } as const, { ...en, fb: 450.05, spph: 'unrecognized' } as const));
const footer = fc.constantFrom<Footer>(
  { rev: 1, status: 0, field3: 12, raw: [1, 0, 12] },
  { rev: 1, status: 0, field3: 12, checksum: 23, raw: [1, 0, 12, 23] },
  { rev: 2, status: 7, field3: 11, raw: [2, 7, 11] },
  { rev: 3, status: 0, field3: 11, raw: [3, 0, 11] },
);
const variation: fc.Arbitrary<Partial<ProbeResult>> = fc.oneof(
  fc.record({ fb: fc.constantFrom(99, 100, 101.06, 102.99, 103, 399.99, 400, 440.21, 448.99, 449, 449.99,
    450, 450.03, 450.04, 450.05, 450.06, 450.07, 450.08) }),
  fc.record({ hp: fc.constantFrom(1, 2, 'ArduinoDue'), fv: fc.constantFrom(0.97, 0.98, 0.99) }),
  fc.record({ banner: fc.constantFrom('r-footer', 'bare-sr', 'none'), footerRev: fc.constantFrom(1, 2, 3) }),
  fc.record({ spph: fc.constantFrom('stubbed', 'unrecognized', 'value', 'other') }),
  fc.constant({ footers: null } as unknown as Partial<ProbeResult>),
  fc.record({ footers: fc.array(footer, { maxLength: 4 }) }),
  fc.record({ conflicts: fc.array(fc.string({ maxLength: 20 }), { maxLength: 3 }) }),
  fc.record({ fbs: fc.constantFrom('build-hash', 'other-hash') }),
  fc.constant({ tokens: { ...en.tokens, spep: 'other' } }),
);

function manifest(p: ProbeResult, source: string): ApprovedBuilds {
  const build = {
    dialect: p.fb === 440.21 ? 'tinyg-440' : 'tinyg-en', fb: p.fb ?? 0, fbs: p.fbs ?? null,
    commit: 'a'.repeat(40), note: '', channel: 'bench',
  } as const;
  switch (source) {
    case 'bench': return { environment: 'staging', builds: [build] };
    case 'trusted': return { environment: 'production', builds: [
      { ...build, source, imageSha256: 'b'.repeat(64), boardId: '0BENCH-TWO' },
    ] };
    case 'release-list': return { environment: 'production', builds: [
      { ...build, source, channel: 'release', hv: 8, supportByVersion: true },
    ] };
    default: return { environment: null, builds: [] };
  }
}

it('matches a16f520d across dialect rows, firmware thresholds, footer evidence and approvals', () => {
  expect(baseline.classify).not.toBe(classify);
  const reasons = new Set<string>();
  const changes = fc.array(variation, { maxLength: 3 });
  const approval = fc.constantFrom('bench', 'trusted', 'release-list', 'none');
  fc.assert(fc.property(board, changes, approval, (base, patches, source) => {
    const p = patches.reduce<ProbeResult>((current, patch) => ({ ...current, ...patch }), base);
    const builds = manifest(p, source);
    const expected = outcome(() => {
      const result = baseline.classify(p, builds);
      reasons.add(result.reason);
      return result;
    });
    expect(outcome(() => classify(p, builds))).toStrictEqual(expected);
  }), { seed: 0x16f520d, numRuns: 2000 });
  expect(reasons).toEqual(new Set(['en-approved', 'en-not-approved', 'tg440-approved', 'tg440-not-approved',
    'stock-449', 'g2core-read-only', 'g2core-unknown-build', 'conflict']));
});
