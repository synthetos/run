/** IEEE CRC-32, used by ZIP; each call holds only the supplied entry's bytes. */
const table = Uint32Array.from({ length: 256 }, (_, n) => {
  let value = n;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
export function crc32(bytes: Uint8Array, previous = 0): number {
  let value = previous ^ 0xffffffff;
  for (const byte of bytes) value = table[(value ^ byte) & 255]! ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

/** Keep nested project ZIPs in slices, including during the outer CRC check. */
export async function blobCrc(blob: Blob, output?: Uint8Array): Promise<number> {
  let crc = 0;
  const chunk = 128 * 1024;
  let deadline = performance.now() + 5;
  for (let at = 0; at < blob.size; at += chunk) {
    const slice = blob.size <= chunk ? blob : blob.slice(at, at + chunk);
    const part = new Uint8Array(await slice.arrayBuffer());
    output?.set(part, at);
    crc = crc32(part, crc);
    if (performance.now() >= deadline && at + chunk < blob.size) {
      // Memory-backed Blob reads may settle without giving input events a turn.
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      deadline = performance.now() + 5;
    }
  }
  return crc;
}
