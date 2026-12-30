/**
 * Finer behaviour of both firmware models: G-code word rules, offsets and
 * units, verbosity and syntax settings, report options, faults that reach the
 * device, and the loud ModelGapError for anything not modelled.
 */
import { describe, expect, it } from 'vitest';
import { ModelGapError } from '../src/firmware/common.ts';
import { enSim, exceptions, get, replies, reports, statuses, tgSim } from './helpers.ts';
import * as enWords from './enWords.ts';
import * as enJson from './enJson.ts';

describe('edge-next G-code word rules', () => {
  it('[EN-RT-PERCENT-MIDLINE] rejects bad words with the firmware status codes and runs nothing', enWords.invalidWords);
  it('accepts comment-only lines, block delete (NOOP) and N words', enWords.commentsAndBlockDelete);
  it('G92 offsets the work position; G92.1 cancels it; G53 moves in machine coordinates', enWords.workOffsets);
  it('G20 works in inches: targets, feed, reports and length settings are converted', enWords.inchMode);
  it('[EN-T-M6] T only selects; M6 sets the reported tool when it runs, behind the queued moves (450.02)', enWords.toolSelection);
  it('M7/M8 and M9 drive the coolant outputs in queue order; M6 and T are accepted', enWords.coolant);
  it('G10 L20 and L2 set and persist the G54..G59 offset; other L and P values are refused (LIM-EN-G10)', enWords.coordinateSystems);
  it('throws ModelGapError for firmware features the model does not implement', enWords.unsupportedFeatures);
  it('an arc with no centre offset is an ALARM (arc offsets missing)', enWords.missingCenter);
});

describe('edge-next JSON, verbosity and reports', () => {
  it('answers SET errors with the firmware codes', enJson.settingErrors);
  it('refuses a spindle polarity change while the spindle runs (EN spindle.c:62-81)', enJson.spindlePolarity);
  it('clamps si to 100 ms and runs G-code sent as {"gc":...}', enJson.intervalAndGcode);
  it('jv=0 is silent, jv=5 echoes G-code, jv=4 adds line numbers, js=0 relaxes the output', enJson.verbosity);
  it('GETs of groups, sr, me, adc3 and help', enJson.groupReads);
  it('SETs that act: md/me/clear/alarm/shutd/panic', enJson.actionSettings);
  it('a group SET and the dangerous SETs (baud, boot, defaults) are model gaps, never silently accepted', enJson.dangerousSettings);
  it('qv=1 sends queue reports when the free buffer count changes; sv=0 stops status reports', enJson.queueReports);
  it('a host XOFF pauses the board output until XON (EN re-enables TX: no deadlock)', enJson.hostPause);
  it('character mode holds a data line read while only control lines are wanted (no overtaking)', enJson.characterFlow);
  it('an overlong line in character mode is answered 107 with its length counted', enJson.characterOverflow);
});

describe('device faults reach the edge-next model', () => {
  it('report suppression silences status reports for its window only', () => {
    const sim = enSim({}, { faults: { faults: [{ kind: 'suppressReports', fromMs: 0, toMs: 800 }] } });
    sim.host.sendLine('G1 X15 F600');
    sim.clock.advance(700);
    expect(reports(sim.host.lines())).toEqual([]);
    sim.clock.advance(800);
    expect(reports(sim.host.lines()).length).toBeGreaterThan(0);
  });

  it('a board reset loses the state and prints the banner again; a banner delay pushes it later', () => {
    const sim = enSim({}, { faults: { faults: [{ kind: 'boardReset', atMs: 300 }, { kind: 'bannerDelay', extraMs: 500 }] } });
    sim.host.sendLine('M3');
    sim.host.sendLine('G1 X20 F600');
    sim.clock.advance(1700);
    expect(sim.host.lines().some((l) => l.includes('SYSTEM READY'))).toBe(false);
    sim.clock.advance(200);
    expect(sim.host.lines().at(-1)).toContain('SYSTEM READY');
    const s = sim.device.snapshot();
    expect(s.spindle).toBe('off');
    expect(s.position[0]).toBe(0);
    expect(s.plannerAvailable).toBe(32);
  });

  it('bytes sent while the board boots are lost', () => {
    const sim = enSim({ start: 'boot' });
    sim.host.sendLine('{"fb":null}');
    sim.clock.advance(1200);
    expect(replies(sim.host.lines())).toEqual([]);
  });
});

