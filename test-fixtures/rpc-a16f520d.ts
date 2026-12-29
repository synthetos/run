/** Runtime parser from apps/web/src/machine-worker/rpc.ts at a16f520d.
 * Original functions and limits, with imports relocated and type declarations shared.
 * Used only by the differential test. */
import { isPortSelector, type PortSelector } from '../packages/machine/src/index.ts';
import { plainKeys } from '../apps/web/src/machine-worker/plainKeys.ts';
import { parseJobCommand } from '../apps/web/src/machine-worker/jobRpc.ts';
import { MAX_TRUSTED_BUILDS, parseTrustedBuild, type TrustedBuild } from '../apps/web/src/machine-worker/approval.ts';
import type { FlashSourceRequest } from '../apps/web/src/machine-worker/flashService.ts';
import type { RequestKind, WindowIntent, MachineRequest as CurrentRequest, MotionAxis, MotionCommand as CurrentMotion, FlashCommand, Denial, RefusalCode, MachineReply } from '../apps/web/src/machine-worker/rpc.ts';

// Preserve the pre-hold-id request types without changing the reference parser.
type MotionCommand = Exclude<CurrentMotion, { op: 'jogRenew' }> | { readonly op: 'jogRenew' };
type MachineRequest = Exclude<CurrentRequest, { kind: "settingWrite" | "motion" }>
  | (Omit<Extract<CurrentRequest, { kind: "motion" }>, 'command'> & { command: MotionCommand })
  | Omit<Extract<CurrentRequest, { kind: "settingWrite" }>, "guard">;

const RPC_VERSION = 3;
const REQUEST_KINDS = ['prepare', 'open', 'close', 'status', 'intent', 'read', 'subscribe', 'transcript', 'drift', 'motion', 'settingWrite', 'job', 'flash'] as const;
const WINDOW_INTENTS = ['feedhold', 'stopJob', 'spindleOffNow', 'ackFault', 'acknowledgeLost'] as const;
const MOTION_AXES = ['x', 'y', 'z', 'a'] as const;
const MAX_HEX_TEXT = 2 * 1024 * 1024;
const MAX_BASELINE_TOKENS = 1000;
const MAX_READ_TOKENS = 32;
const MAX_TOKEN_LENGTH = 16;
const MAX_BOARD_ID_LENGTH = 64;

function isRequestKind(value: unknown): value is RequestKind {
  return typeof value === 'string' && (REQUEST_KINDS as readonly string[]).includes(value);
}

function isWindowIntent(value: unknown): value is WindowIntent {
  return typeof value === 'string' && (WINDOW_INTENTS as readonly string[]).includes(value);
}

