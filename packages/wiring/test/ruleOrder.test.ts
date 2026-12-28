import { describe, expect, it } from 'vitest';
import { estopAnalysis, exportFlags, rules } from '../src/index.ts';
import { V8, part, reference, setProps, wire, withParts } from './fixtures.ts';

describe('combined findings on the TinyG reference diagram', () => {
  it.each([
    { volts: 24, supply: [] },
    { volts: 30, supply: ['WR-VWARN'] },
    { volts: 36, supply: ['WR-VMAX'] },
  ])('orders shared-net and supply findings at $volts V', ({ volts, supply }) => {
    const d = withParts(setProps(reference(), 'psu', { volts }), [
      part('low', 'proximity', { supplyV: 5 }), part('high', 'proximity', { supplyV: 12 }),
    ], [
      wire('low:out', 'board:J7.3', { shielded: true }),
      wire('high:out', 'board:J7.3', { shielded: true }),
    ]);
    const findings = rules(d, V8, 'tinyg-en');
    expect(findings.map(f => f.rule)).toEqual(['WR-LEVEL', 'WR-COMMON-GND', 'WR-COMMON-GND', ...supply, 'WR-VMOT-RESET']);
    expect(findings[0]).toMatchObject({ severity: 'block', pins: ['J7.3'], parts: ['sx', 'low', 'high'] });
    expect(findings[0]?.message).toContain('high (');
    expect(findings[0]?.message).toContain('can put 12 V');
    expect(findings.slice(1, 3).map(f => f.parts)).toEqual([['low'], ['high']]);
  });

  it.each([
    { bypass: 'psu:L', broken: [false, false] },
    { bypass: 'vfd:L', broken: [false, false] },
  ])('tracks an alternate feed to $bypass across shared loads', ({ bypass, broken }) => {
    const d = withParts(reference(), [], [wire('mains:L', bypass)]);
    const es = estopAnalysis(d, V8);
    expect(es.loads.map(l => l.broken)).toEqual(broken);
    expect(exportFlags(rules(d, V8, 'tinyg-440'))).toEqual({ watermark: true, attestationBlocked: true, blocking: 0 });
  });
});

it('reports 230 V mains on a logic input', () => {
  const d = withParts(reference(), [], [wire('mains:L', 'board:J7.3')]);
  expect(rules(d, V8, 'tinyg-en').find(f => f.rule === 'WR-LEVEL')?.message).toContain('230 V');
});

it('reports series supplies before an ungrounded switch', () => {
  const base = reference();
  const d = { ...base, wires: base.wires.filter(w => w.from !== 'sx:com') };
  const s = withParts(d, [part('p1', 'psu'), part('p2', 'psu')], [wire('p1:-v', 'p2:+v')]);
  const ids = rules(s, V8, 'tinyg-en').map(f => f.rule).filter(r => r === 'WR-SERIES' || r === 'WR-COMMON-GND');
  expect(ids).toEqual(['WR-SERIES', 'WR-COMMON-GND']);
});

it('never applies the TinyG active-low rule to a Due output', async () => {
  const { ARDUINO_DUE_GSHIELD: board, emptyDiagram } = await import('../src/index.ts');
  const d = withParts(emptyDiagram(board.id), [part('r', 'relay', { activeLow: true })], [wire('board:D.12', 'r:sig')]);
  expect(rules(d, board, 'g2core').map(f => f.rule)).not.toContain('WR-ACTIVE-LOW');
});

it('does not back-feed the VFD through a PSU output', () => {
  const d = withParts(reference(), [part('extra', 'psu')], [wire('extra:+v', 'psu:+v')]);
  const analysis = estopAnalysis(d, V8);
  expect(analysis.loads.map(l => l.broken)).toEqual([false, true]);
});
