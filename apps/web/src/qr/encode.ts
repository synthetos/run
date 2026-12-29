// Byte-mode profiles with equal-sized Reed-Solomon blocks. ISO/IEC 18004.
// [width, format level, blocks, data bytes per block, parity bytes per block]
const profiles = {
  '1L': [21, 1, 1, 19, 7],
  '2M': [25, 0, 1, 28, 16],
  '3Q': [29, 3, 2, 17, 18],
  '5M': [37, 0, 2, 43, 24],
} as const;

export type Profile = keyof typeof profiles;

function product(a: number, b: number): number {
  let result = 0;
  while (b > 0) {
    if (b & 1) result ^= a;
    b >>= 1;
    a = (a << 1) ^ (a & 128 ? 0x11d : 0);
  }
  return result;
}

function generator(degree: number): number[] {
  let coefficients = [1];
  let root = 1;
  for (let i = 0; i < degree; i++) {
    const next = coefficients.map((value, j) => value ^ product(coefficients[j - 1] ?? 0, root));
    next.push(product(coefficients.at(-1) ?? 0, root));
    coefficients = next;
    root = product(root, 2);
  }
  return coefficients.slice(1);
}

function parity(block: number[], divisor: number[]): number[] {
  let residue = divisor.map(() => 0);
  for (const code of block) {
    const lead = code ^ (residue.shift() ?? 0);
    residue = divisor.map((value, i) => product(value, lead) ^ (residue[i] ?? 0));
  }
  return residue;
}

function data(text: string, capacity: number): number[] {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > capacity - 2) throw new RangeError();
  // Mode (4 bits), count (8), payload, terminator (4) finish on a byte boundary.
  const words = [0x40 | (bytes.length >> 4)];
  let carry = bytes.length & 15;
  for (const byte of bytes) {
    words.push((carry << 4) | (byte >> 4));
    carry = byte & 15;
  }
  words.push(carry << 4);
  for (let i = 0; words.length < capacity; i++) words.push(i % 2 === 0 ? 0xec : 0x11);
  return words;
}

export function encode(text: string, profile: Profile) {
  const [size, level, count, length, ecc] = profiles[profile];
  const words = data(text, count * length);
  const divisor = generator(ecc);
  const blocks = Array.from({ length: count }, (_, i) => {
    const block = words.slice(i * length, (i + 1) * length);
    return [...block, ...parity(block, divisor)];
  });
  const bits: number[] = [];
  for (let i = 0; i < length + ecc; i++) {
    for (const block of blocks) {
      for (let bit = 7; bit >= 0; bit--) bits.push(((block[i] ?? 0) >> bit) & 1);
    }
  }
  return { size, level, bits };
}
