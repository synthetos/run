/**
 * The Console command line's reads (WORKSPACE_FEATURES "Console command
 * line", Phase 1: reads only). One allowlisted GET through the machine
 * worker's `read` request, the same path as the settings backup: the session
 * checks the token against the dialect's read allowlist again (SAFETY H37)
 * and sends `{"<token>":null}`. Nothing here can write to the board.
 *
 * The answer arrives in a later snapshot (`values[token]`), so the read waits
 * for a value newer than the one before, the link to change, or a timeout.
 */
import { ReadAnswers } from './readAnswers.ts';
import type { MachineReply, WorkerStatus } from '../machine-worker/rpc.ts';

type SessionSnapshot = WorkerStatus['session'];

/** How long a console read waits for its answer. */
export const CONSOLE_READ_TIMEOUT_MS = 5000;

/** Base states in which a job is streaming (SAFETY §4.1): the command line sends nothing then. */
export const JOB_STREAMING_STATES: ReadonlySet<string> = new Set(['PREAMBLE', 'RUNNING', 'HOLD_REQUESTED', 'HELD', 'BARRIER_DRAINING', 'PROGRAM_PAUSED', 'END_HOLDBACK', 'STOPPING_JOB']);

export function jobStreaming(s: Pick<SessionSnapshot, 'base'> | null): boolean {
  return s !== null && JOB_STREAMING_STATES.has(s.base);
}

export type ConsoleAnswer =
  | { readonly ok: true; readonly value: unknown; readonly status: number; readonly raw: string | null }
  | { readonly ok: false; readonly message: string };

export interface ConsoleReadDeps {
  readonly snapshot: () => SessionSnapshot | null;
  readonly read: (tokens: readonly string[]) => Promise<MachineReply | { readonly ok: false; readonly message: string }>;
  readonly transcript: () => Promise<string | null>;
  readonly setTimeout: (fn: () => void, ms: number) => unknown;
  readonly clearTimeout: (handle: unknown) => void;
}

/** Receive records are arbitrary byte chunks. Decode after joining, keeping line boundaries. */
function receivedLines(jsonl: string): string[] {
  const bytes: number[] = [];
  for (const row of jsonl.trim().split('\n').slice(-400)) {
    try {
      const e = JSON.parse(row) as { dir?: unknown; hex?: unknown };
      if (e.dir !== 'rx') continue;
      if (typeof e.hex !== 'string' || !/^(?:[0-9a-f]{2})*$/i.test(e.hex)) return [];
      for (let i = 0; i < e.hex.length; i += 2) bytes.push(Number.parseInt(e.hex.slice(i, i + 2), 16));
    } catch {
      // Never join bytes across a gap in the transcript.
      bytes.length = 0;
    }
  }
  return new TextDecoder().decode(Uint8Array.from(bytes)).split(/[\r\n]+/);
}

/** Preserve the board's formatting. Only complete replies can replace the parsed fallback. */
export function rawAnswer(jsonl: string | null, token: string): string | null {
  if (jsonl === null) return null;
  for (const line of receivedLines(jsonl).reverse()) {
    if (!line.trim()) continue;
    try {
      const reply = (JSON.parse(line) as { r?: unknown })?.r;
      if (reply && typeof reply === 'object' && Object.hasOwn(reply, token)) return line;
    } catch {
      if (line.includes(JSON.stringify(token))) return null;
    }
  }
  return null;
}

export class ConsoleReader {
  readonly #answers = new ReadAnswers(CONSOLE_READ_TIMEOUT_MS);
  #busy = false;

  get busy(): boolean {
    return this.#busy;
  }

  /** Feed every snapshot from the worker. */
  onSnapshot(s: SessionSnapshot): void {
    this.#answers.onSnapshot(s);
  }

  /** One read of `token`. Refused while a job streams, while another console read waits, or with no board. */
  async read(token: string, deps: ConsoleReadDeps): Promise<ConsoleAnswer> {
    const s = deps.snapshot() ?? this.#answers.snapshot;
    if (s === null || s.base === 'NOT_CONNECTED') return { ok: false, message: 'No board is connected.' };
    if (jobStreaming(s)) return { ok: false, message: 'A job is streaming, so the command line sends nothing until it ends.' };
    if (this.#busy) return { ok: false, message: 'Wait for the answer to the last read.' };
    this.#busy = true;
    try {
      const before = s.values[token];
      const reply = await deps.read([token]).catch((e: unknown) => ({ ok: false as const, message: e instanceof Error ? e.message : String(e) }));
      if (!reply.ok) {
        const d = 'decision' in reply ? reply.decision : undefined;
        return { ok: false, message: d === undefined ? reply.message : `${d.reason} ${d.remedy}`.trim() };
      }
      const answer = await this.#answers.wait(token, before, s.epoch, deps);
      if (answer === 'link') return { ok: false, message: 'The connection changed before the board answered.' };
      if (answer === 'timeout') return { ok: false, message: `No answer within ${CONSOLE_READ_TIMEOUT_MS / 1000} s.` };
      const raw = rawAnswer(await deps.transcript().catch(() => null), token);
      return { ok: true, value: answer.value, status: answer.status, raw };
    } finally {
      this.#busy = false;
    }
  }
}
