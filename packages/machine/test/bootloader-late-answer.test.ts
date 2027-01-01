/** The bootloader check tells the session whether the board still owes the answer to its bare `S` (H92). */
import { expect, it } from 'vitest';
import { X192A3 } from '@synthetos/flasher';
import { BootloaderLink } from '../src/bootloaderLink.ts';
import type { Transport } from '../src/index.ts';
import { FakeTransport, enc, flush } from './fakeTransport.ts';

class Wire extends FakeTransport {
  pending: ((r: IteratorResult<Uint8Array>) => void) | undefined;
  override readonly readable = { [Symbol.asyncIterator]: () => ({ next: () => new Promise<IteratorResult<Uint8Array>>(resolve => { this.pending = resolve; }) }) };
  async send(text: string) { this.pending?.({ done: false, value: enc(text) }); await flush(); }
  override async close() { await super.close(); this.pending?.({ done: true, value: undefined }); }
}
const clock = { now: () => 0, setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms) as unknown as number, clearTimeout: (id: number) => clearTimeout(id) };
const BANNER = '{"r":{"fv":0.97,"fb":450.07,"hp":1,"hv":8,"id":"A","msg":"SYSTEM READY"},"f":[1,0,0]}\n';
const REPORT = '{"sr":{"vel":291.12,"posx":9.210}}\n';
const ANSWER = '{"r":{},"f":[3,102,10]}\n';

async function checked(ordinary: boolean): Promise<{ wire: Wire; link: BootloaderLink }> {
  const wire = new Wire(); const link = new BootloaderLink(wire, clock, X192A3);
  await link.openProbe(ordinary);
  expect(await link.checkBootloader(1)).toBe(false);
  return { wire, link };
}

async function ordinary(input: string): Promise<Transport> {
  const { wire, link } = await checked(true);
  const finishing = link.finishOrdinaryPrecheck();
  await flush();
  if (input !== '') await wire.send(input);
  return finishing;
}

it.each([
  ['silence', '', true],
  ['reports of a board that moves', REPORT, true],
  ['the first half of the answer', ANSWER.slice(0, 14), true],
  ['the answer', ANSWER, false],
  ['reports, then the answer', REPORT + ANSWER, false],
  ['a firmware banner', BANNER, false],
])('an ordinary check that got %s: owed %s', async (_, input, owed) => {
  const app = await ordinary(input);
  expect(app.checkAnswerOwed).toBe(owed);
  await app.close();
});

it.each([
  ['a text prompt', 'tinyg [mm] ok> ', true],
  ['the answer', ANSWER, false],
  ['a firmware banner', BANNER, false],
])('a marked board that answered the line end with %s: owed %s', async (_, input, owed) => {
  const { wire, link } = await checked(false);
  const probing = link.probeApplication(1000); await flush();
  await wire.send(input);
  expect(await probing).toBe(true);
  const app = link.applicationTransport();
  expect(app.checkAnswerOwed).toBe(owed);
  await app.close();
});

it('a port handed over after a banner, without the check, owes nothing', async () => {
  const { wire, link } = await checked(false);
  await wire.send(BANNER);
  const app = link.applicationTransport();
  expect(app.checkAnswerOwed).toBe(false);
  await app.close();
});
