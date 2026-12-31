/**
 * A simulated board that was already on before this page connected, and that took `lines` from an earlier page: the
 * spindle turns, or an override stands. A reload starts a new worker, and with it a new simulated board, so a spec
 * that reloads puts the board back into the state the real one would have kept.
 */
import type { Worker } from '@playwright/test';
import { expect } from './fixtures.ts';
import { PORT } from './jobFlow.ts';
import { request } from './machineWorker.ts';

export async function openPoweredBoard(worker: Worker, lines: readonly string[], options: Record<string, unknown> = {}, previousSessionEnded = false): Promise<void> {
  await worker.evaluate(next => {
    const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: unknown[]; devices: unknown[]; next?: unknown } };
    scope.__RUN_FAKE_SERIAL__ ??= { ports: [], devices: [] };
    scope.__RUN_FAKE_SERIAL__.next = next;
  }, { start: 'ready', rxm: 1, ...options });
  // Prepare makes the board and leaves its port closed: the lines below never pass through Run.
  const prepared = await request(worker, { v: 3, kind: 'prepare', port: PORT }) as { ok: boolean; preparation: number };
  expect(prepared).toMatchObject({ ok: true });
  await worker.evaluate(async sent => {
    interface Device { receive(byte: number, overrun: boolean): void }
    const { devices } = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { devices: Device[] } }).__RUN_FAKE_SERIAL__;
    for (const line of sent) {
      for (const byte of new TextEncoder().encode(`${line}\n`)) devices.at(-1)?.receive(byte, false);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }, lines);
  expect(await request(worker, { v: 3, kind: 'open', port: PORT, preparation: prepared.preparation, previousSessionEnded })).toMatchObject({ ok: true });
}
