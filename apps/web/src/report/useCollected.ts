import { useEffect, useMemo, useState } from 'preact/hooks';
import type { OpenFile } from '../workspace/fileBridge.ts';
import type { WorkspaceModel } from '../workspace/model.ts';
import { background, type Spawn, type Tail } from './background.ts';
import { gcodeFacts, type GcodeScope } from './items.ts';
import { programInput, type Prepared } from './preparation.ts';

interface Source {
  file: OpenFile | null;
  line: number | null;
  scope: GcodeScope;
  id: string | undefined;
}

export function useProgram(spawn: Spawn, { file, line, scope, id }: Source) {
  const [attempt, setAttempt] = useState(0);
  const input = useMemo(() => file && spawn ? programInput(file, line, scope, id) : null, [file, line, scope, id, spawn, attempt]);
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
  const facts = useMemo(() => spawn ? current?.data?.facts ?? null : gcodeFacts(file, line, scope, [id]),
    [spawn, current, file, line, scope, id]);
  const retryFile = current?.error === undefined ? null : () => setAttempt(n => n + 1);
  return { retryFile, facts, whole: current?.data?.whole, pending: input !== null && current === null, error: current?.error };
}

export function useWireTail(model: WorkspaceModel | null, spawn: Spawn, selected: boolean, id?: string) {
  const [capture, set] = useState<{ cursor: number; count: number } | null>(null);
  const [tail, setTail] = useState<Tail>();
  const [error, fail] = useState<string>();
  useEffect(() => {
    let live = true;
    void model?.actions.peek()?.reportTranscript?.('count').then(value => {
      if (live && value?.cursor) set({ cursor: value.cursor, count: value.events });
    }).catch(() => undefined);
    return () => { live = false; };
  }, [model]);
  useEffect(() => {
    setTail(undefined);
    fail(undefined);
    if (!capture || !selected) return;
    const controller = new AbortController();
    const load = async () => {
      const value = await model?.actions.peek()?.reportTranscript?.(capture.cursor);
      if (!value) throw new Error('Transcript export interrupted.');
      const result = await background(spawn, { job: 'tail', jsonl: value.jsonl, id }, controller.signal);
      if (!controller.signal.aborted) setTail(result);
    };
    void load().catch((e: unknown) => { if (!controller.signal.aborted) fail(String(e)); });
    return () => controller.abort();
  }, [selected, capture, model, spawn, id]);
  return { count: capture?.count ?? 0, tail: selected ? tail : undefined, pending: selected && !tail, error };
}
