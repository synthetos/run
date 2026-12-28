import { expect, it } from 'vitest';
import { RPC_VERSION as v, parseBaseRequest } from '../src/machine-worker/rpc.ts';
import { parseFlashCommand } from '../src/machine-worker/flashRpc.ts';

it('normalises open defaults and copies the port before freezing it', () => {
  const port = { usbVendorId: 0x0403, usbProductId: 0x6015, grantIndex: 0 };
  const request = { v, kind: 'open', port, trusted: [], preparation: 1 };
  const result = parseBaseRequest(request);
  expect(result).toEqual({ v, kind: 'open', port, preparation: 1, boardId: null, previousSessionEnded: false });
  port.grantIndex = 2;
  expect(result).toMatchObject({ port: { grantIndex: 0 } });
});

it.each([
  { kind: 'release', hv: 8, fb: 450, file: 'a.hex' },
  { kind: 'custom', name: 'a.hex', confirmed: false },
  { kind: 'backup', boardId: 'board', fb: null },
])('copies the $kind flash baseline', source => {
  const baseline = { xvm: 100 };
  const command = { op: 'begin', source, hex: 'data', sha256: 'a'.repeat(64), settingsBackup: 'saved', baseline, recovery: false };
  const result = parseFlashCommand(command);
  expect(result).toEqual(command);
  baseline.xvm = 200;
  expect(result).toMatchObject({ baseline: { xvm: 100 } });
});
