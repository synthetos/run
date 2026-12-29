import { h } from 'preact';
import { expect, it } from 'vitest';
import { QrSvg } from '../src/qr/QrSvg.tsx';
import { qr } from '../src/qr/matrix.ts';
import { all, root } from './tree.ts';

// Independent version 14 function map. The finder regions also include separators and format.
function reserved(x: number, y: number) {
  if (x === 6 || y === 6) return true;
  const smaller = Math.min(x, y);
  const larger = Math.max(x, y);
  if (larger <= 8 || (smaller <= 8 && larger >= 65)) return true;
  if (larger >= 62 && smaller < 6) return true;
  // No alignment pattern overlaps a finder, including the overhang at column/row 64.
  if (larger >= 64 && smaller <= 8) return false;
  const aligned = (n: number) => [6, 26, 46, 66].some(c => Math.abs(n - c) <= 2);
  return aligned(x) && aligned(y);
}

// 14-H interleaves 11 blocks of 12 and 5 of 13 data words, then 24 parity words per block.
function block(word: number) {
  if (word < 192) return word % 16;
  if (word < 197) return 11 + word - 192;
  return (word - 197) % 16;
}

function damage(left: number, top: number, size: number) {
  const words = Array.from({ length: 16 }, () => new Set<number>());
  let bit = 0;
  let covered = 0;
  let up = true;
  for (let right = 72; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let i = 0; i < 73; i++) {
      const y = up ? 72 - i : i;
      for (const x of [right, right - 1]) {
        if (reserved(x, y)) continue;
        if (x >= left && x < left + size && y >= top && y < top + size) {
          covered++;
          const word = Math.floor(bit / 8);
          words[block(word)]?.add(word);
        }
        bit++;
      }
    }
    up = !up;
  }
  expect(bit).toBe(581 * 8 + 3);
  expect(covered).toBe(size * size);
  return words.map(set => set.size);
}

it('leaves at least nine of twelve correctable words per block even if the whole mark is damaged', () => {
  const matrix = qr('https://staging.run.synthetos.com/p/#' + 'A'.repeat(43));
  const svg = root(h(QrSvg, { matrix }));
  expect(svg.props['viewBox']).toBe('0 0 81 81');
  const paper = all(svg, e => e.tag === 'rect' && !!e.props['rx'])[0]?.props;
  expect(paper).toMatchObject({ x: '33', y: '33', width: '15', height: '15', fill: 'white' });
  expect(all(svg, e => e.tag === 'svg' && e.props['x'] === '34')[0]?.props)
    .toMatchObject({ y: '34', width: '13', height: '13' });
  const counts = damage(Number(paper?.['x']) - 4, Number(paper?.['y']) - 4, Number(paper?.['width']));
  expect(Math.max(...counts)).toBeLessThanOrEqual(3);
});
