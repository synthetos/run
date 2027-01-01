import { describe, expect, it } from 'vitest';
import { DIALECTS, TINYG_EN } from '@synthetos/protocol';
import { fileNotes } from '../src/index.ts';
import { analyse, start } from './helpers.ts';

const board = { homed: true, z: 9, zero: 10, G28: 0, G30: -5, system: 'G54' } as const;
function facts(text: string, dialect = TINYG_EN) {
  return analyse(text, dialect, { start: { ...start(), firmwareBuild: 450.07 }, sanitize: { c14: false } }).analysis.fileNotes;
}

describe.each(DIALECTS)('$id file notes', dialect => {
  it('derives all four kinds only from supported lines', () => {
    const tests = ['T1\nG1 X1 F600\nT2\nG1 X2', 'G92 X5', 'G10 L2 P1 Z8', 'G53 G0 Z0'];
    const kinds = tests.map(text => fileNotes(facts(text, dialect), board)[0]?.kind);
    expect(kinds).toEqual(dialect.gcode.job ? ['tool', 'zero', 'saved', 'machine'] : Array(4).fill(undefined));
  });
});

it('notes a second selection once, only if followed by a cut without a stop', () => {
  const prefix = 'T1\nG1 X1 F600\nT2\n';
  for (const end of ['G0 X5', 'M0\nG1 X2', 'M60\nG1 X2', 'M6\nG1 X2']) expect(fileNotes(facts(prefix + end))).toEqual([]);
  expect(fileNotes(facts(prefix + 'G1 X2\nT3\nG1 X3'))).toEqual([{ kind: 'tool', tool: 2, line: 3 }]);
});

it('separates writes used by a later cut from other saved changes', () => {
  expect(fileNotes(facts('G10 L2 P2 Z3\nG10 L2 P1 Z4\nG54 G1 X2 F60'))).toEqual([
    { kind: 'saved', system: 'G55', line: 1 }, { kind: 'zero', code: 'G10', line: 2 },
  ]);
  expect(fileNotes(facts('G0 X2\nG92 X2\nG92.2\nG92.3\nG43.1 Z0'))).toEqual([]);
  expect(fileNotes(facts('G43.1 Z1\nG92 X2'))).toEqual([{ kind: 'zero', code: 'G43.1', line: 1 }]);
});

it('uses only a reported or file-set return and the actual direction', () => {
  const f = facts('G0 Z-1\nG28 Z0');
  expect(fileNotes(f)).toEqual([]);
  expect(fileNotes(f, board)).toEqual([{ kind: 'machine', line: 2, code: 'G28', target: 0, down: true }]);
  expect(fileNotes(f, { ...board, G28: 15 })).toEqual([]);
  expect(fileNotes(f, { ...board, G28: null })[0]).toMatchObject({ target: null, down: false });
  expect(fileNotes(f, { ...board, homed: false })[0]).toMatchObject({ down: false });
  expect(fileNotes(facts('G0 Z-4\nG30.1\nG0 Z3\nG30 Z0'), board)[0]).toMatchObject({ target: 6, down: true });
  expect(fileNotes(facts('G28 X0'), board)).toEqual([]);
});

it('does not infer a downward return from an offset replaced by the file', () => {
  const changed = facts('G54\nG10 L2 P1 Z-2\nG0 Z1\nG53 G0 Z0');
  expect(fileNotes(changed, { ...board, extra: 0 })).toHaveLength(1);
  expect(fileNotes(changed, board)).not.toContainEqual(expect.objectContaining({ kind: 'machine', down: true }));
});

it('names the first unswitched tool on a file with an optional stop', () => {
  const program = 'T1\nG1 X1 F60\nM1\nT2\nG0 Z2\nG1 Z-2';
  expect(fileNotes(facts(program))).toEqual([{ kind: 'tool', tool: 2, line: 4 }]);
});

it('keeps G91 after G28 and measures later Z moves from the stored return', () => {
  const f = facts('G28 G91 Z0\nG0 Z2\nG30.1\nG0 Z1\nG30 Z0');
  expect(fileNotes(f, { ...board, z: 0 })).toEqual([
    { kind: 'machine', code: 'G30', line: 5, target: 2, down: true },
  ]);
});

it.each(['M0', 'M60', 'M6'])('counts %s after the old cut, before T2', stop => {
  const program = 'T1\nG1 X1 F60\n' + stop + '\nT2\nG1 X2';
  expect(fileNotes(facts(program))).toEqual([]);
  expect(fileNotes(facts(program + '\nT3\nG1 X3'))).toEqual([{ kind: 'tool', tool: 3, line: 6 }]);
});

it('preselection is resolved by the matching change, even after another cut', () => {
  const prefix = 'T1 M6\nG1 X1 F60\nT2\nG1 X2\n';
  expect(fileNotes(facts(prefix + 'T2 M6'))).toEqual([]);
  expect(fileNotes(facts(prefix + 'T3 M6'))).toEqual([{ kind:'tool', tool:2, line:3 }]);
});

it('uses the current optional stop setting for each interval between cuts', () => {
  const program = 'T1\nG1 X1 F60\nM1\nT2\nG1 X2\nT3\nG1 X3';
  const on = analyse(program, TINYG_EN, { start:{...start(),firmwareBuild:450.07},
    sanitize:{c14:false,optionalStop:true},interpret:{optionalStop:true} }).analysis;
  expect(fileNotes(on.fileNotes)).toEqual([{kind:'tool',tool:3,line:6}]);
  expect(fileNotes(facts(program))).toEqual([{kind:'tool',tool:2,line:4}]);
});

it.each(['G49','G92.1'])('a no-op %s leaves a known upward retract alone', code => {
  const f = facts(code+'\nG0 Z-3\nG53 G0 Z0');
  expect(fileNotes(f, { ...board, zero:0, extra:0 })).toEqual([]);
});

it('allows only the next M6 to explain a selection as preselection', () => {
  const program = 'T1 M6\nG1 X1 F60\nT2\nG1 X2\n';
  expect(fileNotes(facts(program + 'T2 M6'))).toEqual([]);
  expect(fileNotes(facts(program + 'T3 M6\nG1 X3\nT2 M6'))).toEqual([{ kind: 'tool', tool: 2, line: 3 }]);
});

it.each(['G21\nG53 G1 Z-12.7 F12', 'G20\nG53 G1 Z-0.5 F0.5'])('uses the last endpoint of a split machine move: %s', code=>{
  const result = analyse(code,TINYG_EN,{start:{...start({Z:29.5}),firmwareBuild:450.07},sanitize:{c14:false}});
  expect(fileNotes(result.analysis.fileNotes,{...board,z:29.5})).toEqual([
    {kind:'machine',code:'G53',line:2,target:-12.7,down:true},
  ]);
});
