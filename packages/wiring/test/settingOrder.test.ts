import { expect, it } from 'vitest';
import { expectedSettings } from '../src/index.ts';
import { part, reference, setProps, V8, wire, withParts } from './fixtures.ts';

it.each([
  { dialect: 'tinyg-en', secondLow: true, polarity: ['spep=0'] },
  { dialect: 'tinyg-en', secondLow: false, polarity: [] },
  { dialect: 'tinyg-440', secondLow: true, polarity: [] },
] as const)('orders settings for direct and buffered relays on $dialect with second activeLow=$secondLow', ({ dialect, secondLow, polarity }) => {
  const diagram = withParts(reference(), [
    part('direct', 'relay', { activeLow: true }), part('driver', 'buffer'), part('second', 'relay', { activeLow: secondLow }),
  ], [wire('direct:sig', 'board:J6.3'), wire('driver:in', 'board:J6.3'), wire('driver:out', 'second:sig')]);
  const settings = (d: typeof diagram) => expectedSettings(d, V8, dialect).map(s => `${s.key}=${s.value}`);
  const axes = ['xsn=1', 'xsx=0', 'ysn=1', 'ysx=0', 'zsn=0', 'zsx=1', 'asn=0', 'asx=0'];
  expect(settings(diagram)).toEqual(['st=1', ...axes, ...polarity]);
  expect(settings(setProps(diagram, 'sx', { contact: 'NO' }))).toEqual([...axes, ...polarity]);
});
