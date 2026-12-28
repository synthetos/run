import { describe, expect, it } from 'vitest';
import { send, type AnySim } from './firmwareRig.ts';
import { enSim, get, tgSim } from './helpers.ts';

// ---------------------------------------------------------------- the original reproductions, per model

describe('Independent review batch 14 reproductions, as written (review-models.mjs)', () => {
  const radius = (sim: AnySim): number => {
    send(sim, '{"aam":3}');
    send(sim, '{"ara":1}');
    // 572.96 degrees at F100 takes ~5.7 min (the original 70 s wait only covered 10 degrees)
    send(sim, 'G90 G21 G1 A10 F100', 400_000);
    expect(sim.device.snapshot().motionState).toBe('stop');
    return sim.device.snapshot().position[3];
  };
  const units = (sim: AnySim): unknown => {
    send(sim, 'G20');
    send(sim, 'G21 G1 X1 F100');
    return get(sim, 'feed');
  };
  const nearEqualLimits = (sim: AnySim): number[] => {
    sim.device.settings.setRam('sl', 1);
    sim.device.settings.setRam('xtn', 0);
    sim.device.settings.setRam('xtm', 0.000001);
    sim.device.setHomed(['x']);
    return send(sim, 'G1 X1 F100', 50);
  };

  it('[EN-AXIS-MODES] edge-next: {aam:3} {ara:1} G90 G21 G1 A10 ends near 572.9578 degrees, not 10', () => {
    expect(radius(enSim())).toBeCloseTo(572.9578, 3);
  });
  it('[TG-AXIS-MODES] 440.21: {aam:3} {ara:1} G90 G21 G1 A10 ends near 572.9578 degrees, not 10', () => {
    expect(radius(tgSim())).toBeCloseTo(572.9578, 3);
  });
  it('[EN-FEED-UNITS-ORDER] edge-next: G20 then G21 G1 X1 F100 reports feed 2540, not 100', () => {
    expect(units(enSim())).toBe(2540);
  });
  it('[TG-FEED-UNITS-ORDER] 440.21: G20 then G21 G1 X1 F100 reports feed 2540, not 100', () => {
    expect(units(tgSim())).toBe(2540);
  });
  it('[EN-SOFT-LIMITS] edge-next: sl=1, X homed, xtn=0, xtm=0.000001: G1 X1 F100 is accepted (no 220)', () => {
    expect(nearEqualLimits(enSim())).toEqual([0]);
  });
  it('[TG-SOFT-LIMITS] 440.21: sl=1, X homed, xtn=0, xtm=0.000001: G1 X1 F100 is accepted (no 220)', () => {
    expect(nearEqualLimits(tgSim())).toEqual([0]);
  });
  it('[EN-ARC-COINCIDENT] edge-next: G3 X0.000001 Y0 I0 J10 F100 is still running after 1 s (firmware full circle)', () => {
    const sim = enSim();
    send(sim, 'G3 X0.000001 Y0 I0 J10 F100', 1000);
    expect(sim.device.snapshot().motionState).toBe('run');
  });
});

// ---------------------------------------------------------------- leftover partial line, then the connect line

describe('a leftover partial line, a 0.5 s gap, then the connect line (bench 2, 2026-11-02: edge-next d254eb0b, 440.21 d0418390)', () => {
  // TinyG HIL diagnostic test_leftover_line_reconnect. [fragment, connect line, edge-next status or 'runs', 440.21 status or 'runs'].
  const TABLE: readonly (readonly [string, string, number | 'runs', number | 'runs'])[] = [
    ['G0 X0.5', '{sr:null}', 101, 102],
    ['G0 X0.', '{sr:null}', 101, 102],
    ['G0 X0.5', '{"sr":null}', 101, 'runs'],
    ['G0 X0.5 (rough', '{sr:null}', 'runs', 'runs'],
    ['G0 X0.5 ;rough', '{sr:null}', 'runs', 'runs'],
    ['G0 X0.5 (rough', '{"sr":null}', 'runs', 'runs'],
    ['G0 X0.5 ;rough', '{"sr":null}', 'runs', 'runs'],
  ];
  for (const [fragment, connectLine, en, tg] of TABLE) {
    for (const [name, make, expected] of [['edge-next', enSim, en], ['440.21', tgSim, tg]] as const) {
      it(`${name}: "${fragment}" + ${connectLine} ${expected === 'runs' ? 'runs' : `is rejected (${expected})`}; the reply has no "sr" key either way`, () => {
        const sim: AnySim = make();
        sim.clock.advance(2000);
        sim.host.take();
        sim.host.send(fragment);
        sim.clock.advance(500);
        sim.host.sendLine(connectLine);
        sim.clock.advance(5000);
        const lines = sim.host.take();
        const reply = JSON.parse(lines[0] as string) as { r: Record<string, unknown>; f: number[] };
        expect(Object.keys(reply.r)).toEqual([]);
        expect(reply.f[1]).toBe(expected === 'runs' ? 0 : expected);
        expect(sim.device.snapshot().position[0]).toBeCloseTo(expected === 'runs' ? 0.5 : 0, 3);
      });
    }
  }
});
