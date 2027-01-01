import { expect, it } from 'vitest';
import { source } from '../src/pendant/generate.ts';
import { validate } from '../src/pendant/validate.ts';

// Revision 3.1 Appendix A. Domains are in the field order pinned by pendantSchema.test.
const seq = 'u32=1..4294967295';
const full = 'u32=0..4294967295';
const probe = 'u16=0..65535';
const token = 'u64=0..4294967295';
const gesture = [probe, seq, token, full, seq];
const command = [seq, seq, token, full];
const feed = 'u32=1000..5000000';
const dir = 'u8=1..10@JogDir';
const coord = 'i32=-100000000..100000000';
const axes = 'u8=0..255#f8';
const signal = ['u16=1..65535', 'u8=1..4@SignalKind', 'u8=0..2', 'u8=1..3', 'u16=0..1800', 'tail=0..1800'];
const cap = 'u32=0..500000';
const expected = {
  1: [probe, full, token],
  2: [...gesture, dir, feed],
  3: [...gesture, full, 'u8=0..2@Axis', 'u8=1..3@WheelStep'],
  4: [seq, 'u8=1..6@StopAction', full, full],
  5: [...command, 'u8=1..1@OverrideKind', 'u16=10..150'],
  6: [seq],
  16: [...command, seq],
  17: [seq, 'u8=1..4@DisarmReason'],
  18: [...command, dir, 'u32=1..102000', feed],
  19: [...command, full, 'u8=1..7#f8'],
  21: [...command, seq],
  32: ['bytes32=32..32'],
  33: ['u8=1..2@Answer'],
  34: ['u8=1..1'],
  35: [probe],
  36: ['u8=1..8@CloseReason'],
  37: signal,
  64: [seq, token, probe],
  65: [seq, probe, full, full, 'u8=0..12@MachineState', 'u8=0..3@Trust', probe, 'u8=0..255#fc',
    'u8=0..5@GateState', 'u16=0..65535#fe00', coord, coord, coord, 'u32=0..100000000',
    'u16=0..150', full, 'u16=0..10000', full, 'u8=0..255#f0', axes],
  66: [seq, 'u8=1..6@StopPhase', 'u8=0..2@StopApplied'],
  67: [seq, 'u8=1..6@CmdOutcome', 'u16=0..24@Reason'],
  68: [seq, full + '#fffffc00', cap, cap, cap, 'u32=0..10000', 'u8=0..7#f8', 'u16=0..250', 'u16=0..30', 'u16=0..300'],
  69: [seq, full],
  70: [seq, 'u16=1..12@EventCode', full],
  71: [seq, full, axes, axes, 'u8=1..2@Units', 'u16=0..60000', 'u16=0..60000',
    coord, coord, coord, coord, coord, coord, 'u8=0..4@SpindleKind', 'u8=0..255#f8', 'u8=0..255#78',
    'u16=0..48', 'tail=0..48'],
  72: [seq, full, seq, 'u8=0..255#fe', 'u16=0..64', 'tail=0..64'],
  74: [seq, 'u8=0..255', full],
  80: ['u8=1..2@Answer'],
  81: ['u16=1..48', 'tail=1..48'],
  82: ['u32=2..4294967295'],
  83: ['u8=1..8@CloseReason'],
  84: signal,
};

it('pins every field type, bound, mask and enum reference', () => {
  const { records } = validate(source());
  const actual = records.map(r => [r.id, r.fields.map(f =>
    f.type + '=' + f.min + '..' + f.max + (f.enum ? '@' + f.enum : '') + (f.reserved ? '#' + f.reserved.toString(16) : ''))]);
  expect(Object.fromEntries(actual)).toEqual(expected);
});

it('pins each closed enumeration by label and number', () => {
  const codes = (names: string, start = 1) => Object.fromEntries(names.split(' ').map((name, i) => [name, start + i]));
  expect(validate(source()).enums).toEqual({
    JogDir: codes('XPlus XMinus YPlus YMinus XPlusYPlus XPlusYMinus XMinusYPlus XMinusYMinus ZPlus ZMinus'),
    SpindleKind: codes('Unknown None Spindle Laser Plasma', 0),
    Axis: codes('X Y Z', 0), WheelStep: codes('Fine Medium Coarse'), Units: codes('Mm In'),
    StopAction: codes('Pause StopMotion JogRelease StopJob SpindleOff CoolantOff'),
    StopPhase: codes('Received Written Done NotWritten AlreadyOver Expired'),
    StopApplied: codes('Pending AsAsked AsPause', 0),
    CmdOutcome: codes('Applied Refused Expired NotReceived Pending Unknown'),
    OverrideKind: codes('Feed'), DisarmReason: codes('User Hidden Rotated Other'), Answer: codes('Yes No'),
    SignalKind: codes('Offer Answer Candidate End'),
    MachineState: codes('Disconnected Connecting Idle Running Held Jogging Homing Probing Stopping Alarm Fault Unknown ControlledElsewhere', 0),
    Trust: codes('Live Lagging Stale Waiting', 0), GateState: codes('Off Watch Armed Hold Move Stopping', 0),
    Reason: codes('None NotArmed NotGranted Stale Busy WrongMachine Revision OutOfOrder PcRefused AnotherPendant LinkSlow ' +
      'DirectPathNeeded ClientKind PcControl Alarm Lost ControlledElsewhere JerkUnknown OverLimit NeedsPc SettingsChanged ' +
      'Throttled WrongJob StartTooLate Disarmed', 0),
    EventCode: codes('Disarmed PcTookControl AlarmRaised JobStarted JobPaused JobEnded StopNotConfirmed DirectUp DirectDown HoldRefused GestureEnded PcReloaded'),
    CloseReason: codes('Normal Removed Replaced ProtocolError Expired Lifetime PcClosing CheckFailed'),
  });
});
