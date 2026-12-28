import { expect, it } from 'vitest';
import { crc32 } from '../src/projects/zip/crc32.ts';
import { entryBytes } from '../src/projects/zip/reader.ts';
import { writeZip } from '../src/projects/zip/writer.ts';

const bytes = Uint8Array.from({ length: 1_048_579 }, (_, i) => i % 251);
const name = 'files/1/a.nc';
class Bounded extends Blob {
  override arrayBuffer(): Promise<ArrayBuffer> {
    throw new Error('unsliced read');
  }
  override slice(start = 0, end = this.size): Blob {
    expect(end - start).toBeLessThanOrEqual(256 * 1024);
    return super.slice(start, end);
  }
}
const blob = new Bounded([bytes]);
it('checks inner ZIP entries in slices on export without changing a byte', async () => {
  const expected = await writeZip([{ name, blob: new Blob([bytes]) }]);
  const actual = await writeZip([{ name, blob }]);
  expect(Buffer.compare(Buffer.from(await actual.arrayBuffer()), Buffer.from(await expected.arrayBuffer()))).toBe(0);
});
it('assembles verified entry slices in order and rejects corruption', async () => {
  const crc = crc32(bytes);
  const data = await entryBytes({ name, blob, crc });
  expect(Buffer.compare(Buffer.from(data), bytes)).toBe(0);
  await expect(entryBytes({ name, blob, crc: crc ^ 1 })).rejects.toThrow('damaged');
});
