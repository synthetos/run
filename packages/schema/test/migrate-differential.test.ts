import { deepStrictEqual } from 'node:assert/strict';
import { outcome } from '../../../test-fixtures/a16f520d/outcome.ts';
import * as baseline from '../../../test-fixtures/a16f520d/migrate.ts';
import fc from 'fast-check';
import { expect, it } from 'vitest';
import { readProfileValue } from '../src/profile/migrate.ts';
import { HASH_A, MACHINE_ID, v1File, v2Router } from './fixtures/profiles.ts';

const binding = fc.option(fc.record({
  family: fc.constantFrom('tinyg', 'g2core'), id: fc.constant('9H0000-AAA'), fb: fc.constantFrom(440.21, 101.06),
}));
const firmware = fc.option(fc.record({
  dialectId: fc.constantFrom('tinyg-440', 'tinyg-en', 'g2core-edge', 'tinyg-449-stock'),
  fb: fc.constantFrom(440.21, 101.06, 449.01), fv: fc.constantFrom(0.97, 0.99),
}));
const policy = fc.constantFrom('drain', 'hold-and-spindle-pause');
const legacy = fc.tuple(binding, firmware, fc.option(policy), fc.constantFrom('router', 'laser', 'plasma', 'custom'),
  fc.constantFrom('relay', 'none', 'pwm', 'ssr'), fc.option(fc.boolean())).map(([boundDevice, firmware, hostLossPolicy, type, kind, activeLow]) => ({
    schemaVersion: 1, id: MACHINE_ID, name: 'Router',
    ...(boundDevice === null ? {} : { boundDevice }), ...(firmware === null ? {} : { firmware }),
    machine: { type, axes: {}, spindle: { kind, ...(activeLow === null ? {} : { activeLow }) }, ...(hostLossPolicy === null ? {} : { hostLossPolicy }) },
  }));

const axis = (motor: number) => fc.record({
  motors: fc.constant([motor]),
  homeEnd: fc.constantFrom('min', 'max', 'none'),
  travelMm: fc.option(fc.integer({ min: 1, max: 100000 })),
  drive: fc.constantFrom({ kind: 'screw', pitch: 5, starts: 1 }, { kind: 'belt', pitch: 2, teeth: 20 },
    { kind: 'rotary', ratio: 4 }, { kind: 'unknown' }),
});
const geometry = fc.tuple(legacy, fc.record({ x: axis(1), y: axis(2), z: axis(3) }, { requiredKeys: ['x'] }))
  .map(([profile, axes]) => ({ ...profile, machine: { ...profile.machine, axes } }));

const settings = fc.record({
  schemaKey: fc.constantFrom(null, 'legacy', 'tinyg-en@a7489b79', 'tinyg@440.21'),
  deviceHash: fc.constantFrom(null, HASH_A, 'not-a-hash'), device: fc.constant({ xvm: 16000 }),
  draft: fc.record({ xvm: fc.integer({ min: 0, max: 20000 }) }),
});
const facts = fc.array(fc.record({ key: fc.constantFrom('switch.xmin', 'dir.x.verified', 'switch.zmax') }), { maxLength: 10 });
const metadata = fc.tuple(legacy, settings, facts, fc.constantFrom(null, 'abcdef1', 'bad sha'))
  .map(([profile, settings, facts, sha]) => ({ ...profile, facts, settings, createdWith: { sha } }));

const versions = fc.oneof(fc.jsonValue(), fc.tuple(fc.constantFrom(0, 1, 2, 3), fc.boolean())
  .map(([schemaVersion, current]) => ({ ...(current ? v2Router() : v1File()), schemaVersion })));

it.each([
  ['binding and policy', legacy],
  ['axis geometry', geometry],
  ['settings and dropped facts', metadata],
  ['version dispatch', versions],
] as const)('matches the pre-split profile reader for %s', (_, corpus) => {
  expect(baseline.readProfileValue).not.toBe(readProfileValue);
  fc.assert(fc.property(corpus, input => {
    const before = outcome(() => baseline.readProfileValue(structuredClone(input)));
    deepStrictEqual(outcome(() => readProfileValue(structuredClone(input))), before);
  }), { seed: 0x16f520d, numRuns: 128 });
});
