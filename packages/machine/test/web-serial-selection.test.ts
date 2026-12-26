import { expect, it } from 'vitest';
import { findGrantedPort, webSerialTransportSource } from '../src/webSerialTransport.ts';
import { ScriptedSerialPort } from './serialPorts.ts';

const selected = { usbVendorId: 0x0403, usbProductId: 0x6015, grantIndex: 1 };
const selector = { ...selected, grantSnapshot: ['7504:24685', '1027:24597'] };

it('rejects an incomplete grant list before reading any identity', async () => {
  const port = new ScriptedSerialPort();
  const list = () => Promise.resolve([port]);
  expect(await findGrantedPort(selected, list)).toBeNull();
  expect(await findGrantedPort(selector, list)).toBeNull();
  expect(port.infoReads).toBe(0);
  expect(port.log).toEqual([]);
});

it('rechecks the unselected port for every request and keeps the prepared identity frozen', async () => {
  const other = { usbVendorId: 0x1d50, usbProductId: 0x606d };
  const info = { usbVendorId: selected.usbVendorId, usbProductId: selected.usbProductId };
  const first = new ScriptedSerialPort(other);
  const second = new ScriptedSerialPort(info);
  const source = webSerialTransportSource(() => Promise.resolve([first, second]));

  const prepared = await source.request(selector);
  expect(first.infoReads).toBe(1);
  expect(second.infoReads).toBe(2);

  other.usbProductId++;
  expect(await source.request(selector)).toBeNull();
  info.usbProductId++;
  expect(prepared?.info()).toEqual({ kind: 'serial', usbVendorId: 0x0403, usbProductId: 0x6015 });
  expect(Object.isFrozen(prepared?.info())).toBe(true);
  expect(first.infoReads).toBe(2);
  expect(second.infoReads).toBe(3);
  expect(first.opened).toEqual([]);
  expect(second.opened).toEqual([]);
});
