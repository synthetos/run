/**
 * A Pause while a job prepares holds the job before its first line. The machine is at rest all the time, but the strip
 * must say what the job card says, not that nothing changed. The phone's Pause ends in the same hold.
 */
import { expect, it, vi } from 'vitest';
import { h } from 'preact';
import { STOP_TEXT } from '@synthetos/safety';
import { StopControls } from '../src/live/stopControls.ts';
import { MachineStopService } from '../src/machine-worker/stopService.ts';
import { relayStops } from '../src/pendant-worker/relayStops.ts';
import { MachineStrip } from '../src/workspace/MachineStrip.ts';
import { stripStatus } from '../src/workspace/status.ts';
import { job, snap, view, type Snapshot } from './jobFixtures.ts';
import { runningBoard } from './qr/firstReport.ts';
import { all, byAttr, one, root, text } from './tree.ts';

const REST = { stat: 3, hold: 0, vel: 0, qr: 30, home: 0, pos: {}, mpo: {}, machineClass: 'end' };

function controls(own: () => void = () => undefined): StopControls {
  const c = new StopControls({
    broadcast: () => new Promise(() => undefined),
    pauseOwnWorker: own,
    timers: { setTimeout: () => 0, clearTimeout: () => undefined },
  });
  c.setLive(true);
  return c;
}

function strip(c: StopControls, s: Snapshot) {
  const v = view(s);
  const live = { ...v, message: { ...v.message, dro: { units: 'mm', axes: [] } } } as unknown as typeof v;
  return root(h('div', null, h(MachineStrip, { status: stripStatus(live, null), stop: c.view.value, previousSession: false, onPause: () => undefined, onStopJob: () => undefined })));
}

/** A started job of the simulated board, its checks done and no line sent. */
async function preparing() {
  const board = await runningBoard();
  for (let i = 0; i < 5000 && board.session.snapshot.job?.phase === 'checking'; i++) await board.run(1);
  expect(board.session.snapshot.job).toMatchObject({ phase: 'preparing', sent: 0 });
  return board;
}

const jobLines = (board: Awaited<ReturnType<typeof preparing>>) =>
  board.transports[0]!.writes.map((bytes) => new TextDecoder().decode(bytes)).filter((line) => line.startsWith('N'));

it('from Pause to the hold the strip says "Pausing…", then "Paused" for as long as the job is held', async () => {
  const board = await preparing();
  const c = controls(() => void board.session.feedhold());
  const bands = new Set<unknown>();
  const show = () => {
    c.setSnapshot(board.session.snapshot);
    bands.add(c.view.value.band);
  };
  show();
  board.session.subscribe(show);
  bands.clear();
  c.pause();
  bands.add(c.view.value.band);
  await board.run(8000);
  expect(board.session.snapshot.job?.phase).toBe('paused');
  expect([...bands]).toEqual(['pausing', null]);
  const shown = strip(c, board.session.snapshot);
  expect(text(one(shown, byAttr('data-strip', 'state')))).toBe(STOP_TEXT.paused);
  expect(text(shown)).not.toContain(STOP_TEXT.pausedIdle);
  expect(text(shown).split(STOP_TEXT.paused)).toHaveLength(2);
});

it('a second Pause on the held job says no "nothing changed" either', () => {
  const c = controls();
  c.setSnapshot(snap({ base: 'HELD', live: REST, job: job({ phase: 'paused', startedAt: 1 }) }));
  c.pause();
  expect(c.view.value).toMatchObject({ band: null, prominent: false });
});

it.each([[0, STOP_TEXT.paused], [1, STOP_TEXT.pausedSpindleOn]])('a job held at rest is not "Machine idle" (spe %i)', (spe, title) => {
  const held = snap({ base: 'HELD', overlays: [], live: { ...REST, spe }, job: job({ phase: 'paused', startedAt: 1 }) });
  expect(text(one(strip(controls(), held), byAttr('data-strip', 'state')))).toBe(title);
});

it('both stop buttons stay where they are and stay usable through the hold', () => {
  const c = controls();
  const places = (s: Snapshot) => {
    c.setSnapshot(s);
    const section = one(strip(c, s), byAttr('data-region', 'machine-strip'));
    const buttons = all(section, byAttr('data-machine-control', 'stop'));
    expect(buttons.map((b) => b.props['disabled'])).toEqual([undefined, undefined]);
    return [buttons.map((b) => b.props['data-action']), all(section.children.at(-1) as typeof section, byAttr('data-machine-control', 'stop')).length];
  };
  const running = places(snap({ base: 'PREAMBLE', live: REST, job: job({ phase: 'preparing', startedAt: 1 }) }));
  c.pause();
  expect(places(snap({ base: 'RUNNING', live: REST, job: job({ phase: 'pausing', startedAt: 1 }) }))).toEqual(running);
  expect(places(snap({ base: 'HELD', live: REST, job: job({ phase: 'paused', startedAt: 1 }) }))).toEqual(running);
  expect(running[1]).toBe(2);
});

it('the phone\'s Pause, from the pendant host to the session: the job is held and the phone is told', async () => {
  const board = await preparing();
  const written = vi.spyOn(board.session, 'stopWritten');
  const stops = new MachineStopService({ session: board.session, instance: 'local', channel: null, locks: null });
  // The two ends of the port between the pendant host's worker and the machine worker.
  const host = { onmessage: null, postMessage: (data: unknown) => machine.onmessage!({ data } as MessageEvent) } as unknown as MessagePort;
  const machine = { onmessage: null, close: () => undefined, postMessage: (data: unknown) => host.onmessage!({ data } as MessageEvent) } as unknown as MessagePort;
  await stops.attachPhone(machine);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(stops.machine!));
  const receipts: unknown[] = [];
  const link = relayStops(host).open(
    { session: '12'.repeat(16), pendantId: 'ab'.repeat(8), clientKind: 2, n: 1 },
    async (row) => void receipts.push(row),
    vi.fn(),
  );
  try {
    link.request({ id: 4, machine: new DataView(hash).getUint32(0, true) || 1, opId: 1, action: 1, target: 0 });
    await board.run(8000);
    expect(written.mock.calls).toEqual([['feedhold']]);
    expect(board.session.snapshot).toMatchObject({ base: 'HELD', job: { phase: 'paused', sent: 0 } });
    expect(jobLines(board)).toEqual([]);
    expect(receipts).toEqual([1, 2, 3].map((phase) => expect.objectContaining({ id: 66, opId: 1, phase })));
  } finally {
    link.close();
  }
});