const OPEN_KEYS: ReadonlySet<string> = new Set(['kind,port,v', 'boardId,kind,port,v', 'kind,port,previousSessionEnded,v', 'boardId,kind,port,previousSessionEnded,v']);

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
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
  if (Object.getPrototypeOf(data) !== Object.prototype) return null;
  const keys = Object.keys(data).sort().join(',');
  const { v, kind, port, boardId, previousSessionEnded, intent, tokens, epoch, preparation, command, key, value, trusted } = data as Record<string, unknown>;
  if (v !== RPC_VERSION || !isRequestKind(kind) || kind === 'motion' || kind === 'job') return null;
  switch (kind) {
    case 'prepare':
      if (keys !== 'kind,port,v' || !isPortSelector(port)) return null;
      return Object.freeze({ v: RPC_VERSION, kind, port: copySelector(port) });
    case 'open': {
      if (!OPEN_KEYS.has(Object.keys(data).filter((key) => key !== 'preparation' && key !== 'trusted').sort().join(',')) || !isPortSelector(port)) return null;
      const trustedBuilds = parseTrusted(trusted);
      if (trustedBuilds === null) return null;
      const id = boardId ?? null;
      if (id !== null && (typeof id !== 'string' || id.length === 0 || id.length > MAX_BOARD_ID_LENGTH)) return null;
      if (previousSessionEnded !== undefined && typeof previousSessionEnded !== 'boolean') return null;
      if ('preparation' in data && (typeof preparation !== 'number' || !Number.isSafeInteger(preparation) || preparation < 1)) return null;
      const selector = copySelector(port);
      return Object.freeze({
        v: RPC_VERSION,
        kind,
        port: selector,
        ...(preparation === undefined ? {} : { preparation: preparation as number }),
        boardId: id,
        previousSessionEnded: previousSessionEnded === true,
        ...(trustedBuilds.length === 0 ? {} : { trusted: trustedBuilds }),
      });
    }
    case 'intent':
      if (keys !== 'intent,kind,v' || !isWindowIntent(intent)) return null;
      return Object.freeze({ v: RPC_VERSION, kind, intent });
    case 'read': {
      if (keys !== 'kind,tokens,v' || !Array.isArray(tokens) || Object.getPrototypeOf(tokens) !== Array.prototype) return null;
      const list: unknown[] = tokens;
      if (list.length === 0 || list.length > MAX_READ_TOKENS) return null;
      if (!list.every((t) => typeof t === 'string' && t.length > 0 && t.length <= MAX_TOKEN_LENGTH)) return null;
      return Object.freeze({ v: RPC_VERSION, kind, tokens: Object.freeze([...(list as string[])]) });
    }
    case 'settingWrite':
      if (keys !== 'key,kind,v,value' || typeof key !== 'string' || key.length === 0 || key.length > MAX_TOKEN_LENGTH) return null;
      if (typeof value !== 'number' || !Number.isFinite(value)) return null;
      return Object.freeze({ v: RPC_VERSION, kind, key, value });
    case 'flash': {
      if (keys !== 'command,kind,v') return null;
      const parsed = parseFlashCommand(command);
      return parsed === null ? null : Object.freeze({ v: RPC_VERSION, kind, command: parsed });
    }
    case 'drift': {
      // `resolved: true` is "Keep the board's settings" (C23): the review is done for this link (OD-13 §5).
      const resolved = (data as Record<string, unknown>)['resolved'];
      if ((keys !== 'epoch,kind,v' && (keys !== 'epoch,kind,resolved,v' || resolved !== true)) || typeof epoch !== 'number' || !Number.isSafeInteger(epoch) || epoch < 0) return null;
      return Object.freeze({ v: RPC_VERSION, kind, epoch, ...(resolved === true ? { resolved: true as const } : {}) });
    }
    default:
      if (keys !== 'kind,v') return null;
      return Object.freeze({ v: RPC_VERSION, kind });
  }
}

/** A refusal reply. */
function _refusal(kind: RequestKind | 'invalid', code: RefusalCode, message: string, decision?: Denial): MachineReply {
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



function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function axisList(value: unknown): readonly MotionAxis[] | null {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length === 0 || value.length > MOTION_AXES.length) return null;
  const list: unknown[] = value;
  if (!list.every((a) => typeof a === 'string' && (MOTION_AXES as readonly string[]).includes(a)) || new Set(list).size !== list.length) return null;
  return Object.freeze([...(list as MotionAxis[])]);
}