describe('440.21 details', () => {
  it('[TG-DOTTED-CODES] G59.1 runs as G59, M3.1 as M3, and T256 is tool 0', () => {
    const sim = tgSim();
    sim.host.sendLine('G59.1');
    sim.host.sendLine('M3.1');
    sim.host.sendLine('T256');
    sim.clock.advance(50);
    expect(statuses(sim.host.lines())).toEqual([0, 0, 0]);
    expect(get(sim, 'coor')).toBe(6);
    expect(sim.device.snapshot().spindle).toBe('cw');
  });

  it('switches to text mode on $, ? or H and back on {', () => {
    const sim = tgSim();
    sim.host.sendLine('h');
    sim.host.sendLine('G21');
    sim.host.sendLine('');
    sim.host.sendLine('{"fb":null}');
    sim.clock.advance(50);
    expect(sim.host.lines().slice(0, 2)).toEqual(['tinyg [mm] ok>', 'tinyg [mm] ok>']);
    expect(replies(sim.host.lines())).toHaveLength(1);
  });

  it('JSON errors, read-only and alarmed SETs, and acting GETs', () => {
    const sim = tgSim();
    sim.host.sendLine('{"fb":');
    sim.host.sendLine('{"fb":441}');
    sim.host.sendLine('{"er":null}');
    sim.host.sendLine('{"me":null}');
    sim.host.sendLine('{"help":null}');
    sim.host.sendLine('{"mpo":null}');
    sim.host.sendLine('{"gc":"G4 P0"}');
    sim.clock.advance(100);
    expect(statuses(sim.host.lines())).toEqual([111, 104, 29, 0, 0, 0, 0]);
    expect(exceptions(sim.host.lines()).map((e) => e.st)).toEqual([29]);
    expect(sim.device.sideEffects.map((e) => e.what)).toEqual(['fake-exception', 'motors-energized', 'help-text']);
  });

  it('{clear:null} clears a soft alarm; SETs in a soft alarm get 203', () => {
    const sim = tgSim();
    sim.host.sendLine('{"sl":1}');
    sim.clock.advance(20);
    sim.device.setHomed(['x']);
    sim.host.sendLine('G0 X500');
    sim.host.sendLine('{"xvm":700}');
    sim.host.sendLine('{"clear":null}');
    sim.host.sendLine('{"xvm":700}');
    sim.clock.advance(100);
    expect(statuses(sim.host.lines()).slice(-4)).toEqual([220, 203, 0, 0]);
    expect(sim.device.sideEffects.map((e) => e.what)).toEqual(['alarm-cleared']);
  });

  it('coolant, inches, line numbers and an ignored L word', () => {
    const sim = tgSim();
    sim.host.sendLine('M7');
    sim.host.sendLine('M8');
    sim.clock.advance(20);
    expect(sim.device.snapshot().coolant).toEqual({ mist: true, flood: true });
    sim.host.sendLine('M9');
    sim.host.sendLine('G20');
    sim.host.sendLine('N7 G1 X1 F30 L20');
    sim.clock.advance(3000);
    expect(sim.device.snapshot().coolant).toEqual({ mist: false, flood: false });
    expect(sim.device.snapshot().position[0]).toBe(Math.fround(25.4)); // float32 target, as on the board
    expect(get(sim, 'line')).toBe(7);
    expect(get(sim, 'posx')).toBe(1);
  });

  it('model gaps throw instead of guessing', () => {
    for (const line of ['G28.2 X0', 'M400', 'G1 X1 R1 F10', '{"x":{"vm":1}}', '{"boot":1}']) {
      const sim = tgSim();
      sim.host.sendLine(line);
      expect(() => sim.clock.advance(20), line).toThrow(ModelGapError);
    }
  });
});

it('EN prints linear rates, travel and rotary radius in G20 but keeps rotary rates in degrees', () => {
  const sim = enSim({ eeprom: { __layout: 10002, xvm: 2540, xfr: 1270, xtm: 254, ara: 25.4, avm: 360 } });
  sim.host.sendLine('G20');
  sim.clock.advance(20);
  expect(['xvm', 'xfr', 'xtm', 'ara', 'avm'].map(token => get(sim, token))).toEqual([100, 50, 10, 1, 360]);
});
