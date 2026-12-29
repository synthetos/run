import { encode, type Profile } from './encode.ts';

type SetCell = (x: number, y: number, bit: boolean) => void;

function alignment(cx: number, cy: number, set: SetCell) {
  for (let y = -2; y <= 2; y++) {
    for (let x = -2; x <= 2; x++) {
      set(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
    }
  }
}

function version14(set: SetCell) {
  const centres = [6, 26, 46, 66];
  for (const x of centres) {
    for (const y of centres) {
      if (x + y === 12 || (x === 6 && y === 66) || (x === 66 && y === 6)) continue;
      alignment(x, y, set);
    }
  }
  // BCH version information mirrored beside both outer finders.
  for (let i = 0; i < 18; i++) {
    const bit = ((0x0e60d >> i) & 1) === 1;
    set(62 + i % 3, Math.floor(i / 3), bit);
    set(Math.floor(i / 3), 62 + i % 3, bit);
  }
}

function fixed(size: number, set: SetCell): void {
  for (let i = 0; i < size; i++) {
    set(i, 6, i % 2 === 0);
    set(6, i, i % 2 === 0);
  }
  const end = size - 4;
  for (const [cx, cy] of [[3, 3], [end, 3], [3, end]] as const) {
    for (let y = -4; y <= 4; y++) {
      for (let x = -4; x <= 4; x++) {
        const radius = Math.max(Math.abs(x), Math.abs(y));
        set(cx + x, cy + y, radius !== 2 && radius !== 4);
      }
    }
  }
  if (size === 73) version14(set);
  else if (size !== 21) alignment(size - 7, size - 7, set);
}

function format(size: number, code: number, set: SetCell): void {
  let remainder = code << 10;
  for (let i = 14; i >= 10; i--) {
    if ((remainder >> i) & 1) remainder ^= 0x537 << (i - 10);
  }
  const value = ((code << 10) | remainder) ^ 0x5412;
  for (let i = 0; i < 15; i++) {
    const bit = ((value >> i) & 1) === 1;
    const pos = i < 6 ? i : i + 1;
    if (i < 8) set(8, pos, bit);
    else set(14 - i === 6 ? 7 : 14 - i, 8, bit);
    if (i < 8) set(size - 1 - i, 8, bit);
    else set(8, size - 15 + i, bit);
  }
  set(8, size - 8, true);
}

function invert(x: number, y: number, mask: number): boolean {
  const m = x * y;
  return [
    (x + y) % 2, y % 2, x % 3, (x + y) % 3,
    (Math.floor(y / 2) + Math.floor(x / 3)) % 2, m % 2 + m % 3,
    (m % 2 + m % 3) % 2, ((x + y) % 2 + m % 3) % 2,
  ][mask] === 0;
}

function place({ size, level, bits }: ReturnType<typeof encode>, mask: number): boolean[][] {
  const cells = new Map<number, boolean>();
  const set: SetCell = (x, y, bit) => {
    if (x >= 0 && x < size && y >= 0 && y < size) cells.set(y * size + x, bit);
  };
  fixed(size, set);
  format(size, (level << 3) | mask, set);
  let cursor = 0;
  let upward = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let i = 0; i < size; i++) {
      const y = upward ? size - 1 - i : i;
      for (const x of [right, right - 1]) {
        if (!cells.has(y * size + x)) set(x, y, (bits[cursor++] === 1) !== invert(x, y, mask));
      }
    }
    upward = !upward;
  }
  return Array.from({ length: size }, (_, y) =>
    Array.from({ length: size }, (_, x) => cells.get(y * size + x) === true));
}

function lineCost(bits: boolean[]): number {
  const line = bits.map(Number).join('');
  const runs = line.match(/0{5,}|1{5,}/g) ?? [];
  const patterns = line.match(/(?=00001011101|10111010000)/g) ?? [];
  return runs.reduce((sum, run) => sum + run.length - 2, patterns.length * 40);
}

function penalty(grid: boolean[][]): number {
  let cost = 0;
  let dark = 0;
  grid.forEach((row, y) => {
    cost += lineCost(row) + lineCost(grid.map(other => other[y] === true));
    row.forEach((bit, x) => {
      if (bit) dark++;
      const above = grid[y - 1];
      if (bit === row[x - 1] && bit === above?.[x] && bit === above[x - 1]) cost += 3;
    });
  });
  return cost + 10 * Math.floor(Math.abs(20 * dark / (grid.length ** 2) - 10));
}

export function qr(text: string, profile: Profile = '14H'): boolean[][] {
  const payload = encode(text, profile);
  let best = place(payload, 0);
  let min = penalty(best);
  for (let i = 1; i < 8; i++) {
    const candidate = place(payload, i);
    const cost = penalty(candidate);
    if (cost < min) {
      min = cost;
      best = candidate;
    }
  }
  return best;
}
