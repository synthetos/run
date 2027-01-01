/** Behavior comparison with the pre-split parsers. Fast-check reports a seed, shrink path and input on failure. */
import { G2CORE_EDGE, TINYG_440, TINYG_449_STOCK, TINYG_EN } from '@synthetos/protocol';
import fc from 'fast-check';
import { expect, it } from 'vitest';
import { parseTypedLine as previousTypedLine } from '../../../test-fixtures/safety/a16f520d/typedLine.ts';
import { DEFAULT_K as previousK, sanitizeJob as previousSanitize } from '../../../test-fixtures/safety/a16f520d/sanitize/index.ts';
import { DEFAULT_K, parseTypedLine, sanitizeJob, type MotionModel } from '../src/index.ts';
import { MOTION, START, runs, withoutZeros } from './sanitizeHelpers.ts';
import * as frozen from '../../../test-fixtures/safety/a16f520d/sanitize/index.ts';
import { findingReason as oldReason } from '../../../test-fixtures/safety/a16f520d/sanitize/blockText.ts';
import * as current from '../src/index.ts';

it('preserves the public model constants, arc results and finding text', () => {
  expect([
    current.CEILING_SECONDS, current.AXES, current.AXIS_MODE_DISABLED, current.AXIS_MODE_INHIBITED,
    current.AXIS_MODE_RADIUS, current.AXIS_MODE_STANDARD, current.LINE_TERMINATOR, current.WCS_CODES, current.PLANES,
  ]).toStrictEqual([
    frozen.CEILING_SECONDS, frozen.AXES, frozen.AXIS_MODE_DISABLED, frozen.AXIS_MODE_INHIBITED,
    frozen.AXIS_MODE_RADIUS, frozen.AXIS_MODE_STANDARD, frozen.LINE_TERMINATOR, frozen.WCS_CODES, frozen.PLANES,
  ]);
  const arc = { clockwise: true, d0: 10, d1: 0, dLin: 0, centre: null, radius: 6, noPlaneEndpoint: false,
    rotations: null, coincidence: 'position', magnitudeMm: 0, startUncertaintyMm: 0 } as const;
  expect(current.modelArc(arc)).toStrictEqual(frozen.modelArc(arc));
  const reason = 'This file includes probing. Fix: Remove the probing operation.';
  expect(current.findingReason(reason)).toBe(oldReason(reason));
});

function outcome(run: () => unknown) {
  try {
    return { returned: run() };
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return { threw: error.name, message: error.message };
  }
}

const coordinate = fc.integer({ min: -50, max: 50 });

it.each(['X1.2.3', 'X1-2', 'X--5'])('matches the frozen numeric lexer on %s', input => {
  const options = { start: START, motion: MOTION };
  expect(withoutZeros(sanitizeJob(input, TINYG_EN, options))).toStrictEqual(previousSanitize(input, TINYG_EN, options));
});
const axis = fc.constantFrom('X', 'Y', 'Z', 'A', 'B', 'C');
const typedNumber = fc.oneof(
  coordinate.map(String),
  fc.constantFrom('+00001.0000', '-0', '.5', '5.', '99999.9999', '100000', '0.00001', '.', '1.2.3', ''),
);
const typedWord = fc.tuple(fc.constantFrom('X', 'Y', 'Z', 'A', 'B', 'C', 'I', 'J', 'K', 'R', 'F', 'P', 'M', 'G', 'N', 'S', 'T', 'x', 'f', 'p'), typedNumber)
  .map(([letter, value]) => letter + value);
const typedMove = fc.tuple(
  fc.constantFrom('', 'G90', 'G17 G21 G91', 'G53', 'G54', 'G18 G19', 'G21 G20', 'G90 G91'),
  fc.constantFrom('G00', 'g1', 'G2', 'G3', 'G4', 'G0 G1', 'G28', ''),
  fc.array(typedWord, { maxLength: 7 }),
  fc.constantFrom('', ' ', '  '),
).map(([modal, motion, words, gap]) => [modal, motion, ...words].join(gap));

