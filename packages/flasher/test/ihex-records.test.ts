import { expect, it } from 'vitest';
import { parseIntelHex, X192A3 } from '../src/index.ts';

const reset = ':020000000c945e';
const eof = ':00000001FF';
const segment = ':020000021000EC';
const linear = ':020000040001F9';
const lastByte = ':01FFFF00AB56';

it.each([
  [segment, 0x1ffff],
  [linear, 0x1ffff],
  [':020000040002F8', 0x2ffff],
] as const)('places the last byte of a block selected by %s', (base, address) => {
  const text = [reset, base, ':0400000500000000F7', lastByte, eof, '', ''].join('\r\n');
  const result = parseIntelHex(text, X192A3);
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const { bytes, dataBytes, end, usedPages } = result.image;
  expect([dataBytes, end]).toEqual([3, address + 1]);
  expect([...bytes.slice(address - 1, address + 1)]).toEqual([0xff, 0xab]);
  expect(usedPages.flatMap((used, i) => used ? [i] : [])).toEqual([0, Math.floor(address / 512)]);
});

it.each([
  [[':0400010300000000F8'], 'bad-address-record', 'A malformed start address record.'],
  [[':00000001'], 'bad-length', 'A record shorter than its header.'],
  [[segment, lastByte, linear, lastByte], 'overlap', 'Address 0x1ffff is given twice.'],
  [[':020000040003F7', ':0100000000FF'], 'boot-section', 'The image writes address 0x30000, inside the bootloader section (0x30000 and above). Run never writes the bootloader.'],
  [[':02000004FFFFFC', lastByte], 'out-of-range', "The image writes address 0xffffffff, beyond this board's flash."],
  [[':020000040003F7', ':02FFFF00AB0055'], 'address-wrap', 'A data record runs past the end of its 64 KB block.'],
  [[':020001040001F8'], 'bad-address-record', 'A malformed extended linear address record.'],
  [[':00000002FE'], 'bad-address-record', 'A malformed extended segment address record.'],
  [[':00000003FD'], 'bad-address-record', 'A malformed start address record.'],
  [[':00000101FE'], 'bad-record', 'A malformed end-of-file record.'],
  [[':00000006FF'], 'bad-checksum', 'A record checksum does not match: the file is damaged.'],
  [[':01000006FF'], 'bad-length', 'The record says 1 data bytes but carries 0.'],
  [[eof, '', 'invalid'], 'data-after-end', 'A record after the end-of-file record.'],
] as const)('reports the first failure for %j', (lines, code, message) => {
  const text = [reset, ...lines, eof].join('\n');
  expect(parseIntelHex(text, X192A3)).toStrictEqual({
    ok: false, error: { code, message, line: lines.length + 1 },
  });
});

it('reports a missing end before missing data', () => {
  expect(parseIntelHex(':020000040000FA\n', X192A3)).toStrictEqual({
    ok: false, error: { code: 'missing-end', message: 'The file has no end-of-file record: it may be cut short.' },
  });
});
