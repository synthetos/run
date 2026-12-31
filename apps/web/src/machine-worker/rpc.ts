import type { SettingGuard } from './settingGuard.ts';
import { MAX_READ_TOKENS, parseSettingGuard } from './settingGuardRpc.ts';
import { plainKeys } from './plainKeys.ts';
import { validRequestId } from './stopChannel.ts';
import { parseJobCommand, type JobCommand } from './jobRpc.ts';
/**
 * The messages between the main thread and `machine.worker` (ROADMAP P0-14,
 * P1-02; RUN_PLAN §5.4).
 *
 * Every request is a structured-clone message posted to the worker with a
 * `MessagePort` in `ports[0]`; the worker answers on that port. A reply port
 * per request keeps answers matched to questions without ids and lets a
 * caller await one answer. `subscribe` keeps its port: the worker posts the
 * session snapshot on it (at most 20 per second, OLD-TP §4.2) until another
 * `subscribe` replaces it.
 *
 * Requests are parsed strictly: a plain object with exactly the keys its
 * kind allows, `v === RPC_VERSION`, and a known `kind`. Anything else is
 * answered with an `invalid-request` refusal and does nothing.
 *
 * Version 3 (P1-02): `open` starts the read-only `MachineSession` (it
 * writes `{sr:null}` and the probe GETs, nothing else), `close` is the
 * session's Disconnect, `status` carries the session snapshot, and
 * `intent`, `read` and `subscribe` are new. Every intent is decided by the
 * session through the allow-matrix; a refusal comes back with the matrix's
 * `{reason, remedy, citation}`.
 *
 * `prepare` (additive): holds an unopened transport and returns a short-lived,
 * single-use ticket. Serial `open` requires that ticket, after the window
 * confirms its original grant objects. There is no re-enumeration on open.
 *
 * `transcript` (P1-08, additive) answers with the session's wire transcript
 * (`{t, dir, hex}` JSONL) of the last link that opened, for bench runs. It
 * only reads; it never touches the port.
 *
 * D1 (sign-in required to connect and start): the sign-in gate lives in the
 * main-thread UI. Nothing in this protocol carries, and nothing in the
 * worker consults, a session or an account (DECISIONS D1 safety condition).
 */
import { isPortSelector, type DroView, type PortSelector, type SessionSnapshot, type TransportInfo, type TransportSource } from '@synthetos/machine';
import type { Decision } from '@synthetos/safety';
import { parseTranscript } from './transcriptRpc.ts';
import { MAX_TRUSTED_BUILDS, parseTrustedBuild, type TrustedBuild } from './approval.ts';
import type { FlashBackupsMessage, FlashView, PostFlashView } from './flashService.ts';

export const RPC_VERSION = 3;