const typedInput = fc.oneof(
  typedMove,
  fc.constantFrom('G21 G21 G1 X1', 'G53 G4 P1', 'G1 X1 (c)', 'G1 X1 ;c', '{"posx":null}', '$xvm=1',
    'G30', 'G38.2 Z-1', 'G92 X0', 'M7', 'M8', 'M9', 'G1 X1 é', '\u00a0G1 X1'),
  // Five axis words give 62 canonical characters before adding signs.
  fc.tuple(fc.constantFrom('', '-'), fc.constantFrom('', '-'))
    .map(([x, y]) => `G1 X${x}99999.9999 Y${y}99999.9999 Z99999.9999 A99999.9999 B99999.9999`),
  fc.tuple(fc.constantFrom('G2', 'G3', 'G53 G2'), coordinate, fc.constantFrom('I5', 'R5', 'K1 R2', ''))
    .map(([motion, x, center]) => `${motion} X${x} ${center}`),
  fc.tuple(axis, coordinate).map(([letter, x]) => `g1 ${letter}${x} f500`),
  fc.constantFrom('G2 X10 I5', 'G3 Y1 R2', 'G4 P60', 'G4 P60.0001', 'G1 X1\tF90', 'G0 X1!', 'G1 X0\x18', null, 42),
  fc.string({ maxLength: 80 }),
);

it('matches a16f520d typed moves, canonical words and exact refusal messages', () => {
  fc.assert(fc.property(typedInput, input => {
    const expected = outcome(() => previousTypedLine(input));
    expect(outcome(() => parseTypedLine(input))).toStrictEqual(expected);
  }), { seed: 0x16f520d, numRuns: runs(2000) });
});

const jobLine = fc.oneof(
  fc.tuple(fc.constantFrom('$H', '?', 'H', 'h', '{sr:null}'), fc.constantFrom('!', '~', '%')).map(parts => parts.join('')),
  fc.tuple(coordinate, coordinate, fc.constantFrom('M1', 'M30', '', '(pause!)', '; done'))
    .map(([x, y, tail]) => `N7 G1 X${x} Y${y} F600 ${tail}`),
  fc.constantFrom('G90', 'G91', 'G21 G17', 'G0 X0 Y0', 'G2 X10 Y0 I5 J0 F600', 'G3 Y1 R2 F900', 'G4 P2', 'G92 X0'),
  fc.constantFrom('M3 S900', 'M4', 'M7 M8', 'M9', 'M5', 'M0', 'M1', 'T2 M6', 'M6 M3', 'M30', 'M2', 'M3 M30'),
  fc.constantFrom('', '%', 'N123', '$H', '{sr:null}', 'G0 X1 ~', 'G0 (x) Y2', '(stop!', 'G92 064', 'G0 X2\x18', 'G0 Xé', 'X1.2.3'),
);
const jobInput = fc.tuple(
  fc.array(jobLine, { minLength: 1, maxLength: 10 }),
  fc.constantFrom('\n', '\r', '\r\n', null),
).map(([lines, separator]) => separator === null ? lines : lines.join(separator));

const jobOptions = fc.record({
  start: fc.constantFrom(START, {}),
  c14: fc.boolean(),
  c22: fc.boolean(),
  optionalStop: fc.boolean(),
  motion: fc.record({
    ceilingSeconds: fc.constantFrom(2, 5, 20),
    k: fc.constantFrom(0.5, 1),
  }).map(limits => ({ ...MOTION, ...limits })),
});

const dialect = fc.oneof(
  fc.constantFrom(TINYG_EN, TINYG_440),
  fc.constantFrom(TINYG_EN, TINYG_440, G2CORE_EDGE, TINYG_449_STOCK),
  fc.integer({ min: 8, max: 32 }).map(maxLineBytes => ({ ...TINYG_EN, limits: { ...TINYG_EN.limits, maxLineBytes } })),
);

