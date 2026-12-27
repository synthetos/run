import { expect, it } from 'vitest';
import { MockSerialPort } from '../src/mockSerialPort.ts';
import { enSim } from './helpers.ts';

it.each(['cancel', 'unplug'] as const)('settles a pending serial read on %s', async action => {
  const { endpoint } = enSim();
  const port = new MockSerialPort(endpoint);
  await port.open({ baudRate: 115200 });
  const first = port.readable!;
  const reader = first.getReader();
  const read = reader.read();
  if (action === 'cancel') {
    await reader.cancel();
    expect((await read).done).toBe(true);
    expect(port.readable).not.toBe(first);
  } else {
    endpoint.disconnect();
    await expect(read).rejects.toMatchObject({ name: 'NetworkError' });
    expect(port.readable).toBeNull();
  }
  reader.releaseLock();
  await port.close();
});
