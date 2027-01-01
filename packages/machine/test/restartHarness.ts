/** A session on a simulated board that can restart, with or without its start-up line being heard. */
import { expect } from 'vitest';
import type { OpenZeros } from '../src/index.ts';
import { EN_APPROVED, JOBS_RELEASE, runUntil, start } from './jobHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

/** Cuts from X2 to X20 at Z-3, in the system the board is in. */
export const FILE = 'G21 G90\nG0 Z5\nG0 X2 Y2\nG1 Z-3 F300\nG1 X20\nG0 Z5\nM30';
export const ID = 'SIM-EN-0001';
export const RESET = 0x18;
export const VERIFY = { intent: 'positionVerify' } as const;
export const REFUSED = { allowed: false, reason: 'Position not verified.' };
/** The switches of a machine that homes X, Y and Z. */
export const SWITCHES = { __layout: 10002, xam: 1, yam: 1, zam: 1, aam: 0, xsn: 1, xsv: 1500, xtm: 150, ysn: 1, ysv: 1500, ytm: 150, zsn: 0, zsx: 1, zsv: 400, ztn: 0, ztm: 40 };

export type MachineConnectOptions = NonNullable<Parameters<Harness['session']['connect']>[1]>;

export interface Board { readonly h: Harness; readonly mute: (on: boolean) => void }

/** These axes of each system (all six without a list) are open for this cause. */
export function open(cause: 'restart' | 'doubt', axes: readonly string[] = ['x', 'y', 'z', 'a'], systems: readonly number[] = [1, 2, 3, 4, 5, 6]): OpenZeros {
  return Object.fromEntries(systems.map((system) => [system, Object.fromEntries(axes.map((axis) => [axis, cause]))]));
}

/** The same once X, Y and Z were set again in G54. */
export const openButG54 = (cause: 'restart' | 'doubt'): OpenZeros => ({ ...open(cause), ...open(cause, ['a'], [1]) });

interface BoardOptions { readonly homed?: readonly ('x' | 'y' | 'z')[]; readonly eeprom?: Readonly<Record<string, number>> }

/** A session whose board can be made to talk into the void. */
export async function connected(options: MachineConnectOptions = {}, { homed = [], eeprom }: BoardOptions = {}): Promise<Board> {
  const device = { start: 'ready', rxm: 0, id: ID, ...(eeprom === undefined ? {} : { eeprom }) } as const;
  const h = harness('en', { device, session: { manifest: EN_APPROVED, release: { ...JOBS_RELEASE, settings: true } } });
  let muted = false;
  const listen = h.endpoint.onHostData.bind(h.endpoint);
  h.endpoint.onHostData = (receive) => listen((bytes) => { if (!muted) receive(bytes); });
  if (homed.length > 0) h.device.setHomed([...homed]);
  void h.session.connect(PORT, options);
  await h.run(4000);
  return { h, mute: (on) => { muted = on; } };
}

export const at = (h: Harness, axis: number): number => h.device.snapshot().position[axis] as number;
export const count = (h: Harness) => h.session.snapshot.positionCount;

/** A line that reaches the board from elsewhere. */
export function fromElsewhere(h: Harness, line: string): void {
  for (const c of `${line}\n`) h.device.receive(c.charCodeAt(0), false);
}

/** The job runs until the tool is at Z-3 in the work. */
export async function cutting(h: Harness, file = FILE): Promise<void> {
  await start(h, file);
  expect(await runUntil(h, () => at(h, 0) > 8 && at(h, 2) < -2.9, 20_000)).toBe(true);
}

export async function acknowledged(h: Harness): Promise<void> {
  h.session.stopJob();
  await h.run(15_000);
  expect(h.session.ackFault()).toEqual({ allowed: true });
  await h.run(8000);
  expect(h.session.snapshot).toMatchObject({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'] });
}

/** The board restarts, its start-up line is heard, and the fault is acknowledged. */
export async function restarted(h: Harness): Promise<void> {
  h.device.receive(RESET, false);
  await h.run(6000);
  await acknowledged(h);
}

export async function again(h: Harness, options: MachineConnectOptions = {}): Promise<void> {
  void h.session.connect(PORT, options);
  await h.run(5000);
}

export async function pulled(h: Harness, meanwhile: () => Promise<void> = () => h.run(1000)): Promise<void> {
  h.endpoint.disconnect();
  await h.run(1000);
  h.session.acknowledgeLost();
  await meanwhile();
  h.endpoint.reconnect();
  await h.run(100);
  await again(h);
}

/** The board gets the next `times` reads of the running time damaged. `asked` counts all of them. */
export function damaged(h: Harness, times: number): { asked: number } {
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  const state = { asked: 0 };
  h.endpoint.hostWrite = (bytes) => {
    const line = new TextDecoder().decode(bytes);
    if (!line.startsWith('{"rt"')) return send(bytes);
    state.asked += 1;
    return send(state.asked > times ? bytes : new TextEncoder().encode(line.replace('"rt"', '"r~"')));
  };
  return state;
}

/** A silence on a board at rest, ended by an answer: a heartbeat would bring the running time itself. */
export async function silence({ h, mute }: Board, times: number, restart: boolean): Promise<{ asked: number }> {
  mute(true);
  if (restart) h.device.receive(RESET, false);
  expect(await runUntil(h, () => h.session.snapshot.overlays.includes('STALE'), 30_000)).toBe(true);
  // Away from 0, so that the position alone proves nothing.
  if (restart) fromElsewhere(h, 'G91 G0 X1');
  await h.run(2000);
  const reads = damaged(h, times);
  mute(false);
  expect(h.session.read(['stat'])).toEqual({ allowed: true });
  return reads;
}

/** Both reads of the running time are answered, before the next heartbeat. */
export const settled = (h: Harness, reads: { asked: number }): Promise<boolean> =>
  runUntil(h, () => reads.asked === 2 && h.session.state.expected.length === 0 && h.session.state.positionCount.look === undefined, 900, 1);

/** A press that is taken and has ended. */
export async function done(h: Harness, request: Parameters<Harness['session']['request']>[0], ms = 5000): Promise<void> {
  expect(h.session.request(request)).toEqual({ allowed: true });
  await h.run(ms);
}

export const setPosition = (h: Harness): Promise<void> => done(h, { intent: 'setMachinePosition', axes: ['x', 'y', 'z'] });
export const setZero = (h: Harness, axes: readonly ('x' | 'y' | 'z' | 'a')[] = ['x', 'y', 'z']): Promise<void> => done(h, { intent: 'setWorkZero', axes });
