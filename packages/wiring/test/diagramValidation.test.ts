import { expect, it } from 'vitest';
import { parseDiagram, defaultProps } from '../src/index.ts';
import { reference, V8 } from './fixtures.ts';

it.each([
  { part: { kind: 'psu', id: 'psu', label: 'PSU', props: { unknown: 1, volts: -1 } },
    errors: ['parts[10].id duplicate psu', 'parts[10].props.unknown unknown', 'parts[10].props.volts out of range'] },
  { part: { kind: 'missing', id: 'board', label: 42, extra: true },
    errors: ['parts[10] unknown field extra', 'parts[10].id invalid', 'parts[10].kind invalid'] },
  { part: { kind: 'switch', id: 'extra', label: 'x'.repeat(65), props: [] },
    errors: ['parts[10].label must be a string of at most 64 characters', 'parts[10].props not an object'] },
])('collects errors in input order for $part.kind before checking wires', ({ part, errors }) => {
  const d = reference();
  const wire = { id: 'bad', from: 'missing:x', to: 'missing:x', color: 2, twisted: 'yes', shieldGroundEnd: 'zero' };
  const input = { ...d, extra: true, parts: [...d.parts, part], wires: [...d.wires, wire] };
  expect(parseDiagram(input, V8)).toEqual({ ok: false, errors: ['unknown field extra', ...errors,
    'wires[22].from names no pin', 'wires[22].to names no pin', 'wires[22] connects a pin to itself',
    'wires[22].color invalid', 'wires[22].twisted invalid', 'wires[22].shieldGroundEnd invalid'] });
});

it.each(['switch', 'psu', 'buffer'] as const)('fills omitted %s properties and preserves wire metadata', kind => {
  const d = reference();
  const part = { id: 'extra', kind, label: 'x'.repeat(64) };
  expect(parseDiagram({ ...d, parts: [...d.parts, part] }, V8)).toEqual({
    ok: true, diagram: { ...d, parts: [...d.parts, { ...part, props: defaultProps(kind) }] },
  });
});
