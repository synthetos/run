/**
 * TinyGEdgeNextModel (ROADMAP P0-11, RUN_PLAN §8.1). Test titles carry the
 * behaviour ids of src/honesty/behaviours.ts; test/honesty.test.ts checks
 * that every registered behaviour has at least one.
 */
import { describe, expect, it } from 'vitest';
import { exceptions, enSim, get, replies, statuses } from './helpers.ts';
import * as enAcceptance from './enAcceptance.ts';
import * as enReceive from './enReceive.ts';
import * as enPlanner from './enPlanner.ts';
import * as enAlarms from './enAlarms.ts';


describe('TinyGEdgeNextModel: P0-11 acceptance', () => {
  it('[EN-RT-FEEDHOLD] ! with no motion changes nothing', enAcceptance.idleHold);
  it('[EN-RT-FEEDHOLD] ! during a G4 that no move started does not hold', enAcceptance.standaloneDwellHold);
  it('[EN-RT-FEEDHOLD] from 450.02 ! during a G4 holds at once; the timer keeps running and its end does not end the hold', enAcceptance.movingDwellHold);
  it('[EN-RT-FEEDHOLD] ! during a move holds it (the contrast case)', enAcceptance.movingHold);
  it('[EN-RT-KILL] ^D gives stat 2 with er 207, the spindle output off at once and an empty planner', enAcceptance.alarmKill);
  it('[EN-RT-KILL] ^D during a standalone dwell stops it at once (E044 path)', enAcceptance.dwellKill);
  it('[EN-RT-FLUSH] % outside a hold is ignored: nothing is flushed and the job runs on', enAcceptance.ignoredFlush);
  it('[EN-RT-FLUSH] % in a hold flushes the planner and drops only the input sent before it (E146)', enAcceptance.heldFlush);
  it('[EN-RT-PERCENT-MIDLINE] a % inside a line makes it a malformed-command error and nothing runs', enAcceptance.midlineFlush);
  it('[EN-M0] M0 gives stat 3 with hold 6 and the spindle on; ~ resumes', enAcceptance.programPause);
  it('[EN-M0] at an M0 the reported line stays the last move\'s, not the M0\'s own', enAcceptance.programPauseLine);
  it('[EN-M2-CLEARS-ALARM] an M30 buffered behind the planner clears an alarm (E135)', enAcceptance.bufferedProgramEnd);
  it('[EN-M2-CLEARS-ALARM] only a standalone program end clears: G1 X1 M30 is rejected 204', enAcceptance.standaloneProgramEnd);
  it('[EN-E162] an injected overrun answers 13 for the damaged line and the line that follows the loss; ALARM 13', enAcceptance.injectedOverrun);
  it('[EN-E162] a real overrun with flow control off never runs a spliced line (EN-HIL test_e162, char mode)', enAcceptance.wireOverrun);
  it('[EN-SETTINGS-GATE] a settings write during a cycle answers 106 plus an er; RAM changed, EEPROM not', enAcceptance.settingsDuringMotion);
  it('[EN-EEPROM-STALL] a persisted write stalls the board: its answer waits for the EEPROM write, and bytes sent meanwhile are lost', enAcceptance.persistentWriteStall);
  it('[EN-E138] a GET of md sets the motors-de-energized flag', enAcceptance.motorReadSideEffect);
});

describe('TinyGEdgeNextModel: receive path', () => {
  it('[EN-RX-RING] the ring holds 248 bytes; with the planner and line pool full, more bytes are lost', enReceive.ringCapacity);
  it('[EN-RX-XOFF] with ex=1 the board sends XOFF above 75 bytes and XON below 37.5', enReceive.softwareFlowControl);
  it('[EN-RX-LINEMODE] control lines are answered while the planner is full; data lines wait their turn', enReceive.linePriority);
  it('[EN-FOOTER] line mode reports free line headers; they fall as lines wait', enReceive.lineFooter);
  it('[EN-FOOTER] character mode reports the bytes read since the previous reply, blank lines included (E164)', enReceive.characterFooter);
  it('[EN-BANNER] boot prints bare sr banners, strict JSON, with no footer', enReceive.bootBanner);
  it('[EN-TID] a top-level tid is echoed at the top level, on errors too', enReceive.transactionId);
  it('[EN-JSON-PAIRS] every pair of a multi-pair line runs', enReceive.multiPairReply);
  it('[EN-TEXT-MODE] $ switches to text mode, { switches back, and a stray ? before a line is stripped (E053)', enReceive.textMode);
  it('[EN-OVERLONG] a 255-character line is answered 107 once, never runs, and raises no alarm', enReceive.overlongLine);
});

