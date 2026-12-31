/**
 * Driving `machine.worker` from a Playwright test (ROADMAP P0-14,
 * docs/testing/fake-serial.md).
 *
 * The page never exposes its Worker object, and nothing in the app has a
 * test hook. Instead the test evaluates code INSIDE the worker
 * (`Worker.evaluate`) that dispatches an ordinary request `message` event on
 * the worker's global scope, with a fresh MessageChannel port to answer on.
 * The worker's own listener handles it exactly as it handles a request
 * from the page (apps/web/src/machine-worker/machine.worker.ts).
 */
import type { Page, Worker } from '@playwright/test';
import { expect } from './fixtures.ts';

/** The served path prefix of the machine worker chunk. */
export const MACHINE_WORKER_PATH = /^\/assets\/machine\.worker-[A-Za-z0-9_-]{8}\.js$/;

/** Opens `/` and returns the page's machine worker once it has started. */
export async function machineWorker(page: Page): Promise<Worker> {
  const started = page.waitForEvent('worker', { predicate: (w) => MACHINE_WORKER_PATH.test(new URL(w.url()).pathname) });
  await page.goto('/');
  const worker = await started;
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  return worker;
}

/** The names of the Web Locks held in this browser that start with `prefix`. */
export async function heldLocks(page: Page, prefix: string): Promise<string[]> {
  const names = await page.evaluate(async () => (await navigator.locks.query()).held?.map((l) => l.name ?? '') ?? []);
  return names.filter((n) => n.startsWith(prefix));
}

/** Sends one request (`{ v: 3, kind }`, or any raw value) and returns the worker's reply. */
export function request(worker: Worker, message: unknown): Promise<unknown> {
  return worker.evaluate(
    (data) =>
      new Promise((resolve, reject) => {
        const channel = new MessageChannel();
        const timer = setTimeout(() => reject(new Error('machine.worker did not answer within 5 s')), 5000);
        channel.port1.onmessage = (event) => {
          clearTimeout(timer);
          channel.port1.close();
          resolve(event.data);
        };
        globalThis.dispatchEvent(new MessageEvent('message', { data, ports: [channel.port2] }));
      }),
    message,
  );
}

export interface MotionReply {
  readonly ok: boolean;
  readonly message?: string;
}

/** What Run says while the connection's own reads run (SAFETY §4.5b). */
const READS_RUN: readonly (string | undefined)[] = ['The connection is still being set up.', 'Wait a moment.'];

/**
 * Sends a command that starts a move or changes zero, and sends it again while the only answer is that the
 * connection's reads still run: how long they take depends on the computer. A refused press is dropped, never sent
 * later, so sending it again cannot start two moves. Any other answer, a different refusal too, is returned at once
 * for the test to judge.
 */
export async function motion(worker: Worker, command: Readonly<Record<string, unknown>>): Promise<MotionReply> {
  const end = Date.now() + 10_000;
  for (;;) {
    const reply = (await request(worker, { v: 3, kind: 'motion', command })) as MotionReply;
    if (reply.ok || !READS_RUN.includes(reply.message)) return reply;
    if (Date.now() > end) throw new Error(`the connection's reads did not end within 10 s: ${String(reply.message)}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
