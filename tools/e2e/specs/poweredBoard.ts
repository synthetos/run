/**
 * A simulated board that was already on before this page connected, and that took `lines` from an earlier page: the
 * spindle turns, or an override stands. A reload starts a new worker, and with it a new simulated board, so a spec
 * that reloads puts the board back into the state the real one would have kept.
 */
import type { Worker } from '@playwright/test';
import { expect } from './fixtures.ts';
import { PORT } from './jobFlow.ts';
import { request } from './machineWorker.ts';

interface PoweredOptions extends Record<string, unknown> {
  /** The axes the board already calls homed. */
  readonly homed?: readonly string[];
}

/** What the markers of unfinished sessions say (SAFETY §4.6): their boards, and pairs of such a board and one settled since. */
interface Markers { readonly previousBoards: readonly string[]; readonly settledBoards?: readonly (readonly [string, string])[] }

/** `previous`: whether an earlier session never ended, or what the markers of those sessions say. */
export async function openPoweredBoard(worker: Worker, lines: readonly string[], { homed = [], ...options }: PoweredOptions = {}, previous: boolean | Markers = false): Promise<void> {
  await worker.evaluate(next => {
    const scope = globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: unknown[]; devices: unknown[]; next?: unknown } };
    scope.__RUN_FAKE_SERIAL__ ??= { ports: [], devices: [] };
    scope.__RUN_FAKE_SERIAL__.next = next;
  }, { start: 'ready', rxm: 1, ...options });
  // Prepare makes the board and leaves its port closed: the lines below never pass through Run.
  const prepared = await request(worker, { v: 3, kind: 'prepare', port: PORT }) as { ok: boolean; preparation: number };
  expect(prepared).toMatchObject({ ok: true });
  await worker.evaluate(async ({ sent, axes }) => {
    interface Device { receive(byte: number, overrun: boolean): void; setHomed(axes: readonly string[]): void }
    const { devices } = (globalThis as unknown as { __RUN_FAKE_SERIAL__: { devices: Device[] } }).__RUN_FAKE_SERIAL__;
    for (const line of sent) {
      for (const byte of new TextEncoder().encode(`${line}\n`)) devices.at(-1)?.receive(byte, false);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (axes.length > 0) devices.at(-1)?.setHomed(axes);
  }, { sent: lines, axes: homed });
  const sessions = typeof previous === 'boolean' ? { previousSessionEnded: previous } : { previousSessionEnded: true, ...previous };
  expect(await request(worker, { v: 3, kind: 'open', port: PORT, preparation: prepared.preparation, ...sessions })).toMatchObject({ ok: true });
}
