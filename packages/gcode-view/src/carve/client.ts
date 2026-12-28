/**
 * The page side of the carve worker (docs/design/tool-sim.md, slice 2). It
 * keeps a copy of the heightmap (the surface the renderer uploads from),
 * pastes each patch the worker sends into it, and tells its listeners: a new
 * surface (a new session), a changed rectangle, progress.
 *
 * Targets are coalesced: at most one seek goes to the worker every
 * `seekIntervalMs` (the latest wins), so a fast job's line updates, a tip
 * following the tool every frame, or a dragged scrubber never queue up
 * behind the carve. The interval is short (25 ms) so the carve keeps up
 * with the tool marker.
 *
 * It does not decide what to carve (the page gives the segments, grid,
 * tools and target) and it does not draw.
 */
import type { SegmentList } from '../segments.ts';
import { createHeightmap, pasteRect, type CellRect, type GridSpec } from './heightmap.ts';
import type { CarveToolTable, FromCarveWorker, ToCarveWorker } from './protocol.ts';
import type { BelowStock } from './belowStock.ts';
import { sameTip, type CarveTip } from './tip.ts';

/** The subset of `Worker` the client uses. */
export interface CarveWorkerLike {
  postMessage(message: ToCarveWorker, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<FromCarveWorker>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

/** The heightmap as the page holds it: the renderer reads `z`, which patches change in place. */
export interface CarveSurface {
  readonly session: number;
  readonly spec: GridSpec;
  readonly z: Float32Array;
}

export interface CarveProgress {
  readonly session: number;
  /** List lines 0..through-1 are carved. */
  readonly through: number;
  readonly target: number;
  readonly done: boolean;
  /** The lowest top Z carved so far (path frame), or the stock top when nothing is cut. */
  readonly lowest: number;
  /** Where the lines carved so far go below the stock (list lines), or null. */
  readonly below: BelowStock | null;
  /** Set when the worker failed; the carve stops. */
  readonly error?: string;
}

export interface CarveListener {
  readonly surface?: (surface: CarveSurface | null) => void;
  readonly patch?: (rect: CellRect) => void;
  readonly progress?: (progress: CarveProgress) => void;
}

/** What a drawing needs: the surface and its changes. */
export interface CarveFeed {
  /** Adds a listener; it hears the current surface at once. Returns its removal. */
  subscribe(listener: CarveListener): () => void;
}

export interface CarveClient extends CarveFeed {
  setFile(list: SegmentList | null): void;
  /** Starts a session: a new grid or new tools. A null grid stops carving. */
  setup(spec: GridSpec | null, tools: CarveToolTable): void;
  /** Carve lines 0..target-1, and line `target` up to `tip` when given (tip.ts). */
  seek(target: number, tip?: CarveTip | null): void;
  readonly surface: CarveSurface | null;
  readonly progress: CarveProgress | null;
  dispose(): void;
}

export interface CarveClientOptions {
  /** Least time between two seeks sent to the worker, ms (default 25). */
  readonly seekIntervalMs?: number;
  /** The clock and timer (default performance.now and setTimeout). */
  readonly now?: () => number;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

function seekQueue(options: CarveClientOptions, active: () => boolean, send: (target: number, tip: CarveTip | null) => void) {
  const interval = options.seekIntervalMs ?? 25;
  const now = options.now ?? (() => performance.now());
  const setTimer = options.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((h: unknown) => { clearTimeout(h as ReturnType<typeof setTimeout>); });
  let lastTarget = -1;
  let lastTip: CarveTip | null = null;
  /** The target waiting for the next send, and when the last one went. */
  let queued: { readonly target: number; readonly tip: CarveTip | null } | null = null;
  let sentAt = -Infinity;
  let timer: unknown = null;

  function flush(): void {
    timer = null;
    if (queued === null || !active()) return;
    const { target, tip } = queued;
    queued = null;
    sentAt = now();
    send(target, tip);
  }

  function cancelQueued(): void {
    if (timer !== null) clearTimer(timer);
    timer = null;
    queued = null;
  }

  return {
    cancelQueued,
    reset() {
      lastTarget = -1;
      lastTip = null;
      cancelQueued();
      sentAt = -Infinity;
    },
    seek(target: number, tip: CarveTip | null = null) {
      if (!active() || (target === lastTarget && sameTip(tip, lastTip))) return;
      lastTarget = target;
      lastTip = tip;
      queued = { target, tip };
      const wait = sentAt + interval - now();
      if (wait <= 0) {
        if (timer !== null) clearTimer(timer);
        flush();
      } else if (timer === null) timer = setTimer(flush, wait);
    },
  };
}

export function createCarveClient(spawn: () => CarveWorkerLike, options: CarveClientOptions = {}): CarveClient {
  let worker: CarveWorkerLike | null = null;
  let session = 0;
  let surface: CarveSurface | null = null;
  let progress: CarveProgress | null = null;
  const queue = seekQueue(options, () => surface !== null, (target, tip) => {
    ensure().postMessage(tip === null ? { type: 'seek', session, target } : { type: 'seek', session, target, tip });
  });
  const listeners = new Set<CarveListener>();

  const tell = (f: (l: CarveListener) => void): void => {
    for (const l of [...listeners]) f(l);
  };

  function onMessage(m: FromCarveWorker): void {
    if (m.session !== session || surface === null) return;
    if (m.type === 'error') {
      progress = { session, through: progress?.through ?? 0, target: progress?.target ?? 0, done: true, lowest: progress?.lowest ?? surface.spec.top, below: progress?.below ?? null, error: m.message };
      tell((l) => l.progress?.(progress as CarveProgress));
      return;
    }
    if (m.rect !== null && m.data !== null) {
      pasteRect(surface.z, surface.spec.nx, m.rect, m.data);
      const rect = m.rect;
      tell((l) => l.patch?.(rect));
    }
    progress = { session, through: m.through, target: m.target, done: m.done, lowest: m.lowest, below: m.below };
    tell((l) => l.progress?.(progress as CarveProgress));
  }

  function ensure(): CarveWorkerLike {
    if (worker !== null) return worker;
    const w = spawn();
    w.onmessage = (event) => { onMessage(event.data); };
    w.onerror = (event) => {
      event.preventDefault();
      onMessage({ type: 'error', session, message: `the carve worker failed: ${event.message}` });
      w.terminate();
      if (worker === w) worker = null;
    };
    worker = w;
    return w;
  }

  return {
    setFile(list) {
      const segments = list === null ? null : { vertices: list.vertices, kinds: list.kinds, lineToVertex: list.lineToVertex };
      // Copied, not transferred: the page keeps drawing from its own arrays. No worker is started for nothing.
      if (segments === null && worker === null) return;
      ensure().postMessage({ type: 'file', segments });
    },
    setup(spec, tools) {
      session++;
      queue.reset();
      surface = spec === null ? null : { session, spec, z: createHeightmap(spec).z };
      progress = null;
      const s = surface;
      tell((l) => l.surface?.(s));
      if (spec === null && worker === null) return;
      ensure().postMessage({ type: 'setup', session, spec, tools });
    },
    seek: queue.seek,
    get surface() {
      return surface;
    },
    get progress() {
      return progress;
    },
    subscribe(listener) {
      listeners.add(listener);
      listener.surface?.(surface);
      return () => { listeners.delete(listener); };
    },
    dispose() {
      queue.cancelQueued();
      worker?.terminate();
      worker = null;
      listeners.clear();
      surface = null;
    },
  };
}
