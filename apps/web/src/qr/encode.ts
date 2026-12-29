// ISO/IEC 18004 byte-mode profiles. Last N blocks have one extra data byte.
// [width, format level, blocks, short data length, parity length, N]
const profiles = {
  '1L': [21, 1, 1, 19, 7, 0],
  '2M': [25, 0, 1, 28, 16, 0],
  '3Q': [29, 3, 2, 17, 18, 0],
  '5M': [37, 0, 2, 43, 24, 0],
  '14H': [73, 2, 16, 12, 24, 5],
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
    let previous = 0;
    const next = coefficients.map(value => {
      const coefficient = value ^ product(previous, root);
      previous = value;
      return coefficient;
    });
    next.push(product(previous, root));
    coefficients = next;
    root = product(root, 2);
  }
  return coefficients.slice(1);
}

function parity(block: number[], divisor: number[]): number[] {
  const residue = new DataView(new ArrayBuffer(divisor.length + 1));
  for (const code of block) {
    const lead = code ^ residue.getUint8(0);
    // The spare last byte stays zero for the left shift.
    divisor.forEach((value, i) => residue.setUint8(i, product(value, lead) ^ residue.getUint8(i + 1)));
  }
  return divisor.map((_, i) => residue.getUint8(i));
}

function data(text: string, capacity: number, wide: boolean): number[] {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > capacity - (wide ? 3 : 2)) throw new RangeError();
  // Versions 10–26 use a 16-bit count. All supported payloads fit in 8 bits.
  const words = wide ? [0x40, bytes.length >> 4] : [0x40 | (bytes.length >> 4)];
  let carry = bytes.length & 15;
  for (const byte of bytes) {
    words.push((carry << 4) | (byte >> 4));
    carry = byte & 15;
  }
  words.push(carry << 4);
  for (let i = 0; words.length < capacity; i++) words.push(i % 2 === 0 ? 0xec : 0x11);
  return words;
}

function interleave(blocks: number[][], bits: number[]) {
  const width = Math.max(...blocks.map(b => b.length));
  for (let i = 0; i < width; i++) {
    for (const block of blocks) {
      const byte = block[i];
      if (byte === undefined) continue;
      for (let bit = 7; bit >= 0; bit--) bits.push((byte >> bit) & 1);
    }
  }
}

export function encode(text: string, profile: Profile) {
  const [size, level, count, length, ecc, extra] = profiles[profile];
  const words = data(text, count * length + extra, size >= 57);
  const divisor = generator(ecc);
  const blocks = Array.from({ length: count }, (_, i) => {
    return words.splice(0, i < count - extra ? length : length + 1);
  });
  const bits: number[] = [];
  interleave(blocks, bits);
  interleave(blocks.map(block => parity(block, divisor)), bits);
  return { size, level, bits };
}