export const REQUEST_KINDS = ['prepare', 'open', 'close', 'status', 'intent', 'read', 'subscribe', 'transcript', 'drift', 'motion', 'settingWrite', 'job', 'flash'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

/** Intents the window may send. Everything else the session does on its own. */
export const WINDOW_INTENTS = ['feedhold', 'stopJob', 'spindleOffNow', 'ackFault', 'acknowledgeLost'] as const;
export type WindowIntent = (typeof WINDOW_INTENTS)[number];

import { parseMotionCommand, type MotionCommand } from './motionRpc.ts';
export type { MotionAxis, MotionCommand } from './motionRpc.ts';

/**
 * Phase 3 job commands (additive; owner 2026-11-02, SAFETY §4.4a). The worker hands each to the session, which
 * decides it through the allow-matrix (the `jobs` kind, on only with the jobs release) and the job's own checks.
 * Pause and Stop job are the window intents (`feedhold`, `stopJob`): never gated, never here.
 * - `load`: the file text, sanitised in the worker with the live board's values; `null` text unloads.
 * - `start`: the page's breakpoints and confirmations (C36 unhomed, C31 work zero, C32 spindle).
 * - `resume`: after a pause, a stop point, a refused line (`skip`, C33) or a tool change (`spindleRestart`, C35).
 * - `breakpoints`: the G-code list's breakpoints, any time.
 * - `lineModeMemory`: what this computer remembers of the board's `rxm` (H77), for link `epoch`.
 */
export type { JobCommand } from './jobRpc.ts';

import { parseFlashCommand, MAX_BOARD_ID_LENGTH, type FlashCommand } from './flashRpc.ts';
export { MAX_BOARD_ID_LENGTH, type FlashCommand } from './flashRpc.ts';

/** Most tokens one `read` may name, and the longest token. */
export { MAX_READ_TOKENS };
export const MAX_TOKEN_LENGTH = 16;
export type MachineRequest =
  | { readonly v: typeof RPC_VERSION; readonly kind: 'prepare'; readonly port: PortSelector }
  /** `previousSessionEnded`: a reload or discard ended a LIVE session (W6), so the connect starts UNKNOWN (SAFETY §3). */
  | {
      readonly v: typeof RPC_VERSION;
      readonly kind: 'open';
      readonly port: PortSelector;
      readonly preparation?: number;
      readonly boardId: string | null;
      readonly previousSessionEnded: boolean;
      readonly previousBoards?: readonly string[];
      /** Custom builds the user trusted, each for one board (SAFETY H87; the page's device-safety records). */
      readonly trusted?: readonly TrustedBuild[];
    }
  | { readonly v: typeof RPC_VERSION; readonly kind: 'close' | 'status' | 'subscribe' }
  | { readonly v: typeof RPC_VERSION; readonly kind: 'transcript'; readonly report?: 'count' | number }
  /** `press`: Stop job only, the press it came from (stopPress.ts). */
  | { readonly v: typeof RPC_VERSION; readonly kind: 'intent'; readonly intent: WindowIntent; readonly press?: string }
  | { readonly v: typeof RPC_VERSION; readonly kind: 'read'; readonly tokens: readonly string[] }
  /** P1-07: the window's settings drift check found a difference on link `epoch` (NEEDS_REVIEW; it can only add the overlay). */
  | { readonly v: typeof RPC_VERSION; readonly kind: 'drift'; readonly epoch: number; readonly resolved?: true }
  /**
   * One settings write (SAFETY §4.6, amendment 2026-11-02; additive). The session decides it (the settings
   * release, the allow-matrix, the schema, the idle gate) and reports the result in `snapshot.settingWrite`
   * under the id the reply carries.
   */
  | { readonly v: typeof RPC_VERSION; readonly kind: 'settingWrite'; readonly key: string; readonly value: number; readonly guard: SettingGuard }
  | { readonly v: typeof RPC_VERSION; readonly kind: 'motion'; readonly command: MotionCommand }
  | { readonly v: typeof RPC_VERSION; readonly kind: 'job'; readonly command: JobCommand }
  | { readonly v: typeof RPC_VERSION; readonly kind: 'flash'; readonly command: FlashCommand };

/** The link, in the words of the Phase 0 protocol: derived from the session's base state and LOST. */
export type WorkerState = 'idle' | 'opening' | 'open' | 'lost';

export interface WorkerStatus {
  /** Which transport source this build has (`none` in a production build). */
  readonly source: TransportSource['kind'];
  readonly state: WorkerState;
  readonly session: SessionSnapshot;
}

export type RefusalCode =
  /** The message was not a valid request. */
  | 'invalid-request'
  /** This build has no transport, or no port was chosen. */
  | 'unavailable'
  /** The session (through the allow-matrix) refused the request. */
  | 'denied'
  /** The guard or the port refused the open. */
  | 'open-failed'
  /** Live control is not offered on this operating system (mobile, ChromeOS, unknown; T-S77). */
  | 'platform';

export type Denial = Extract<Decision, { allowed: false }>;

export type MachineReply =
  | { readonly v: typeof RPC_VERSION; readonly ok: true; readonly kind: 'prepare'; readonly preparation: number }
  | { readonly v: typeof RPC_VERSION; readonly ok: true; readonly kind: 'open'; readonly info: TransportInfo }
  | { readonly v: typeof RPC_VERSION; readonly ok: true; readonly kind: 'close' | 'subscribe' | 'intent' | 'read' | 'drift' | 'motion' | 'job' | 'flash' }
  | { readonly v: typeof RPC_VERSION; readonly ok: true; readonly kind: 'status'; readonly status: WorkerStatus }
  /** The settings write was accepted; its result appears in `snapshot.settingWrite` with this id. */
  | { readonly v: typeof RPC_VERSION; readonly ok: true; readonly kind: 'settingWrite'; readonly id: number }
  /**
   * The wire transcript of the last link that opened, as `{t, dir, hex}` JSONL (P1-08). `flash`, after a firmware
   * update ran: the bootloader link's bytes in the same format, `t` in ms since that run asked for the bootloader.
   */
  | { readonly v: typeof RPC_VERSION; readonly ok: true; readonly kind: 'transcript'; readonly cursor?: number; readonly jsonl: string; readonly events: number; readonly flash?: { readonly jsonl: string; readonly events: number; readonly entryJson?: string | null } }
  | {
      readonly v: typeof RPC_VERSION;
      readonly ok: false;
      readonly kind: RequestKind | 'invalid';
      readonly code: RefusalCode;
      readonly message: string;
      /** For `denied`: the allow-matrix decision, shown verbatim by the UI. */
      readonly decision?: Denial;
    };

/** What the worker posts on a subscribed port. */
export interface SnapshotMessage {
  readonly revision?: number;
  readonly jobRun?: number;
  readonly v: typeof RPC_VERSION;
  readonly kind: 'snapshot';
  readonly snapshot: SessionSnapshot;
  /**
   * P1-07: the DRO view of this snapshot, computed in the worker at post
   * time (ages are on the worker's clock; the window adds the time since it
   * received the message), with the lag thresholds it was computed with.
   */
  readonly dro: DroView;
  readonly lag: { readonly amberMs: number; readonly redMs: number };
  /** The settings-write phase switch is on in this worker (bench and staging; never production). */
  readonly settingsWrites?: boolean;
  /** The motion capability flag of this worker (Phase 2: bench and staging origins only, SAFETY §4.5b). */
  readonly motion: boolean;
  readonly observer?: boolean;
  /** Stop capability of the port, independent of who may start motion. */
  readonly outputStops?: boolean;
  /** The jobs phase switch of this worker (Phase 3: bench and staging only, never production). */
  readonly jobs?: boolean;
  /** Time since the job started (or its run time once ended), ms on the worker's clock at post time; null without one. */
  readonly jobElapsedMs?: number | null;
  /** The flasher phase switch of this worker (bench and staging only, never production). */
  readonly flasher?: boolean;
  /** The firmware update in progress or just finished, or null. */
  readonly flash?: FlashView | null;
  /** The post-flash lock of the connected board, or null. */
  readonly postFlash?: PostFlashView | null;
  /** The old-firmware gate: the board's build is below the signed list's minimum for its hardware. */
  readonly oldFirmware?: { readonly fb: number; readonly minimumFb: number } | null;
  /** The port is the test kit's simulated board (fake-serial builds only). */
  readonly simulated?: boolean;
}

/** Posted once on the subscribed port during an update: the backups the page must store before anything is written. */
export interface FlashBackupsPost {
  readonly v: typeof RPC_VERSION;
  readonly kind: 'flashBackups';
  readonly backups: FlashBackupsMessage;
}

function isRequestKind(value: unknown): value is RequestKind {
  return typeof value === 'string' && (REQUEST_KINDS as readonly string[]).includes(value);
}

function isWindowIntent(value: unknown): value is WindowIntent {
  return typeof value === 'string' && (WINDOW_INTENTS as readonly string[]).includes(value);
}

const OPEN_KEYS: ReadonlySet<string> = new Set(['kind,port,v', 'boardId,kind,port,v', 'kind,port,previousSessionEnded,v', 'boardId,kind,port,previousSessionEnded,v']);
const OPEN_EXTRAS: ReadonlySet<string> = new Set(['preparation', 'trusted', 'previousBoards']);
/** More unfinished sessions than this are treated as unknown boards. */
export const MAX_PREVIOUS_BOARDS = 256;

function parseTrusted(value: unknown): readonly TrustedBuild[] | null {
  if (value === undefined) return Object.freeze([]);
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > MAX_TRUSTED_BUILDS) return null;
  const out: TrustedBuild[] = [];
  for (const v of value as unknown[]) {
    const t = parseTrustedBuild(v);
    if (t === null) return null;
    out.push(t);
  }
  return Object.freeze(out);
}

