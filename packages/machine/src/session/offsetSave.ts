/**
 * The late save of a zero (firmware 450.07 and up, cm_coords.c). A `G10 L2` or `L20` that the board takes while it moves,
 * or with another byte right behind it, is saved later: at rest, after a silence in both directions, or from 5 s at rest
 * on even between two reads. In that save, about 30 ms for each changed value, the board hears nothing. A line sent then
 * is lost, the board goes into alarm 13 and a finished job is called failed (test board, 2027-01-01).
 *
 * So Run notes each value such a line may change. Once the board reports rest, nothing is sent until the save must be
 * over: `silenceMs` after the last byte, in which the save begins, then `perValueMs` for each value (the dialect's data).
 * A heartbeat ends the wait at once: it comes only after a second of silence on a board where nothing runs, so behind
 * the save.
 *
 * - What stops or switches off never waits. In the silence it is heard, and the silence begins again. In the save it may
 *   be lost; then the board's alarm switches the spindle and the coolant off by itself.
 * - A job goes on while it runs: its lines follow an answer at once, so they never come after a silence.
 * - A zero that Run sets at rest is saved before its answer, as nothing else is sent before that (`alone`).
 * - A dwell can run although the board reports rest (dwell.ts). Only the heartbeat shows that it is over.
 *
 * Pure.
 */
import type { MachineClass } from '@synthetos/protocol';
import { WORD } from './fileModes.ts';
import type { SessionEffect, SessionEvent, SessionState, TimerId } from './types.ts';

interface SaveTx {
  readonly s: SessionState;
  readonly fx: readonly SessionEffect[];
  set(patch: Partial<SessionState>): void;
  arm(id: TimerId, ms: number): void;
  cancel(id: TimerId): void;
}

/** The offsets a line may change, as `54x`. */
export function offsetsSet(line: string): readonly string[] {
  if (!line.includes('10')) return [];
  const words = [...line.matchAll(WORD)].map((w) => ({ letter: (w[1] as string).toLowerCase(), value: Number(w[2]) }));
  if (!words.some((w) => w.letter === 'g' && w.value === 10)) return [];
  const system = 53 + (words.find((w) => w.letter === 'p')?.value ?? 1);
  return words.filter((w) => 'xyzabc'.includes(w.letter)).map((w) => `${system}${w.letter}`);
}

/** The board runs no cycle: it may save. */
const RESTS: ReadonlySet<MachineClass | undefined> = new Set<MachineClass>(['idle', 'end', 'programStop', 'alarm']);
const atRest = ({ live }: SessionState): boolean => RESTS.has(live.machineClass);

/** An accepted dwell may still run. An M0 comes after every dwell before it. */
function dwellOpen(s: SessionState): boolean {
  return s.dwellWait != null && !s.live.hold;
}

/** Run is stopping, or on its way to the M5 and M9 of a tool change: its reads keep the silence from coming about. */
function stopping(s: SessionState): boolean {
  if (s.motion?.reason === 'stopJob' || s.job?.phase === 'outputsOff') return true;
  return s.job?.phase === 'draining' && s.job.stop?.kind === 'toolChange' && !dwellOpen(s);
}

/** A save is owed and the board rests: nothing may be sent but what stops. */
export function savePending(s: SessionState): boolean {
  return s.offsetSave?.phase !== undefined && s.offsetSave.alone === undefined && !stopping(s);
}

/** The next line of the queue must wait. */
export function waitsForSave(s: SessionState): boolean {
  const intent = s.queue[0]?.intent;
  return savePending(s) && intent !== 'spindleOffNow' && intent !== 'stopJob';
}

/** Job lines: they may go right after a line of the board, before any silence. */
export function jobWaitsForSave(s: SessionState, event: SessionEvent): boolean {
  return savePending(s) && event.type !== 'inbound';
}

/** Before anything is written: a zero that was answered alone is saved, and a heartbeat comes behind the save. */
export function endSave(t: SaveTx, event: SessionEvent): void {
  const save = t.s.offsetSave;
  if (save === undefined) return;
  const { alone } = save;
  if (alone !== undefined && ![t.s.writing, ...t.s.expected].some((e) => e?.line === alone.line)) {
    if (t.s.sent.realtime === alone.realtime) t.set({ offsetSave: undefined });
    else t.set({ offsetSave: { values: save.values } });
  }
  if (event.type === 'inbound' && event.event.kind === 'Heartbeat' && save.phase === 'save') t.set({ offsetSave: undefined });
}

/** The silence is over, so the save has begun; or the save is over. */
export function onSaveTimer(t: SaveTx, watchdogMs: number): void {
  const { offsetSave: save, dialect, dwellWait, reports } = t.s;
  const rule = dialect?.limits.offsetSave;
  /* c8 ignore next -- the timer runs only with a save owed, on a board with this rule */
  if (save === undefined || rule === undefined) return;
  if (save.phase === 'save') {
    t.set({ offsetSave: undefined });
    return;
  }
  t.set({ offsetSave: { ...save, phase: 'save' } });
  // The board says nothing while a dwell runs, and a heartbeat a second after it.
  if (dwellOpen(t.s) && reports.heartbeatMs !== null) t.arm('watchdog', watchdogMs + (dwellWait?.durationMs as number));
  else t.arm('save', save.values.length * rule.perValueMs);
}

/** The zeros in the lines just written. */
function noteZeros(t: SaveTx): void {
  if (t.s.dialect?.limits.offsetSave === undefined) return;
  for (const e of t.fx) {
    const values = e.kind === 'writeLine' ? offsetsSet(e.line) : [];
    if (e.kind !== 'writeLine' || values.length === 0) continue;
    const before = t.s.offsetSave;
    const alone = before === undefined && e.intent !== 'jobLine' && atRest(t.s) && !dwellOpen(t.s);
    t.set({ offsetSave: { values: [...new Set([...(before?.values ?? []), ...values])], ...(alone ? { alone: { line: e.line, realtime: t.s.sent.realtime } } : {}) } });
  }
}

/** After everything of this event was written: every byte in either direction begins the silence again. */
export function watchSave(t: SaveTx, event: SessionEvent): void {
  noteZeros(t);
  const save = t.s.offsetSave;
  if (save === undefined) {
    t.cancel('save');
    return;
  }
  if (!atRest(t.s)) {
    t.cancel('save');
    if (save.phase !== undefined) {
      const { phase: _phase, ...owed } = save;
      t.set({ offsetSave: owed });
    }
    return;
  }
  const sent = event.type === 'lineWritten' || t.fx.some((e) => e.kind === 'writeLine' || e.kind === 'writeRealtime');
  if (save.phase !== undefined && !sent && (event.type !== 'inbound' || save.phase === 'save')) return;
  t.set({ offsetSave: { ...save, phase: 'silence' } });
  t.arm('save', (t.s.dialect?.limits.offsetSave as { readonly silenceMs: number }).silenceMs);
}