describe('TinyGEdgeNextModel: planner and states', () => {
  it('[EN-PLANNER] a data line waits until 12 buffers are free; the cycle ends when the planner empties', enPlanner.plannerCapacity);
  it('[EN-STARTUP-DELAY] the first move waits 50 ms; a ! in that window holds at once', enPlanner.startupDelay);
  it('[EN-STAT] stat follows the combined state: 1, 5, 6, 3, 4, 2', enPlanner.combinedState);
  it('[EN-SPINDLE-QUEUED] M3 and M5 switch the output in queue order, behind earlier moves', enPlanner.queuedSpindle);
  it('[EN-SPINDLE-READOUTS] spe, spc, spd, sps, cof and com report the outputs as last driven', enPlanner.spindleReadouts);
  it('[EN-PROGRAM-END] M2 turns the spindle and coolant off in queue order and ends the program', enPlanner.programEnd);
  it('[EN-M1-OS] M1 stops only with os=1', enPlanner.optionalStop);
  it('[EN-M400] the M400 reply waits for the drain; control lines answer meanwhile; it must be alone', enPlanner.waitForDrain);
  it('[EN-M400] an alarm while M400 waits answers it with 204', enPlanner.alarmDuringDrain);
  it('[EN-SR] filtered status reports send only changed values, si ms after the first request, sampled when printed', enPlanner.filteredReports);
});

describe('TinyGEdgeNextModel: realtime bytes', () => {
  it('[EN-RT-TRAP] ! inside a line is trapped (the line still runs); ~ inside a line reaches the parser', () => {
    const sim = enSim();
    sim.host.sendLine('G1 X5 F600');
    sim.clock.advance(200);
    sim.host.send('G1 X1!0\n');
    sim.clock.advance(300);
    expect(sim.device.snapshot().hold).toBe(6);
    expect(sim.device.snapshot().plannerAvailable).toBe(30); // G1 X10 was queued
    sim.host.take();
    sim.host.sendLine('{"stat":null}~');
    sim.clock.advance(50);
    expect(statuses(sim.host.take())).toEqual([111]); // the ~ made the JSON invalid
    expect(sim.device.snapshot().hold).toBe(6);
  });

  it('[EN-RT-ENQ] ENQ is answered {"ack":true} even with the planner full', () => {
    const sim = enSim();
    for (let i = 0; i < 24; i++) sim.host.sendLine('G4 P1');
    sim.clock.advance(100);
    sim.host.take();
    sim.host.send('\x05');
    sim.clock.advance(5);
    expect(sim.host.take()).toEqual(['{"ack":true}']);
  });

  it('[EN-RT-RESET] ^X stops everything at once and reboots after the watchdog; persisted settings survive', () => {
    const sim = enSim();
    sim.host.sendLine('{"xvm":900}');
    sim.host.sendLine('{"os":1}');
    sim.host.sendLine('M3');
    sim.host.sendLine('G1 X50 F600');
    sim.clock.advance(500);
    sim.host.take();
    sim.host.send('\x18');
    sim.clock.advance(5);
    const stopped = sim.device.snapshot();
    expect(stopped.velocity).toBe(0); // interrupts off: the steppers stop at once
    expect(stopped.position[0]).toBeGreaterThan(0);
    sim.clock.advance(8);
    expect(sim.device.snapshot().position).toEqual(stopped.position);
    expect(sim.host.take()).toEqual([]); // nothing more is reported before the reboot
    sim.clock.advance(1100);
    const lines = sim.host.take();
    expect(lines.at(-1)).toContain('SYSTEM READY');
    expect(lines.at(-2)).toContain('Loading configs from EEPROM');
    const s = sim.device.snapshot();
    expect(s.spindle).toBe('off');
    expect(s.stat).toBe(1);
    expect(get(sim, 'xvm')).toBe(900); // [EN-EEPROM] persisted
    expect(get(sim, 'os')).toBe(0); // session-only
  });
});

describe('TinyGEdgeNextModel: alarms', () => {
  it('[EN-ALARM] an alarm while moving holds then flushes; G-code is rejected 204 and GETs still answer', enAlarms.movingAlarm);
  it('[EN-SET-ALARMED] SETs are rejected while alarmed; {clear:null} (a GET) clears', enAlarms.alarmedSettings);
  it('[EN-OUTPUTS-INHIBITED] a queued M3 that the runtime reaches after an alarm leaves the spindle off', enAlarms.inhibitedOutputs);
  it('[EN-CYCLE-END-ALARM] an alarm raised in the last dwell of a cycle is overwritten by the cycle end', enAlarms.cycleEndAlarm);
  it('[EN-LIMIT] a limit switch raises ALARM 203 and un-homes every axis', enAlarms.limitSwitch);
  it('[EN-SHUTDOWN] SHUTDOWN is stat 12 and {clear} returns it to READY', enAlarms.shutdownState);
  it('[EN-PANIC] PANIC is stat 13; {clear} does not leave it; ^X does', enAlarms.panicState);
  it('[EN-SOFT-LIMITS] with sl=1 a straight move past the travel of a homed axis is an alarm, not a move', enAlarms.linearSoftLimits);
  it('[EN-ARC-SOFT-LIMITS] an arc whose sweep leaves the travel is an alarm even with both ends inside', enAlarms.arcSoftLimits);
});

