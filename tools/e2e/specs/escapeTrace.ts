/** Test-only observations in the window and its fake machine worker, on a common clock. */
import type { Page, Worker as PlaywrightWorker } from '@playwright/test';
import { traceSources, type Source, type Sources } from './escapeSources.ts';
import { expect } from './fixtures.ts';

interface WindowTrace {
  event: number | null;
  capture: number | null;
  directPost: number | null;
  broadcastPost: number | null;
  held: LockInfo[];
  tasks: { start: number; duration: number }[];
}
interface WorkerTrace {
  directReceive: number | null;
  broadcastAck: number | null;
  writes: number[];
  sources: Source[];
}
interface TraceWindow { escapeTrace: WindowTrace; flushLongTasks: () => void }
interface TraceWorker { escapeTrace: WorkerTrace }

export async function tracePage(page: Page, early = false): Promise<void> {
  await page.addInitScript((delayOwner) => {
    const now = (): number => performance.timeOrigin + performance.now();
    const trace: WindowTrace = { event: null, capture: null, directPost: null, broadcastPost: null, held: [], tasks: [] };
    (globalThis as unknown as TraceWindow).escapeTrace = trace;
    addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      trace.capture = now();
      // Include the time queued before dispatch, as in input-latency.fake-serial.ts.
      trace.event = performance.timeOrigin + event.timeStamp;
    }, { capture: true });
    const record = (entries: PerformanceEntry[]): void => {
      for (const entry of entries) {
        trace.tasks.push({ start: performance.timeOrigin + entry.startTime, duration: entry.duration });
      }
    };
    const observer = new PerformanceObserver(list => record(list.getEntries()));
    observer.observe({ type: 'longtask' });
    (globalThis as unknown as TraceWindow).flushLongTasks = () => record(observer.takeRecords());

    // Observe the page's own poll. A fresh query from the test could beat the watcher.
    const afterEscape = new Promise<void>(resolve => {
      addEventListener('keyup', event => { if (event.key === 'Escape') resolve(); }, { capture: true });
    });
    const query = navigator.locks.query.bind(navigator.locks);
    navigator.locks.query = async () => {
      const result = await query();
      if (delayOwner && trace.event === null && result.held?.some(l => l.name?.startsWith('synthetos-machine:'))) {
        await afterEscape;
      }
      trace.held = result.held ?? [];
      return result;
    };
    const direct = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      const request = args[0] as { intent?: string } | null;
      if (request?.intent === 'feedhold') trace.directPost = now();
      Reflect.apply(direct, this, args);
    };
    const broadcast = BroadcastChannel.prototype.postMessage;
    BroadcastChannel.prototype.postMessage = function (message) {
      if (message?.kind === 'stop-request' && message.action === 'pause') trace.broadcastPost = now();
      broadcast.call(this, message);
    };
  }, early);
}

export async function expectOwnPause(page: Page, worker: PlaywrightWorker, board: string): Promise<void> {
  const owner = await worker.evaluate(() => self.name);
  expect(owner, 'Escape setup: expected a named machine worker').toMatch(/^machine:.+/);
  const machine = 'synthetos-machine:' + board;
  const wrapper = 'synthetos-tab:' + owner.slice('machine:'.length) + ':' + machine;
  await expect.poll(() => page.evaluate(({ machine, wrapper }) => {
    const { held } = (globalThis as unknown as TraceWindow).escapeTrace;
    const client = held.find(l => l.name === machine)?.clientId;
    return client !== undefined && held.some(l => l.name === wrapper && l.clientId === client);
  }, { machine, wrapper }), { message: 'Escape setup: page has not observed its own machine lock' }).toBe(true);
  await expect(page.locator('.stop-button.pause'), 'Escape setup: local Pause must be enabled').toBeEnabled();
}

export async function traceWorker(worker: PlaywrightWorker): Promise<void> {
  await traceSources(worker);
  await worker.evaluate(() => {
    interface Rec { record(entry: { kind: string; data?: Uint8Array }): void }
    const registry = (globalThis as unknown as { __RUN_FAKE_SERIAL__?: { ports: { endpoint: { transcript: Rec } }[] } }).__RUN_FAKE_SERIAL__;
    const transcript = registry?.ports[0]?.endpoint.transcript;
    if (transcript === undefined) throw new Error('no fake serial transcript');
    const trace: WorkerTrace = { directReceive: null, broadcastAck: null, writes: [], sources: [] };
    (globalThis as unknown as TraceWorker).escapeTrace = trace;
    const now = (): number => performance.timeOrigin + performance.now();
    addEventListener('message', event => {
      // The app's worker listener was installed first and can write synchronously.
      // Use the incoming MessageEvent's timestamp, not our later callback time.
      if (event.data?.intent === 'feedhold') trace.directReceive = performance.timeOrigin + event.timeStamp;
    }, { capture: true });
    const ack = BroadcastChannel.prototype.postMessage;
    BroadcastChannel.prototype.postMessage = function (message) {
      if (message?.kind === 'stop-ack') trace.broadcastAck = now();
      ack.call(this, message);
    };
    const original = transcript.record.bind(transcript);
    transcript.record = entry => {
      if (entry.kind === 'host-write' && entry.data?.length === 1 && entry.data[0] === 0x21) {
        trace.writes.push(now());
        trace.sources.push((globalThis as unknown as Sources).nextEscapeSource());
      }
      original(entry);
    };
  });
}

export async function traceEscape(page: Page, worker: PlaywrightWorker) {
  await page.keyboard.press('Escape');
  const start = await page.evaluate(() => (globalThis as unknown as TraceWindow).escapeTrace.event);
  if (start === null) throw new Error('Escape keydown was not captured');
  // A slow Playwright reply must not change either wire deadline. For every Escape
  // observe the full window, even after both routes have written.
  const wire = await worker.evaluate(async start => {
    const trace = (globalThis as unknown as TraceWorker).escapeTrace;
    while (performance.timeOrigin + performance.now() < start + 5000) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    return trace;
  }, start);
  const main = await page.evaluate(() => {
    const state = globalThis as unknown as TraceWindow;
    state.flushLongTasks();
    const canvas = document.querySelector<HTMLCanvasElement>('[data-preview="canvas"]');
    const at = (value: string | undefined): number | null => value === undefined ? null : performance.timeOrigin + Number(value);
    return { ...state.escapeTrace, firstDraw: at(canvas?.dataset['firstDrawAt']), fullDraw: at(canvas?.dataset['fullDrawAt']) };
  });
  const end = wire.writes[1] ?? start + 5000;
  const tasks = main.tasks.filter(t => t.start <= end && t.start + t.duration >= start);
  const ms = (at: number | null): number | null => at === null ? null : at - start;
  const trace = {
    firstDraw: ms(main.firstDraw), fullDraw: ms(main.fullDraw),
    capture: ms(main.capture), directPost: ms(main.directPost), broadcastPost: ms(main.broadcastPost),
    directReceive: ms(wire.directReceive), broadcastAck: ms(wire.broadcastAck),
    sources: wire.sources, writes: wire.writes.map(at => at - start),
    longestOverlappingTaskMs: Math.max(0, ...tasks.map(t => t.duration)),
  };
  process.stdout.write('Escape trace (ms from keydown, long tasks >=50 ms): ' + JSON.stringify(trace) + '\n');
  return trace;
}
