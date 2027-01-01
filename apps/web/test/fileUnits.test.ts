import { h } from 'preact';
import { fileUnits } from '../src/gcode-worker/fileUnits.ts';
import { lineSpans } from '../src/gcode-worker/lines.ts';
import { expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';

const read = (text: string) => analyseBytes(new TextEncoder().encode(text), { dialect: 'tinyg-en', mode: 'full' }).result;

it('recognises explicit unit words, including compact and mixed programs, but not comments', () => {
  for (const word of ['g20', 'G021.0', 'G21 G20', 'G 20', 'N100G21X0']) {
    expect(read('G0 X0\n'+word+'\nG1 X1 F12').fileUnits).toBeUndefined();
  }
  expect(read('(G20) G0 X0 ; G21\nG1 X2 Y3 F12').fileUnits).toMatchObject({ ask: true, width: 2 });
});

it('asks only for plausible inches, with the inclusive span and median feed limits', () => {
  const ask = (move: string) => read('G0 X0 Y0 Z0\n'+move).fileUnits?.ask;
  for (const move of ['G1 X96 Y96 Z-5 F150', 'G91 G1 X48 F100\nX48 F200', 'G1 X1 Z-0.25 F350', 'G2 I1', 'G0 Z2']) expect(ask(move),move).toBe(true);
  for (const move of ['X96.1', 'Y97', 'Z-5.01', 'G91 X49\nX48', 'F151 X1', 'Z-0.251 F151', 'Z-0.1 F351']) expect(ask(move),move).toBe(false);
  expect(read('G92 X2\nG10 L2 P1 Y0\nG53 G0 Z0\nM30').fileUnits?.ask).toBe(false);
});

it('a separate unit line scales the very first feed, travel and time together', () => {
  const file = 'G90\nG0 X0 Y0 Z0\nG1 X3 Y4 F12\nM30';
  const inch = read('G20\n'+file);
  expect(inch.feeds.some(f => Math.abs(f - 12 * 25.4) < 0.001)).toBe(true);
  expect(Math.max(...inch.segments!.vertices)).toBeCloseTo(101.6);
  expect(inch.summary.stats.feedMm).toBeCloseTo(127);
  expect(inch.hash).not.toBe(read(file).hash);
});

it('keeps separate cuts separate and excludes rapid-only extents from the outline', () => {
  const source = 'X1 Y1\nX4 Y2\nG0 X80 Y90\nX5 Y3\nG1 X6 Y4 F10';
  const info = fileUnits(source, lineSpans(new TextEncoder().encode(source)));
  expect(info).toMatchObject({ width:5, height:3 });
  expect(Array.from(info?.outline ?? [])).toEqual([0,0,3,1,4,2,5,3]);
});

it('the standalone G20 cannot turn a tape marker into a flush or legitimise a BOM', () => {
  for (const prefix of ['', 'G20\n']) {
    expect(read(prefix+'%\nG1 X1 F12\n%').summary.blocked).toBe(false);
    expect(read(prefix+'\uFEFFG1 X1 F12').summary.blocked).toBe(true);
  }
  for (const arc of ['G2','G3']) expect(read(arc+' X1 Y1 R2 F10').fileUnits?.ask).toBe(true);
});

it('identifies the extra G20 only on the working copy', async () => {
  const {listRows}=await import('../src/preview/lineRows.tsx');
  const {renderToString}=await import('preact-render-to-string');
  for (const addedUnits of [true,false]) {
    const data={...read('G20\nG1 X1 F12'),addedUnits};
    const rows=listRows(data,{first:0,end:2,offsetTop:0,totalHeight:44},0,{worst:new Map()});
    expect(renderToString(h('div',null,rows[0]))).toContain('G20');
    expect(renderToString(h('div',null,rows[0])).includes('added by Run')).toBe(addedUnits);
    expect(renderToString(h('div',null,rows[1]))).not.toContain('added by Run');
  }
});
