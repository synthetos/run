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
export async function blobCrc(blob: Blob): Promise<number> {
  let crc = 0;
  const chunk = 4 * 1024 * 1024;
  for (let at = 0; at < blob.size; at += chunk) {
    crc = crc32(new Uint8Array(await blob.slice(at, at + chunk).arrayBuffer()), crc);
  }
  return crc;
}