/** An R arc that ends where it starts: refused then too, but as one the firmware would refuse. It does not (#331). */
const CLOSED_RADIUS = {
  rule: 'malformed',
  message: 'The firmware would refuse this arc: an R-format arc needs an end point different from its start. Fix: Correct the syntax or arc geometry, then export the file again.',
} as const;

/** The same job with a16f520d's words at those arcs. */
function withPreviousArc(job: current.SanitizeResult): current.SanitizeResult {
  const entries = job.report.entries.map(e => (e.rule === 'arc-radius-closed' ? { ...e, ...CLOSED_RADIUS } : e));
  return { ...job, report: { ...job.report, entries } };
}

/** A change since a16f520d (H74, C42, 2026-12-31): the note at the first change that Start can confirm. */
const CONFIRMABLE = /^(Tool change \(T\d+\): Run stops here), unless you confirm this bit at Start\.$/;

/** The job with a16f520d's words at that one entry. A second such entry, or any other difference, stays. */
function withPreviousNote(job: current.SanitizeResult): current.SanitizeResult {
  const at = job.report.entries.findIndex(e => e.rule === 'tool-change-stop' && CONFIRMABLE.test(e.message));
  const entries = job.report.entries.map((e, i) => i === at
    ? { ...e, message: e.message.replace(CONFIRMABLE, '$1 for a manual tool change.') } : e);
  return { ...job, report: { ...job.report, entries } };
}

type PreviousJob = ReturnType<typeof previousSanitize>;

/**
 * The first arc that a16f520d refused by its geometry. Since 2027-01-01 such an arc may be decided by its words, and
 * the lines after a refused one are judged from its end point: circles.test.ts has those.
 */
function firstRefusedArc(job: PreviousJob): number | undefined {
  const arc = /^The firmware (would refuse this arc|could run)|^The firmware's float32|^Number rounding could make this arc/;
  return job.report.entries.find(e => e.severity === 'block' && arc.test(e.message))?.line ?? undefined;
}

/** What both say of the lines before it. */
function before(job: PreviousJob | current.SanitizeResult, line: number) {
  return {
    lines: job.lines.filter(l => l.sourceLine < line),
    entries: job.report.entries.filter(e => e.line !== null && e.line > 0 && e.line < line),
    extents: job.extents.filter(e => e.line < line),
  };
}

it('matches a16f520d job lines, split metadata, extents, report order and end state', () => {
  expect(DEFAULT_K).toBe(previousK);
  let whole = 0;
  fc.assert(fc.property(jobInput, dialect, jobOptions, (input, board, options) => {
    const expected = outcome(() => previousSanitize(input, board, options));
    const got = outcome(() => withoutZeros(withPreviousArc(withPreviousNote(sanitizeJob(input, board, options)))));
    const arc = 'returned' in expected ? firstRefusedArc(expected.returned as PreviousJob) : undefined;
    if (arc === undefined) {
      whole += 1;
      expect(got).toStrictEqual(expected);
      return;
    }
    expect(before(got.returned as PreviousJob, arc)).toStrictEqual(before(expected.returned as PreviousJob, arc));
  }), { seed: 0x47c1422, numRuns: runs(600) });
  expect(whole).toBeGreaterThan(runs(600) / 2);
});

const invalidMotion = fc.constantFrom(
  { ceilingSeconds: 1 }, { ceilingSeconds: 21 }, { k: NaN }, { k: 0 },
  { maxVelocity: { X: -1 } }, { feedrateMax: { Z: Infinity } },
  { rotary: { A: { mode: 3, radiusMm: 0 } } }, { linear: { Z: 5 } },
);

it('matches a16f520d validation error classes, messages and precedence', () => {
  fc.assert(fc.property(jobInput, dialect, invalidMotion, invalidMotion, (input, board, a, b) => {
    const options = { motion: { ...MOTION, ...a, ...b } as MotionModel };
    const expected = outcome(() => previousSanitize(input, board, options));
    expect(expected).toHaveProperty('threw', 'RangeError');
    expect(outcome(() => sanitizeJob(input, board, options))).toStrictEqual(expected);
  }), { seed: 0x43ce11, numRuns: runs(120) });
});