describe('TinyGEdgeNextModel: settings and reads', () => {
  it('[EN-E138] GETs of alarm, shutd and er act; ordinary GETs do not', () => {
    const sim = enSim();
    for (const k of ['stat', 'fb', 'qr', 'posx', 'mpox', 'xvm']) sim.host.sendLine(`{"${k}":null}`);
    sim.clock.advance(50);
    expect(sim.device.sideEffects).toEqual([]);
    sim.host.sendLine('{"er":null}');
    sim.clock.advance(20);
    expect(exceptions(sim.host.lines()).map((e) => e.st)).toEqual([29]);
    sim.host.sendLine('{"alarm":null}');
    sim.clock.advance(20);
    expect(sim.device.snapshot().stat).toBe(2);
    expect(sim.device.sideEffects.map((e) => e.what)).toEqual(['fake-exception', 'alarm']);
  });

  it('[EN-SPPH-STUB] spph answers 17; the capability tokens answer values', () => {
    const sim = enSim();
    for (const k of ['spph', 'spep', 'prbp', 'fstk', 'os']) sim.host.sendLine(`{"${k}":null}`);
    sim.clock.advance(50);
    expect(replies(sim.host.lines()).map((r) => [r.f[1], Object.keys(r.r)])).toEqual([
      [17, []],
      [0, ['spep']],
      [0, ['prbp']],
      [0, ['fstk']],
      [0, ['os']],
    ]);
  });

  it('[EN-EEPROM] persisted settings survive a power cycle; an image with another layout is replaced by defaults', () => {
    const eeprom = {};
    const first = enSim({ eeprom });
    first.host.sendLine('{"xvm":700}');
    first.clock.advance(20);
    const second = enSim({ eeprom, start: 'boot' });
    second.clock.advance(1100);
    expect(second.host.lines()[0]).toContain('Loading configs from EEPROM');
    expect(get(second, 'xvm')).toBe(700);
    const foreign = enSim({ eeprom: { __layout: 1, xvm: 5 }, start: 'boot' });
    foreign.clock.advance(1100);
    expect(foreign.host.lines()[0]).toContain('Initializing configs');
    expect(get(foreign, 'xvm')).toBe(800);
  });
});

describe('TinyGEdgeNextModel: P0 review fidelity', () => {
  it('[EN-GC-ECHO] a failing G-code line at the default jv=3 gets an empty r; only jv=5 echoes gc', () => {
    const sim = enSim();
    sim.host.sendLine('G1 X1 F-5');
    sim.host.sendLine('{"gc":"G1 X1 F-5"}');
    sim.clock.advance(50);
    const r = replies(sim.host.take());
    expect(r.map((x) => x.f[1] !== 0)).toEqual([true, true]);
    expect(r.map((x) => x.r)).toEqual([{}, {}]);
    sim.host.sendLine('{"jv":5}');
    sim.clock.advance(30);
    sim.host.take();
    sim.host.sendLine('G1 X1 F-5');
    sim.host.sendLine('G0 X0');
    sim.clock.advance(50);
    expect(replies(sim.host.take()).map((x) => x.r['gc'])).toEqual(['G1 X1 F-5', 'G0 X0']);
  });

  it('[EN-REPLY-OVERFLOW] a reply too big for the output buffer becomes {"r":{}} with 13; the command ran', () => {
    const sim = enSim();
    sim.host.sendLine('{"sys":null,"x":null,"y":null}');
    sim.clock.advance(50);
    const lines = sim.host.take();
    expect(lines).toEqual(['{"r":{},"f":[3,13,10]}']);
    expect(exceptions(lines)).toEqual([]);
    expect(sim.device.snapshot().stat).not.toBe(2);
    // A SET that overflows has still been applied: resending it would apply it twice.
    sim.host.sendLine('{"xvm":1234,"sys":null,"x":null,"y":null}');
    sim.clock.advance(50);
    expect(replies(sim.host.take()).map((x) => [x.r, x.f[1]])).toEqual([[{}, 13]]);
    expect(get(sim, 'xvm')).toBe(1234);
    // A reply that fits is untouched.
    sim.host.sendLine('{"x":null}');
    sim.clock.advance(50);
    expect(replies(sim.host.take())[0]?.f[1]).toBe(0);
  });
});

it('[EN-CONNECT-S-PRECHECK] ESC/S stays silent until newline, then one 102 reply and no output or motion change', () => {
  const sim = enSim(); const before = sim.device.snapshot();
  sim.host.send('\x1bS'); sim.clock.advance(200);
  expect(sim.host.take()).toEqual([]);
  sim.host.send('\n'); sim.clock.advance(50);
  expect(replies(sim.host.take()).map(r => r.f[1])).toEqual([102]);
  expect(sim.device.snapshot().position).toEqual(before.position);
  expect(get(sim, 'sps')).toBe(0);
});
