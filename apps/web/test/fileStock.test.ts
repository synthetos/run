import { expect, it } from 'vitest';
import { fileStock } from '../src/gcode-worker/fileStock.ts';

const stock = '(Stock 200 x 140 x 6.35)';
const block = '(STOCK/BLOCK, 200.00, 140.00, 6.35, 0.00, 0.00, 6.35)';
const size = { line: 1, width: 200, depth: 140, thickness: 6.35 };

it('reads agreeing millimetre stock headers, never the three offsets', () => {
  for (const header of [[stock], [block], [stock, block]]) {
    expect(fileStock([...header, 'G90G21', 'G0X1', '(G20)'])).toEqual(size);
  }
});

it.each([
  [stock], [stock, '(G21)'], [block, 'G20'], [block, 'G21', 'G0', 'G20'],
  [stock, 'G28', 'G21'], [stock, 'G30', 'G21'], [stock, 'G28.2', 'G21'],
  [stock, '(Stock 0 x 140 x 6.35)', 'G21'], [block, '(STOCK/BLOCK,200,140,6.35,0,0)', 'G21'],
  [stock, 'G01X0', 'G21'], [stock, 'X1', 'G21'], ['G21', 'G0', stock],
  ['G21', stock, '(Stock 201 x 140 x 6.35)'], ['G21', '(Stock 0 x 5 x 1)'],
  ['G21', '(Stock 1 x 10001 x 1)'], ['G21', '(Stock 1 x 1 x 0.09)'],
  ['G21', '(STOCK/BLOCK,200,140,6.35)'], ['G21', '(STOCK/BLOCK,200,140,6.35,0,0,x)'],
  ['G21', '(stockMin:0,0,0)', '(stockMax:200,140,6.35)'],
  ['G21', '(part stock 200 x 140 x 6.35)'],
].map(lines => ({ lines })))('leaves stock unknown for $lines', ({ lines }) => {
  expect(fileStock(lines)).toBeNull();
});