/** A motion command, strictly: exactly its keys, known values, finite numbers. Ranges are the session's. */
export function parseMotionCommand(value: unknown): MotionCommand | null {
  const keys = plainKeys(value);
  if (keys === null) return null;
  const c = value as Record<string, unknown>;
  switch (c['op']) {
    case 'jog': {
      if (keys !== 'axes,distanceMm,feed,op' || !finite(c['feed']) || (c['distanceMm'] !== null && !finite(c['distanceMm']))) return null;
      const axesKeys = plainKeys(c['axes']);
      if (axesKeys === null || axesKeys === '') return null;
      const axes = c['axes'] as Record<string, unknown>;
      const out: Partial<Record<MotionAxis, 1 | -1>> = {};
      for (const [k, d] of Object.entries(axes)) {
        if (!(MOTION_AXES as readonly string[]).includes(k) || (d !== 1 && d !== -1)) return null;
        out[k as MotionAxis] = d;
      }
      return Object.freeze({ op: 'jog', axes: Object.freeze(out), distanceMm: c['distanceMm'] as number | null, feed: c['feed'] });
    }
    case 'jogRenew':
    case 'jogRelease':
    case 'spindleOff':
    case 'coolantOff':
    case 'resume':
    case 'clearAlarm':
    case 'positionVerify':
    case 'clearTempOffset':
      return keys === 'op' ? Object.freeze({ op: c['op'] }) : null;
    case 'home':
    case 'setPosition':
    case 'tempOffset': {
      const axes = axisList(c['axes']);
      return keys === 'axes,op' && axes !== null ? Object.freeze({ op: c['op'], axes }) : null;
    }
    case 'selectCoord':
      if (keys !== 'op,system' || typeof c['system'] !== 'number' || !Number.isInteger(c['system']) || c['system'] < 1 || c['system'] > 6) return null;
      return Object.freeze({ op: 'selectCoord', system: c['system'] });
    case 'goToZero': {
      const axes = axisList(c['axes']);
      if (keys !== 'axes,op,safeZ' || axes === null || !finite(c['safeZ'])) return null;
      return Object.freeze({ op: 'goToZero', axes, safeZ: c['safeZ'] });
    }
    case 'setZero': {
      const axes = axisList(c['axes']);
      return keys === 'axes,op' && axes !== null ? Object.freeze({ op: 'setZero', axes }) : null;
    }
    case 'spindleOn':
      if (keys !== 'direction,op,rpm' || (c['direction'] !== 'cw' && c['direction'] !== 'ccw') || !finite(c['rpm'])) return null;
      return Object.freeze({ op: 'spindleOn', direction: c['direction'], rpm: c['rpm'] });
    case 'coolantOn':
      if (keys !== 'op,which' || (c['which'] !== 'mist' && c['which'] !== 'flood')) return null;
      return Object.freeze({ op: 'coolantOn', which: c['which'] });
    // H91: the line and the finding are bounded strings; the session's grammar decides the rest.
    case 'typedMove': {
      const line = c['line'];
      const travel = c['travel'];
      const lowZ = c['lowZ'];
      if (keys !== 'line,lowZ,op,travel' || typeof line !== 'string' || line.length > 254) return null;
      if (travel !== null && (typeof travel !== 'string' || travel.length > 1000)) return null;
      if (lowZ !== null && lowZ !== 'raise' && lowZ !== 'asTyped') return null;
      return Object.freeze({ op: 'typedMove', line, travel, lowZ });
    }
    // Probe Z (SAFETY §4.5c): the plan is mm and mm/min; the session checks every limit.
    case 'probeTouch':
      if (keys !== 'depthMm,feed,op,thicknessMm' || !finite(c['thicknessMm']) || !finite(c['depthMm']) || !finite(c['feed'])) return null;
      return Object.freeze({ op: 'probeTouch', thicknessMm: c['thicknessMm'], depthMm: c['depthMm'], feed: c['feed'] });
    case 'probeStart':
      return keys === 'confirm,op' && c['confirm'] === true ? Object.freeze({ op: 'probeStart', confirm: true }) : null;
    case 'probeRetest':
    case 'probeCancel':
    case 'probePlateOff':
      return keys === 'op' ? Object.freeze({ op: c['op'] }) : null;
    default:
      return null;
  }
}


function parseBaseline(value: unknown): Readonly<Record<string, number | string>> | null {
  if (plainKeys(value) === null) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > MAX_BASELINE_TOKENS) return null;
  const out: Record<string, number | string> = {};
  for (const [k, v] of entries) {
    if (!/^[a-z0-9_]{1,8}$/.test(k)) return null;
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) return null;
      out[k] = v;
    } else if (typeof v === 'string' && v.length <= 64) out[k] = v;
    else return null;
  }
  return Object.freeze(out);
}

