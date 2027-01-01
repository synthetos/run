/** A tool change names the coordinate systems whose Z zero the file moves by up to the next one (SAFETY H74). */
import { TINYG_EN } from '@synthetos/protocol';
import { expect, it } from 'vitest';
import { run } from './sanitizeHelpers.ts';

/** `systems`: after the first tool change; `last`: after the last one. */
interface Case {
  readonly label: string;
  readonly after: string;
  readonly systems: readonly string[] | undefined;
  readonly last?: readonly string[];
}

const CASES: readonly Case[] = [
  { label: 'the system named after it', after: 'G55\nG1 Z1 F100', systems: ['G55'] },
  { label: 'in the order of the file, each once', after: 'G55\nG1 Z1 F100\nG54\nG1 Z1\nG55\nG0 Z2', systems: ['G55', 'G54'] },
  { label: 'no system named: the one active at Start', after: 'G1 Z1 F100', systems: ['G54'] },
  { label: 'an arc with Z', after: 'G55\nG2 X1 Y0 I0.5 J0 Z1 F100', systems: ['G55'] },
  { label: 'an arc in XZ without a Z word', after: 'G0 X0 Y0 Z5\nG55\nG18\nG2 X1 I0.5 K0 F100', systems: ['G54', 'G55'] },
  { label: 'an arc in YZ without a Z word', after: 'G0 X0 Y0 Z5\nG55\nG19\nG2 Y1 J0.5 K0 F100', systems: ['G54', 'G55'] },
  { label: 'a relative arc in XZ', after: 'G55\nG91\nG18\nG2 X1 I0.5 K0 F100', systems: undefined },
  {
    label: 'a relative arc in XZ with its centre in work coordinates',
    after: 'G0 X0 Y0 Z5\nG55\nG0 X0 Y0\nG0 Z5\nT2 M6\nG91 G90.1\nG18\nG2 X1 I0.5 K5 F100', systems: ['G54', 'G55'], last: ['G55'],
  },
  { label: 'an arc in XY without a Z word', after: 'G0 X0 Y0\nG55\nG2 X1 Y0 I0.5 J0 F100', systems: undefined },
  { label: 'G28 by way of a work Z', after: 'G55\nG28 Z1', systems: ['G55'] },
  { label: 'G30 by way of a work Z', after: 'G55\nG30 Z1', systems: ['G55'] },
  { label: 'only up to the next tool change', after: 'G55\nG1 Z1 F100\nT2 M6\nG54\nG1 Z1', systems: ['G55'], last: ['G54'] },
  { label: 'X and Y only', after: 'G55\nG1 X1 F100', systems: undefined },
  { label: 'machine coordinates', after: 'G55\nG53 G0 Z1', systems: undefined },
  { label: 'relative moves', after: 'G55\nG91\nG1 Z1 F100', systems: undefined },
  { label: 'an offset, which moves nothing', after: 'G10 L2 P2 Z1\nG92 Z0', systems: undefined },
];

it.each(CASES)('$label', ({ after, systems, last = systems }) => {
  const r = run(`G21 G90 G17\nT1 M6\n${after}\nM30\n`, TINYG_EN);
  expect(r.report.blocked, JSON.stringify(r.report.entries)).toBe(false);
  const changes = r.lines.filter((l) => l.toolChange !== undefined);
  expect(changes[0]?.toolChange?.zSystems).toEqual(systems);
  expect(changes.at(-1)?.toolChange?.zSystems).toEqual(last);
});
