import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { connected, type WorkspaceModel } from '../workspace/model.ts';
import type { Completion } from './complete.ts';
import { SYMBOL, typedResult, type TypedMoveNotice } from './format.ts';
import { History } from './history.ts';
import { storageReady } from '../memberScope.ts';
import type { Ask } from './TerminalAsk.ts';
import { machineKey, terminalContext, typedOutcome } from './terminalSession.ts';
import { DEFAULT_FILTER, EMPTY_TRANSCRIPT, append, type Entry, type TranscriptFilter } from './transcript.ts';

interface Waiting {
  readonly line: string;
  readonly before: TypedMoveNotice | null;
  readonly travel: string | null;
  readonly lowZ: 'raise' | 'asTyped' | null;
}

export function useTerminalState(model: WorkspaceModel | null) {
  const view = model?.live.value ?? null;
  const snapshot = view?.message?.snapshot ?? null;
  const isConnected = view !== null && connected(view);
  const ctx = terminalContext(isConnected ? snapshot : null);
  const key = machineKey(snapshot);
  const loaded = storageReady.value;
  const history = useMemo(() => new History(key, loaded ? {} : { storage: null }), [key, loaded]);
  const [transcript, setTranscript] = useState(EMPTY_TRANSCRIPT);
  const [filter, setFilter] = useState<TranscriptFilter>(DEFAULT_FILTER);
  const [text, setText] = useState('');
  const [choices, setChoices] = useState<readonly Completion[]>([]);
  const [pick, setPick] = useState(0);
  const [search, setSearch] = useState<{ readonly query: string; readonly index: number | null } | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [paste, setPaste] = useState<readonly string[] | null>(null);
  const log = useRef<HTMLOListElement>(null);
  const lastMotionNotice = useRef<number | null>(null);

  const add = (entry: Omit<Entry, 'id'>): void => {
    setTranscript((t) => append(t, entry));
    requestAnimationFrame(() => {
      const el = log.current;
      if (el !== null) el.scrollTop = el.scrollHeight;
    });
  };
  const note = (kind: Entry['kind'], text: string): void => add({ at: Date.now(), kind, text });

  // The session's word on a typed move: done, refused, stopped, or a question to ask.
  useEffect(() => {
    if (waiting === null) return;
    const outcome = typedOutcome(snapshot, waiting.line, waiting.before);
    if (outcome === null) return;
    setWaiting(null);
    const shown = typedResult(outcome);
    note(outcome.kind === 'done' ? 'note' : outcome.kind === 'confirm' || outcome.kind === 'lowZ' ? 'note' : 'error', `${shown.symbol} ${shown.text}`);
    if (outcome.kind === 'confirm' && outcome.travel !== undefined) setAsk({ kind: 'travel', line: waiting.line, finding: outcome.travel, lowZ: waiting.lowZ });
    if (outcome.kind === 'lowZ') setAsk({ kind: 'lowZ', line: waiting.line, notice: outcome, travel: waiting.travel });
  }, [snapshot, waiting]);

  // Pause, Resume and Stop results, as status lines (hidden by the status filter).
  const motionNotice = snapshot?.notices.motion;
  useEffect(() => {
    if (motionNotice === undefined || motionNotice.at === lastMotionNotice.current) return;
    const first = lastMotionNotice.current === null;
    lastMotionNotice.current = motionNotice.at;
    if (!first) note('status', `${motionNotice.kind === 'paused' ? `${SYMBOL.paused} ` : ''}${motionNotice.text}`);
  }, [motionNotice?.at]);

  return {
    model,
    snapshot,
    isConnected,
    ctx,
    history,
    transcript,
    filter,
    setFilter,
    text,
    setText,
    choices,
    setChoices,
    pick,
    setPick,
    search,
    setSearch,
    ask,
    setAsk,
    waiting,
    setWaiting,
    paste,
    setPaste,
    log,
    add,
    note,
  };
}

export type TerminalState = ReturnType<typeof useTerminalState>;