function parseFlashSource(value: unknown): FlashSourceRequest | null {
  const keys = plainKeys(value);
  if (keys === null) return null;
  const c = value as Record<string, unknown>;
  switch (c['kind']) {
    case 'release':
      if (keys !== 'fb,file,hv,kind' || !finite(c['hv']) || !finite(c['fb']) || typeof c['file'] !== 'string' || c['file'].length === 0 || c['file'].length > 100) return null;
      return Object.freeze({ kind: 'release', hv: c['hv'], fb: c['fb'], file: c['file'] });
    case 'backup':
      if (keys !== 'boardId,fb,kind' || typeof c['boardId'] !== 'string' || c['boardId'].length === 0 || c['boardId'].length > MAX_BOARD_ID_LENGTH || (c['fb'] !== null && !finite(c['fb']))) return null;
      return Object.freeze({ kind: 'backup', boardId: c['boardId'], fb: c['fb'] as number | null });
    case 'custom':
      if (keys !== 'confirmed,kind,name' || typeof c['name'] !== 'string' || c['name'].length === 0 || c['name'].length > 200 || typeof c['confirmed'] !== 'boolean') return null;
      return Object.freeze({ kind: 'custom', name: c['name'], confirmed: c['confirmed'] });
    default:
      return null;
  }
}

/** A flash command, strictly. The flash service and the flasher decide the rest. */
export function parseFlashCommand(value: unknown): FlashCommand | null {
  const keys = plainKeys(value);
  if (keys === null) return null;
  const c = value as Record<string, unknown>;
  switch (c['op']) {
    case 'begin': {
      if (keys !== 'baseline,hex,op,recovery,settingsBackup,sha256,source') return null;
      const source = parseFlashSource(c['source']);
      const baseline = c['baseline'] === null ? null : parseBaseline(c['baseline']);
      if (source === null || (c['baseline'] !== null && baseline === null)) return null;
      if (typeof c['hex'] !== 'string' || c['hex'].length === 0 || c['hex'].length > MAX_HEX_TEXT) return null;
      if (typeof c['sha256'] !== 'string' || !/^[0-9a-f]{64}$/.test(c['sha256'])) return null;
      if (c['settingsBackup'] !== 'saved' && c['settingsBackup'] !== 'unreadable') return null;
      if (typeof c['recovery'] !== 'boolean') return null;
      return Object.freeze({ op: 'begin', source, hex: c['hex'], sha256: c['sha256'], settingsBackup: c['settingsBackup'], baseline, recovery: c['recovery'] });
    }
    case 'bootloaderHardware':
      return keys === 'hv,op' && typeof c['hv'] === 'number' && Number.isInteger(c['hv']) && c['hv'] > 0 ? Object.freeze({ op: c['op'], hv: c['hv'] }) : null;
    case 'backupsSaved':
      if (keys !== 'op,sha256' || typeof c['sha256'] !== 'string' || !/^[0-9a-f]{64}$/.test(c['sha256'])) return null;
      return Object.freeze({ op: 'backupsSaved', sha256: c['sha256'] });
    case 'cancel':
    case 'recover':
    case 'reconnect':
    case 'startFirmware':
    case 'compare':
    case 'restorePositionVerify':
    case 'switchCheckDone':
    case 'dismiss':
      return keys === 'op' ? Object.freeze({ op: c['op'] }) : null;
    case 'lock': {
      const baseline = parseBaseline(c['baseline']);
      if (keys !== 'baseline,boardId,op' || typeof c['boardId'] !== 'string' || c['boardId'].length === 0 || c['boardId'].length > MAX_BOARD_ID_LENGTH || baseline === null) return null;
      return Object.freeze({ op: 'lock', boardId: c['boardId'], baseline });
    }
    default:
      return null;
  }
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
