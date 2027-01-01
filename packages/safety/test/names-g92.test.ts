import { expect, it } from 'vitest';
import { namesG92, setsG92 } from '../src/index.ts';

it.each(['G92 X0.5', 'g92 x0.5', 'G 92 X0.5', 'G092 X0.5', 'G9 2X1', 'G90 G92.1', 'G92.10', 'G92 X1 (?)'])('%s names a G92', (body) => {
  expect(namesG92(body)).toBe(true);
});

it.each(['', 'G1 X1', 'G1 X92', 'G1 X9 2', 'G921', 'M92', 'G-92 X1', 'G9.2'])('%j names none', (body) => {
  expect(namesG92(body)).toBe(false);
});

it.each(['G92 X0.5', 'g92 x0.5', 'G 092 Y1', 'G9 2Z1', 'G92.0 A0', 'B1 G92', 'G21 G92 C0'])('%s sets a G92', (body) => {
  expect(setsG92(body)).toBe(true);
});

it.each(['', 'G1 X1', 'G1 X92', 'G92', 'G92 F100', 'G92.1', 'G92.2', 'G92.3', 'G92.1 X1', 'G92 X1 (?)'])('%j sets none', (body) => {
  expect(setsG92(body)).toBe(false);
});
