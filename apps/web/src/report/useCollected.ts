import { useEffect, useMemo, useState } from 'preact/hooks';
import type { WorkspaceModel } from '../workspace/model.ts';
import { background, type Spawn, type Tail } from './background.ts';
import { gcodeFacts } from './items.ts';
import type { programInput, Prepared } from './preparation.ts';

export function useProgram(spawn: Spawn, program: ReturnType<typeof programInput> | null) {
  const [attempt, setAttempt] = useState(0);
  const input = useMemo(() => program && spawn ? { ...program } : null, [program, spawn, attempt]);
  const [result, set] = useState<{ input: typeof input; data?: Prepared; error?: string } | null>(null);
  useEffect(() => {
    if (!input) return;
    const controller = new AbortController();
    void background(spawn, { job: 'file', program: input }, controller.signal).then(
      data => { if (!controller.signal.aborted) set({ input, data }); },
      (e: unknown) => { if (!controller.signal.aborted) set({ input, error: String(e) }); },
    );
    return () => controller.abort();
  }, [input, spawn]);
  const current = result?.input === input ? result : null;
  // Static rendering has no Worker and no live port.
  const facts = useMemo(() => spawn || !program ? current?.data?.facts ?? null : gcodeFacts(program, program.line, program.scope, [program.id]),
    [spawn, current, program]);
  const retryFile = current?.error === undefined ? null : () => setAttempt(n => n + 1);
  return { retryFile, facts, whole: current?.data?.whole, pending: input !== null && current === null, error: current?.error };
}

export function useWireTail(model: WorkspaceModel | null, spawn: Spawn, selected: boolean, id?: string) {
  const [capture, set] = useState<{ cursor: number; count: number } | null>();
  const [attempt, retry] = useState(0);
  const request = useMemo(() => selected && capture ? { capture, attempt, id } : null, [selected, capture, attempt, id]);
  const [result, save] = useState<{ request: typeof request; tail?: Tail; error?: string }>();
  useEffect(() => {
    let live = true;
    void Promise.resolve(model?.actions.peek()?.reportTranscript?.('count')).then(value => {
      if (live) set(value?.cursor && value.events ? { cursor: value.cursor, count: value.events } : null);
    }).catch(() => { if (live) set(null); });
    return () => { live = false; };
  }, [model]);
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const load = async () => {
      const value = await model?.actions.peek()?.reportTranscript?.(request.capture.cursor);
      if (!value) throw new Error('The transcript is no longer available.');
      if (controller.signal.aborted) return;
      const tail = await background(spawn, { job: 'tail', jsonl: value.jsonl, id: request.id }, controller.signal);
      if (!controller.signal.aborted) save({ request, tail });
    };
    void load().catch((e: unknown) => { if (!controller.signal.aborted) save({ request, error: e instanceof Error ? e.message : String(e) }); });
    return () => controller.abort();
  }, [request, model, spawn]);
  const current = result?.request === request ? result : undefined;
  const pending = selected && (capture === undefined ? !!model : !!capture && !current?.tail);
  return { count: capture?.count ?? 0, tail: current?.tail, pending, error: current?.error,
    retry: current?.error === undefined ? null : () => retry(n => n + 1) };
}
