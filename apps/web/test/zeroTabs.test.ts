/**
 * Several tabs, and pages opened new, on one board: what one of them knows of the zeros and of the board's running time
 * counts for the next (SAFETY §3, H19, H72).
 */
import { describe, expect, it, vi } from 'vitest';
import type { ZeroRecord } from '@synthetos/machine';
import { acknowledged, count, done, ID, open, setPosition, setZero } from '../../../packages/machine/test/restartHarness.ts';
import type { Harness } from '../../../packages/machine/test/sessionHarness.ts';
import { boardOn, power, tab, type Tab } from '../../../packages/machine/test/tabs.ts';
import { ZeroRecords } from '../src/machine-worker/zeroRecords.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const RESTARTED = { allowed: false, reason: 'The board restarted. Set X, Y and Z zero again.' };
const DOUBT = { allowed: false, reason: 'The position was in doubt. Set X, Y and Z zero again.' };
const TAKEN = { allowed: true };

/** One browser: its store, and the computer's clock, which someone can set. */
function browser(board: Harness) {
  const store = new Map<string, ZeroRecord>();
  const set = { by: 0 };
  return { store, set, tab: (): Tab => tab(board, (clock) => new ZeroRecords(store, clock, () => 1_800_000_000_000 + board.clock.now() + set.by)) };
}

/** The cable is out for `ms`, and the board restarts meanwhile. */
async function pulledAndRestarted(a: Tab, ms: number): Promise<void> {
  a.endpoint.disconnect();
  await a.run(1000);
  a.session.acknowledgeLost();
  await power(a);
  await a.run(ms);
  a.endpoint.reconnect();
  await a.run(100);
  await a.open();
}

describe('two tabs', () => {
  it.each([1, 4])('a tab that had the board before asks for the zeros that are open since, cable out for %i h', async (hours) => {
    const board = await boardOn();
    await board.run(HOUR);
    const { tab: page } = browser(board);
    const b = page();
    await b.open();
    await b.close();
    const a = page();
    await a.open();
    await pulledAndRestarted(a, hours * HOUR);
    await setPosition(a);
    await a.close();
    await b.open();
    expect(b.session.snapshot).toMatchObject({ base: 'IDLE_UNHOMED', overlays: [] });
    expect(await b.start()).toMatchObject(RESTARTED);
    expect(b.session.request({ intent: 'goToZero', axes: ['x'], safeZ: 0 })).toMatchObject({ allowed: false, reason: 'The board restarted. Set X zero again.' });
  });

  it('the same when the other tab saw the restart itself', async () => {
    const board = await boardOn();
    await board.run(HOUR);
    const { tab: page } = browser(board);
    const b = page();
    await b.open();
    await b.close();
    const a = page();
    await a.open();
    await power(a);
    await acknowledged(a);
    await setPosition(a);
    await a.close();
    await b.open();
    expect(await b.start()).toMatchObject(RESTARTED);
  });

  it('the same for a tab that was open all the time and takes the port only now', async () => {
    const board = await boardOn();
    await board.run(HOUR);
    const { tab: page } = browser(board);
    const a = page();
    const b = page();
    await a.open();
    await pulledAndRestarted(a, MINUTE);
    await setPosition(a);
    await a.close();
    await b.open();
    expect(await b.start()).toMatchObject(RESTARTED);
  });
});

describe('the record of another tab', () => {
  it('a zero that the other tab has set again since is not asked for again', async () => {
    const board = await boardOn();
    await board.run(HOUR);
    const { tab: page } = browser(board);
    const b = page();
    await b.open();
    await b.close();
    const a = page();
    await a.open();
    await pulledAndRestarted(a, MINUTE);
    await setPosition(a);
    await setZero(a);
    await a.close();
    await b.open();
    expect(count(b).zeros).toEqual(open('restart', undefined, [2, 3, 4, 5, 6]));
    expect(await b.start()).toEqual(TAKEN);
  });

  it('a tab that cannot have the port leaves the record of the other as it is', async () => {
    const board = await boardOn();
    await board.run(HOUR);
    const { store, tab: page } = browser(board);
    const b = page();
    await b.open();
    await b.close();
    const a = page();
    await a.open();
    await pulledAndRestarted(a, MINUTE);
    await setPosition(a);
    board.endpoint.disconnect();
    await expect(b.open()).rejects.toThrow();
    await b.close();
    expect(store.get(ID)?.zeros).toEqual(open('restart'));
  });
});

/** A page connected for a minute, then closed: with Disconnect, or it goes without a word. */
async function used(onFor: number, { cleanly = true } = {}) {
  const board = await boardOn();
  await board.run(onFor);
  const kept = browser(board);
  const first = kept.tab();
  await first.open();
  await first.run(MINUTE);
  if (!cleanly) vi.spyOn(first.records, 'observe').mockReturnValue(undefined);
  await first.close();
  return { board, kept };
}

