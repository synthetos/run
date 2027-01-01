/** A real session on a simulated board with its boot program, which stops answering at the write of yvm. */
import { FirmwareSession } from '@synthetos/machine';
import { PHASE_1_SETTINGS_RELEASE } from '@synthetos/safety';
import { planSettingsWrite, type PlannedChange, type SettingValue } from '@synthetos/schema';
import { FlashableBoard, SimEndpoint, VirtualClock } from '@synthetos/testkit';
import { EN_APPROVED } from '../../../packages/machine/test/jobHarness.ts';
import { flush, microtasks, PORT, SimTransport, simSource } from '../../../packages/machine/test/simTransport.ts';
import type { MachineRequest } from '../src/machine-worker/rpc.ts';

/** At the write: the board resets, or only that line is lost, or the board is silent for good. */
export type AtWrite = 'reset' | 'lost' | 'dead';
/** The first line of a settings read. */
export const SETTINGS_READ = '{"sys":null}';
export const RECONNECT = "Reconnect and check the board's settings.";

export function silentBoard(how: AtWrite) {
  const clock = new VirtualClock();
  const board = new FlashableBoard({ id: 'SIM-A' });
  const endpoint = new SimEndpoint({ clock, device: board });
  /** Lines since the write, with the board's state when they arrived. */
  const after: { at: number; state: string; text: string }[] = [];
  let wroteAt = -1;
  let line = '';
  let held: [number, boolean][] = [];
  const receive = board.receive.bind(board);
  board.receive = (byte, overrun) => {
    line += String.fromCharCode(byte);
    held.push([byte, overrun]);
    if (byte !== 10) return;
    const [text, bytes] = [line.trim(), held];
    line = '';
    held = [];
    if (wroteAt >= 0) after.push({ at: clock.now() - wroteAt, state: board.state, text });
    if (wroteAt < 0 && /"yvm":\d/.test(text)) {
      wroteAt = clock.now();
      if (how === 'reset') board.resetBoard();
      return;
    }
    if (wroteAt < 0 || how !== 'dead') for (const [b, o] of bytes) receive(b, o);
  };
  const session = new FirmwareSession({ source: simSource(() => new SimTransport(endpoint)), clock, manifest: EN_APPROVED, release: PHASE_1_SETTINGS_RELEASE });
  const run = async (ms: number): Promise<void> => {
    const target = clock.now() + ms;
    await flush();
    for (let next = clock.nextAt(); next !== undefined && next <= target; next = clock.nextAt()) {
      clock.advanceTo(next);
      await microtasks();
    }
    clock.advanceTo(target);
    await flush();
  };
  return {
    board, session, after, run,
    async connect(): Promise<void> {
      void session.connect(PORT);
      await run(8000);
    },
    /** Runs until yvm is written. */
    async untilWritten(): Promise<boolean> {
      for (let i = 0; i < 400 && wroteAt < 0; i++) await run(50);
      return wroteAt > 0;
    },
    /** The machine worker's answer to a page. */
    async answer(request: MachineRequest): Promise<unknown> {
      if (request.kind === 'settingWrite') {
        const decision = session.writeSetting(request.key, request.value);
        return decision.allowed ? { ok: true, kind: 'settingWrite', id: session.snapshot.settingWrite?.id } : { ok: false, message: decision.reason };
      }
      if (request.kind !== 'read') return { ok: true };
      const decision = session.read(request.tokens);
      return decision.allowed ? { ok: true } : { ok: false, message: decision.reason };
    },
  };
}

/** X and Y maximum velocity from the board's 800 to 1000, as a page plans it. */
export function twoChanges(settings: Readonly<Record<string, SettingValue>>): readonly PlannedChange[] {
  const plan = planSettingsWrite('tinyg-en', [{ key: 'xvm', value: 1000 }, { key: 'yvm', value: 1000 }], settings);
  if (!plan.ok) throw new Error(JSON.stringify(plan.refused));
  return plan.changes;
}