/** The request in `data`, or null when it is not exactly a valid request. */
export function parseBaseRequest(data: unknown): MachineRequest | null {
  const keys = plainKeys(data);
  if (keys === null) return null;
  const { v, kind, tokens, epoch, command, key, value } = data as Record<string, unknown>;
  if (v !== RPC_VERSION || !isRequestKind(kind) || kind === 'motion' || kind === 'job') return null;
  switch (kind) {
    case 'prepare':
      return preparePort(keys, (data as Fields)['port']);
    case 'open': return parseOpen(data as Fields);
    case 'intent':
      return parseIntent(keys, data as Fields);
    case 'read': return parseRead(keys, tokens);
    case 'settingWrite': return parseSettingWrite(keys, key, value, (data as Fields)['guard']);
    case 'flash': return parseFlash(keys, command);
    case 'drift': return parseDrift(data as Fields, keys, epoch);
    default:
      if (keys !== 'kind,v') return null;
      return Object.freeze({ v: RPC_VERSION, kind });
  }
}

type Fields = Record<string, unknown>;

function validPreparation(ticket: unknown): ticket is number {
  return typeof ticket === 'number' && Number.isSafeInteger(ticket) && ticket >= 1;
}

function validPrevious(ids: unknown): ids is string[] {
  return Array.isArray(ids) && Object.getPrototypeOf(ids) === Array.prototype && ids.length > 0 &&
    ids.length <= MAX_PREVIOUS_BOARDS && Array.from(ids).every(id => typeof id === 'string' && !!id.trim() && id.length <= MAX_BOARD_ID_LENGTH);
}