describe('a page opened new', () => {
  it.each([['with Disconnect', true], ['by a reload', false]])('finds that the board was switched off meanwhile, left %s', async (_how, cleanly) => {
    const { board, kept } = await used(HOUR, { cleanly });
    await board.run(10 * HOUR);
    await power(board);
    const next = kept.tab();
    await next.open();
    expect(next.session.snapshot).toMatchObject({ base: 'IDLE_UNHOMED', overlays: [] });
    expect(await next.start()).toMatchObject(RESTARTED);
    await setZero(next);
    expect(await next.start()).toEqual(TAKEN);
  });

  it('also when the board was on again for longer than before', async () => {
    const { board, kept } = await used(HOUR);
    await power(board);
    await board.run(10 * HOUR);
    const next = kept.tab();
    await next.open();
    expect(await next.start()).toMatchObject(RESTARTED);
  });

  it('asks for nothing when the board stayed on', async () => {
    const { board, kept } = await used(HOUR);
    await board.run(20 * HOUR);
    const next = kept.tab();
    await next.open();
    expect(await next.start()).toEqual(TAKEN);
  });

  it('cannot tell after a time that is long against how long the board had been on', async () => {
    const { board, kept } = await used(MINUTE);
    await board.run(20 * HOUR);
    const next = kept.tab();
    await next.open();
    expect(next.session.snapshot.overlays).toEqual([]);
    expect(await next.start()).toMatchObject(DOUBT);
  });

  it.each([['back', -HOUR, DOUBT], ['forward', HOUR, RESTARTED]])('asks for the zeros when the computer\'s clock was set %s', async (_way, by, refused) => {
    const { board, kept } = await used(HOUR);
    kept.set.by = by;
    await board.run(MINUTE);
    const next = kept.tab();
    await next.open();
    expect(await next.start()).toMatchObject(refused);
  });

  it('asks for them after a restart also when the computer\'s clock was set back by as long as the board had been on', async () => {
    const { board, kept } = await used(HOUR);
    await power(board);
    kept.set.by = -1000 * (kept.store.get(ID)?.look?.up as number);
    await board.run(MINUTE);
    const next = kept.tab();
    await next.open();
    expect(await next.start()).toMatchObject(DOUBT);
  });

  it('a board that this browser never saw starts without a question', async () => {
    const board = await boardOn();
    const next = browser(board).tab();
    await next.open();
    expect(await next.start()).toEqual(TAKEN);
  });

});

it('a connection that ended before the running time was read keeps the earlier look', async () => {
  const { board, kept } = await used(HOUR);
  const look = kept.store.get(ID)?.look;
  await power(board);
  const cut = kept.tab();
  let reads = 0;
  const observe = cut.records.observe.bind(cut.records);
  vi.spyOn(cut.records, 'observe').mockImplementation((s) => {
    observe(s);
    if (s.positionCount.id === ID && s.positionCount.epoch === undefined) reads += 1;
    if (reads === 1) board.endpoint.disconnect();
  });
  await cut.open().catch(() => undefined);
  await cut.close();
  expect(reads).toBeGreaterThan(0);
  expect(cut.session.state.positionCount.up).toBeUndefined();
  expect(kept.store.get(ID)?.look?.up).toBeCloseTo(look?.up as number);
  board.endpoint.reconnect();
  await board.run(100);
  const next = kept.tab();
  await next.open();
  expect(await next.start()).toMatchObject(RESTARTED);
});

it('a write that failed loses none of the open zeros of this page, and none of another tab', async () => {
  const board = await boardOn();
  await board.run(HOUR);
  const { store, tab: page } = browser(board);
  const a = page();
  await a.open();
  const put = vi.spyOn(store, 'set').mockImplementation(() => { throw new Error('quota'); });
  await pulledAndRestarted(a, MINUTE);
  await setPosition(a);
  await setZero(a, ['x']);
  await a.close();
  expect(store.get(ID)?.zeros).toEqual({});
  await a.open();
  expect(await a.start()).toMatchObject({ allowed: false, reason: 'The board restarted. Set Y and Z zero again.' });
  put.mockRestore();
  await a.close();
  await a.open();
  await setZero(a);
  expect(await a.start()).toEqual(TAKEN);
});

it('the look at the running time is written at rest and at the end, not at every report', async () => {
  const board = await boardOn();
  await board.run(HOUR);
  const { store, tab: page } = browser(board);
  const a = page();
  await a.open();
  const put = vi.spyOn(store, 'set');
  await a.run(10 * MINUTE);
  expect(put.mock.calls.length).toBeGreaterThanOrEqual(8);
  expect(put.mock.calls.length).toBeLessThanOrEqual(10);
  put.mockClear();
  await done(a, { intent: 'jog', axes: { x: 1 }, distanceMm: 5, feed: 600 }, 2000);
  expect(put.mock.calls.length).toBeLessThanOrEqual(1);
  put.mockClear();
  await a.close();
  expect(put).toHaveBeenCalledTimes(1);
});
