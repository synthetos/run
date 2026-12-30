import * as gcode from '@synthetos/gcode';
import { expect, it, vi } from 'vitest';
import { fileToolsFromLines } from '../src/gcode-worker/camTools.ts';
import { fileFacts } from '../src/gcode-worker/fileFacts.ts';
import { operationHeadings } from '../src/gcode-worker/headings.ts';
import { lineSpans } from '../src/gcode-worker/lines.ts';

it('associates a Carbide tool with a compact change and reads compact program units', () => {
  const tools = fileToolsFromLines(['N1G90G20', '(TOOL/MILL,0.25,0,0,0)', 'N2X1M6T5']);
  expect(tools[0]).toMatchObject({ number: 5, diameterMm: 6.35 });
});

it('counts real M6 words after an axis, never a comment or M60', () => {
  const bytes = new TextEncoder().encode('(Pocket: T5)\nN1X1M6T5\n(Outside: T3)\nX1M60 (M6)\nX2;M6');
  expect(operationHeadings(bytes, lineSpans(bytes))).toEqual([{ line: 1, name: 'Pocket' }]);
});

it('uses the same numeric words for file facts and excludes nested comments and M6.1', () => {
  const bytes = new TextEncoder().encode('N1T5X1M06S16000M3\nX2 (note (inner) T7 M6 S400)\nX3M6.1\nX4M60');
  expect(fileFacts(bytes)).toMatchObject({ toolChanges: [{ line: 1, tool: 5 }], toolRuns: [{ tool: 5, speeds: [16000] }], tools: [5], spindle: [16000] });
});

it('skips ordinary motion lines even before seeing a unit word', ({ onTestFinished }) => {
  const parser = vi.spyOn(gcode, 'parseLine');
  onTestFinished(() => parser.mockRestore());
  fileToolsFromLines(['N1G90G17', 'G1X2Y1', 'G0Z3', 'G01X10', 'G1X42F500']);
  expect(parser).not.toHaveBeenCalled();
});