/** The boards of unfinished sessions come only with a session that did not end. */
function validSessions({ previousSessionEnded: ended, previousBoards: boards }: Fields): boolean {
  if (ended !== undefined && typeof ended !== 'boolean') return false;
  return boards === undefined || (ended === true && validPrevious(boards));
}

function parseOpen(data: Fields): MachineRequest | null {
  const kind = 'open';
  const { port, trusted, boardId, previousSessionEnded, preparation, previousBoards } = data;
  if (!OPEN_KEYS.has(Object.keys(data).filter((key) => !OPEN_EXTRAS.has(key)).sort().join(',')) || !isPortSelector(port)) return null;
  const trustedBuilds = parseTrusted(trusted);
  if (trustedBuilds === null || !validSessions(data)) return null;
  const id = boardId ?? null;
  if (id !== null && (typeof id !== 'string' || id.length === 0 || id.length > MAX_BOARD_ID_LENGTH)) return null;
  if ('preparation' in data && !validPreparation(preparation)) return null;
  const selector = copySelector(port);
  return Object.freeze({
    v: RPC_VERSION,
    kind,
    port: selector,
    ...(preparation === undefined ? {} : { preparation: preparation as number }),
    boardId: id,
    previousSessionEnded: previousSessionEnded === true,
    ...(previousBoards === undefined ? {} : { previousBoards: Object.freeze([...previousBoards as string[]]) }),
    ...(trustedBuilds.length === 0 ? {} : { trusted: trustedBuilds }),
  });
}

function parseRead(keys: string, tokens: unknown): MachineRequest | null {
  const kind = 'read';
  if (keys !== 'kind,tokens,v' || !Array.isArray(tokens) || Object.getPrototypeOf(tokens) !== Array.prototype) return null;
  const list: unknown[] = tokens;
  if (list.length === 0 || list.length > MAX_READ_TOKENS) return null;
  if (!list.every((t) => typeof t === 'string' && t.length > 0 && t.length <= MAX_TOKEN_LENGTH)) return null;
  return Object.freeze({ v: RPC_VERSION, kind, tokens: Object.freeze([...(list as string[])]) });
}

