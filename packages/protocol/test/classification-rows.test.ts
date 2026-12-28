import { expect, it } from 'vitest';
import {
  buildProbeResult, classify, G2CORE_EDGE, NO_APPROVED_BUILDS, TINYG_440, TINYG_449_STOCK, TINYG_EN,
  type ApprovedBuild, type ProbeObservations,
} from '../src/index.ts';
import {
  EN_CAPABILITIES, G2_EDGE, NO_CAPABILITIES, observations, STOCK_449, TG_440, tinygIdentity,
} from './fixtures/probeFixtures.ts';

function probe(input: ProbeObservations) {
  const result = buildProbeResult(input);
  if (!result.ok) throw new Error(result.reason);
  return result.result;
}

const value = { body: '"spph":1', status: 0 };
const stub = { body: '', status: 17 };
const absent = { body: '"spph":null', status: 100 };

function edge(fb: number, spph: typeof value) {
  return observations({ ...tinygIdentity(String(fb)), ...EN_CAPABILITIES, spph }, 3);
}

const bench = { channel: 'bench', fbs: null, note: '' } as const;
const en: ApprovedBuild = { ...bench, dialect: 'tinyg-en', fb: 450.04, commit: 'a7489b79b2d886d872e019ff1e414f716de6638b' };
const tg: ApprovedBuild = { ...bench, dialect: 'tinyg-440', fb: 440.21, commit: 'd04183905470714254c24d299f6aad75f6bcbb7a' };

it.each([
  [edge(450.03, stub), { ...en, fb: 450.03 }, TINYG_EN, 'en-approved'],
  [edge(450.04, value), en, TINYG_EN, 'en-approved'],
  [edge(450.05, absent), { ...en, fb: 450.05 }, TINYG_EN, 'en-approved'],
  [TG_440(), tg, TINYG_440, 'tg440-approved'],
] as const)('reports the bench identity for $1.fb', (input, approval, dialect, reason) => {
  expect(classify(probe(input), { environment: 'staging', builds: [approval] })).toStrictEqual({
    dialect, reason, approval, mode: 'full', buildIdentity: 'fbOnly', upgradeOffer: dialect === TINYG_440,
    detail: `${dialect.label} fb ${approval.fb}, approved on the bench channel (commit not verifiable: the build reports no fbs, so every build reporting this fb matches (bench only))`,
  });
});

it.each([
  [450.03, value],
  [450.04, stub],
  [450.04, absent],
  [450.05, value],
] as const)('refuses a mismatched spph on approved fb %s (%j)', (fb, spph) => {
  const manifest = { environment: 'staging', builds: [{ ...en, fb }] } as const;
  expect(classify(probe(edge(fb, spph)), manifest)).toStrictEqual({
    dialect: null, mode: 'readOnly', reason: 'conflict', upgradeOffer: false,
    detail: `no dialect matches fb ${fb}, footer rev 3`,
  });
});

it.each([
  [TG_440(), TINYG_440, 'tg440-not-approved', 'this TinyG 440.21 build (fb 440.21) is not approved for this environment: read-only'],
  [edge(450.04, value), TINYG_EN, 'en-not-approved', 'this TinyG edge-next build (fb 450.04) is not approved for this environment: read-only'],
  [STOCK_449(), TINYG_449_STOCK, 'stock-449', 'stock TinyG edge-0.97 (fb 449.01) has no edge-next capability tokens: read-only, upgrade recommended'],
  [G2_EDGE(), G2CORE_EDGE, 'g2core-read-only', 'g2core 101.06 is read-only until g2 control ships'],
  [G2_EDGE('101.07'), null, 'g2core-unknown-build', 'g2core build 101.07 (footer rev 1) has no dialect'],
  [observations({ ...tinygIdentity('440.21'), ...NO_CAPABILITIES }, 'g2'), null, 'conflict',
    'matches TinyG 440.21 except its footer contract (' + Array<string>(11).fill('[1,0,12]').fill('[1,100,12]', 5).join(', ') + '): read-only'],
] as const)('preserves the read-only explanation for $2', (input, dialect, reason, detail) => {
  const upgradeOffer = dialect === TINYG_440 || dialect === TINYG_449_STOCK;
  expect(classify(probe(input), NO_APPROVED_BUILDS)).toStrictEqual({ dialect, mode: 'readOnly', reason, detail, upgradeOffer });
});

it('excludes fb 103 when no other g2 signal is present', () => {
  const board = { ...probe(G2_EDGE('103')) };
  delete board.hp;
  delete board.fv;
  expect(classify(board, NO_APPROVED_BUILDS).reason).toBe('conflict');
});

it.each([
  ['wrong TinyG hardware', { ...probe(TG_440()), hp: 2 }, 'conflict'],
  ['stock upper bound', { ...probe(STOCK_449()), fb: 450 }, 'conflict'],
  ['wrong g2 banner', { ...probe(G2_EDGE()), banner: 'bare-sr' }, 'g2core-unknown-build'],
  ['missing footer evidence', { ...probe(TG_440()), footers: [] }, 'conflict'],
] as const)('checks %s before granting a dialect', (_, board, reason) => {
  expect(classify(board, NO_APPROVED_BUILDS)).toMatchObject({ dialect: null, mode: 'readOnly', reason });
});
