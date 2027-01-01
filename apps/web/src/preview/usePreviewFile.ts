/** Preview file state, the worker lifecycle and file-dependent queries. */
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { Estimate, PlannerProfile } from '@synthetos/advisor';
import type { Finding } from '@synthetos/gcode';
import type { ViewPreset } from '@synthetos/gcode-view';
import { createGcodePreviewClient, type GcodePreviewClient, type WorkerLike } from '../gcode-worker/client.ts';
import type { PreviewMode, PreviewResult } from '../gcode-worker/pipeline.ts';
import { IDLE_STATE, type PreviewViewState } from './PreviewView.tsx';

export interface PreviewFileOptions {
  /** Run chooses from the connected board; absent preserves the standalone sheet selector. */
  readonly analysisDialect?: PreviewViewState['dialect'];
  readonly analysisLocked?: boolean;
  readonly firmwareBuild?: number;
  readonly optionalStop?: boolean;
  /** Starts `gcode.worker`; null without Trusted Types (the panel stays disabled). */
  readonly spawn: (() => WorkerLike) | null;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function usePreviewFile({ spawn, analysisDialect, firmwareBuild, optionalStop = false, analysisLocked = false }: PreviewFileOptions) {
  const [state, setState] = useState<PreviewViewState>(IDLE_STATE);
  const [fitRequest, setFitRequest] = useState(0);
  const [view, setView] = useState<{ readonly preset: ViewPreset; readonly seq: number }>({ preset: 'iso', seq: 0 });
  const client = useRef<GcodePreviewClient | null>(null);
  const used = useRef({ firmwareBuild, optionalStop });
  const lastFile = useRef<File | null>(null);

  useEffect(() => {
    if (spawn === null) return;
    client.current = createGcodePreviewClient(spawn);
    setState((s) => ({ ...s, ready: true }));
    return () => {
      client.current?.dispose();
      client.current = null;
    };
  }, [spawn]);

  const load = useCallback((file: File, dialect: PreviewViewState['dialect'], mode: PreviewMode) => {
    const c = client.current;
    if (c === null) return;
    lastFile.current = file;
    used.current = { firmwareBuild, optionalStop };
    setState((s) => ({ ...s, status: 'loading', progress: null, fileName: file.name, error: null, result: null, scrub: 0, sourceLine: undefined, dialect, mode }));
    c.load(file, { dialect, mode, optionalStop, ...(firmwareBuild === undefined ? {} : { firmwareBuild }) }, (progress) => { setState((s) => (s.status === 'loading' ? { ...s, progress } : s)); }).then(
      (result: PreviewResult) => { setState((s) => ({ ...s, status: 'ready', result, progress: null })); },
      (e: unknown) => {
        if (e instanceof DOMException && e.name === 'AbortError') return;
        setState((s) => ({ ...s, status: 'error', error: message(e), progress: null }));
      },
    );
  }, [firmwareBuild, optionalStop]);

  useEffect(() => {
    const same = used.current.firmwareBuild === firmwareBuild && used.current.optionalStop === optionalStop;
    if (analysisDialect === undefined || analysisLocked || !state.ready || (state.dialect === analysisDialect && same)) return;
    if (lastFile.current !== null) load(lastFile.current, analysisDialect, state.mode);
    else setState((s) => ({ ...s, dialect: analysisDialect }));
  }, [analysisDialect, firmwareBuild, optionalStop, analysisLocked, state.ready, state.dialect, state.mode, load]);

  const estimate = useCallback((profile: PlannerProfile): Promise<Estimate> => client.current?.estimate(profile) ?? Promise.resolve({ ok: false, reason: 'No file is loaded.' }), []);
  const fetchFindings = useCallback((from: number, to: number): Promise<readonly Finding[]> => client.current?.findings(from, to) ?? Promise.resolve([]), []);

  const result = state.status === 'ready' ? state.result : null;
  const segments = result?.segments ?? null;
  return { state, setState, fitRequest, setFitRequest, view, setView, client, lastFile, load, estimate, fetchFindings, result, segments };
}

export type PreviewFile = ReturnType<typeof usePreviewFile>;
