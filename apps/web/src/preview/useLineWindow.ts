import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'preact/hooks';
import type { Finding } from '@synthetos/gcode';
import { listWindow, scrollTopFor } from '@synthetos/gcode-view';
import { worstByLine, type ListData } from './lineRows.tsx';
import {
  followReducer, followScrollTop, lineInView, loadBreakpoints, queuedBreakpoints,
  saveBreakpoints, showJumpToCurrent, toggleBreakpoint,
} from './gcodeList.ts';

export const ROW_HEIGHT = 22;
/** The viewport height assumed until the panel has been measured (and in the prerendered page). */
export const LIST_HEIGHT = 330;

export interface LineListProps {
  readonly data: ListData;
  readonly highlightLine: number;
  /** Bring this 1-based file line into view when it changes. */
  readonly revealLine: number;
  readonly finding?: Finding | undefined;
  readonly fetchFindings: (from: number, to: number) => Promise<readonly Finding[]>;
  /** The key breakpoints are stored under (gcodeList `fileKey`); null keeps them for this page only. */
  readonly fileKey?: string | null;
  /** The file line the controller reports executing (from the status report `line`), or null. */
  readonly stoppedLine?: number | null;
  readonly executingLine?: number | null;
  /** The last file line already sent to the planner (jobs, Phase 3), or null. */
  readonly sentThrough?: number | null;
  /** Each row's "Report a problem with this line" action; absent, rows have none. */
  readonly onReportLine?: (line: number) => void;
  /** Phase 3: told the breakpoints whenever they change (a running job takes them at once). */
  readonly onBreakpoints?: (lines: readonly number[]) => void;
}

function reducedMotion(): boolean {
  try {
    return globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export function useLineWindow({ data, revealLine, finding, fetchFindings, fileKey = null, executingLine = null, stoppedLine = null, sentThrough = null, onBreakpoints }: LineListProps) {
  const count = data.spans.length / 2;
  const box = useRef<HTMLDivElement>(null);
  const [explained, setExplained] = useState<number | null>(null);
  useEffect(() => setExplained(revealLine), [revealLine, finding]);
  const [scrollTop, setScrollTop] = useState(0);
  const [measured, setHeight] = useState<number | null>(null);
  const height = measured ?? LIST_HEIGHT;
  const [byLine, setWorst] = useState<ReadonlyMap<number, Finding>>(new Map());
  const worst = useMemo(() => finding?.line === revealLine ? new Map(byLine).set(revealLine, finding) : byLine, [byLine, finding, revealLine]);
  const [follow, dispatch] = useReducer(followReducer, { follow: true });
  const [breakpoints, setBreakpoints] = useState<readonly number[]>([]);
  const [jump, setJump] = useState('');
  const [jumpError, setJumpError] = useState(false);
  const win = listWindow({ count, rowHeight: ROW_HEIGHT, scrollTop, viewportHeight: height, overscan: measured === null && typeof ResizeObserver !== 'undefined' ? 0 : 20 });
  const bpSet = useMemo(() => new Set(breakpoints), [breakpoints]);

  useEffect(() => { setBreakpoints(fileKey === null ? [] : loadBreakpoints(fileKey)); }, [fileKey]);

  useLayoutEffect(() => {
    const el = box.current;
    if (el === null || typeof ResizeObserver === 'undefined') return;
    const measure = (): void => { setHeight(el.clientHeight); };
    // The initial observation follows layout. Reading clientHeight here forces the whole pane to lay out.
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => { observer.disconnect(); };
  }, []);

  const scrollTo = (top: number, smooth: boolean): void => {
    const el = box.current;
    if (el === null) return;
    if (smooth && !reducedMotion() && typeof el.scrollTo === 'function') el.scrollTo({ top, behavior: 'smooth' });
    else el.scrollTop = top;
  };

  useEffect(() => {
    if (revealLine < 1 || box.current === null || height === 0) return;
    const top = scrollTopFor(revealLine - 1, { count, rowHeight: ROW_HEIGHT, viewportHeight: height });
    if (!lineInView(revealLine, { count, rowHeight: ROW_HEIGHT, viewportHeight: height, scrollTop: box.current.scrollTop })) scrollTo(top, false);
  }, [revealLine, count, height]);

  useEffect(() => {
    if (!follow.follow || box.current === null) return;
    // At a planned stop show the preceding line and the stop itself, without
    // calling the unsent M6 or breakpoint the controller's executing line.
    if (stoppedLine !== null) {
      const context = height >= 2 * ROW_HEIGHT ? 1 : 0;
      scrollTo(Math.max(0, stoppedLine - 1 - context) * ROW_HEIGHT, false);
      return;
    }
    const top = followScrollTop(executingLine, { scrollTop: box.current.scrollTop, viewportHeight: height, rowHeight: ROW_HEIGHT, count });
    if (top !== null) scrollTo(top, false);
  }, [executingLine, stoppedLine, follow.follow, height, count]);

  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      void fetchFindings(win.first + 1, win.end).then((f) => { if (live) setWorst(worstByLine(f)); }, () => {});
    }, 60);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [win.first, win.end, fetchFindings]);

  const onToggle = (line: number): void => {
    const next = toggleBreakpoint(breakpoints, line);
    setBreakpoints(next);
    if (fileKey !== null) saveBreakpoints(fileKey, next);
    onBreakpoints?.(next);
  };
  const manual = (): void => { dispatch({ kind: 'manual-scroll' }); };
  const queued = queuedBreakpoints(breakpoints, executingLine, sentThrough);
  const jumpBack = showJumpToCurrent(follow, executingLine);

  const tools = { count, jump, setJump, jumpError, setJumpError, dispatch, height, scrollTo, follow, breakpoints, queued };
  return {
    count, box, explained, setExplained, setScrollTop, worst, dispatch, win, bpSet,
    onToggle, manual, jumpBack, executingLine, tools,
  };
}
