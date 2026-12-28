import { expect, it } from 'vitest';
import { RecordingFormatError, recordingFromJsonl } from '../src/replay.ts';

const tx = '{"t":4,"dir":"tx","hex":"47310a"}';
it.each([
  ['{"t":4,"dir":"rx","hex":"210a"}', 0],
  ['{"t":6.25,"dir":"rx","hex":"210A"}', 2.25],
] as const)('replays the gap across blank lines for %s', (rx, afterMs) => {
  expect(recordingFromJsonl('G1', tx + '\n\n' + rx).steps).toEqual([
    { expect: new Uint8Array([71, 49, 10]) }, { emit: new Uint8Array([33, 10]), afterMs },
  ]);
});

it.each([
  ['null', 'not an object'],
  ['{"t":3,"dir":"rx","hex":""}', 't 3 is earlier than the previous line (4)'],
  ['{"t":5,"dir":"bad","hex":"0"}', 'hex must be a non-empty even-length hex string'],
  ['{"t":5,"dir":"bad","hex":"00"}', 'dir must be "tx" or "rx" (got "bad")'],
])('pinpoints the first invalid field on line three of %s', (raw, reason) => {
  expect(() => recordingFromJsonl('G1', tx + '\n\n' + raw)).toThrow(new RecordingFormatError(3, reason));
});