function parseSettingWrite(keys: string, key: unknown, value: unknown, raw: unknown): MachineRequest | null {
  const kind = 'settingWrite';
  if (typeof key !== 'string' || key.length === 0 || key.length > MAX_TOKEN_LENGTH) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const guard = keys === 'guard,key,kind,v,value' ? parseSettingGuard(raw, key) : null;
  return guard && Object.freeze({ v: RPC_VERSION, kind, key, value, guard });
}

function parseFlash(keys: string, command: unknown): MachineRequest | null {
  const kind = 'flash';
  if (keys !== 'command,kind,v') return null;
  const parsed = parseFlashCommand(command);
  return parsed === null ? null : Object.freeze({ v: RPC_VERSION, kind, command: parsed });
}

function parseDrift(data: Fields, keys: string, epoch: unknown): MachineRequest | null {
  const kind = 'drift';
  // `resolved: true` is "Keep the board's settings" (C23): the review is done for this link (OD-13 §5).
  const resolved = data['resolved'];
  if ((keys !== 'epoch,kind,v' && (keys !== 'epoch,kind,resolved,v' || resolved !== true)) || typeof epoch !== 'number' || !Number.isSafeInteger(epoch) || epoch < 0) return null;
  return Object.freeze({ v: RPC_VERSION, kind, epoch, ...(resolved === true ? { resolved: true as const } : {}) });
}

function preparePort(keys: string, port: unknown): MachineRequest | null {
  if (keys !== 'kind,port,v' || !isPortSelector(port)) return null;
  return Object.freeze({ v: RPC_VERSION, kind: 'prepare', port: copySelector(port) });
}

function parseIntent(keys: string, { intent, press }: Fields): MachineRequest | null {
  if (!isWindowIntent(intent)) return null;
  if (keys === 'intent,kind,v') return Object.freeze({ v: RPC_VERSION, kind: 'intent', intent });
  if (keys !== 'intent,kind,press,v' || intent !== 'stopJob' || !validRequestId(press)) return null;
  return Object.freeze({ v: RPC_VERSION, kind: 'intent', intent, press });
}

/** A refusal reply. */
export function refusal(kind: RequestKind | 'invalid', code: RefusalCode, message: string, decision?: Denial): MachineReply {
  return Object.freeze({ v: RPC_VERSION, ok: false, kind, code, message, ...(decision === undefined ? {} : { decision: Object.freeze({ ...decision }) }) });
}

/** Copy untrusted message arrays: callers cannot mutate a prepared selection. */
function copySelector(port: PortSelector): PortSelector {
  return Object.freeze({
    usbVendorId: port.usbVendorId,
    usbProductId: port.usbProductId,
    grantIndex: port.grantIndex,
    ...(port.grantSnapshot === undefined ? {} : { grantSnapshot: Object.freeze([...port.grantSnapshot]) }),
  });
}

/** The workspace adds control requests; the open updater imports only the base parser. */
export function parseRequest(data: unknown): MachineRequest | null {
  const basic = parseBaseRequest(data);
  if (basic !== null) return basic;
  if (typeof data !== 'object' || data === null || Object.getPrototypeOf(data) !== Object.prototype) return null;
  const { v, kind, command } = data as Record<string, unknown>;
  const keys = Object.keys(data).sort().join(',');
  if (v !== RPC_VERSION) return null;
  switch (kind) {
    case 'transcript': return parseTranscript(data, keys, v);
    case 'motion': {
      if (keys !== 'command,kind,v') return null;
      const parsed = parseMotionCommand(command);
      return parsed === null ? null : Object.freeze({ v: RPC_VERSION, kind, command: parsed });
    }
    case 'job': {
      if (keys !== 'command,kind,v') return null;
      const parsed = parseJobCommand(command);
      return parsed === null ? null : Object.freeze({ v: RPC_VERSION, kind, command: parsed });
    }
    default: return null;
  }
}
