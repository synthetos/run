import { expect, it } from 'vitest';
import { namesG92 } from '../src/index.ts';

it.each(['G92 X0.5', 'g92 x0.5', 'G 92 X0.5', 'G092 X0.5', 'G9 2X1', 'G90 G92.1', 'G92.10', 'G92 X1 (?)'])('%s names a G92', (body) => {
  expect(namesG92(body)).toBe(true);
});

it.each(['', 'G1 X1', 'G1 X92', 'G1 X9 2', 'G921', 'M92', 'G-92 X1', 'G9.2'])('%j names none', (body) => {
  expect(namesG92(body)).toBe(false);
});
