import { parseTypedLine } from '@synthetos/safety';
import { applyCompletion, commonPrefix, completions, type Completion } from './complete.ts';
import { movePreview } from './preview.ts';
import { boardModes } from './terminalSession.ts';
import { classify, type TerminalCommand } from './translate.ts';
import type { TerminalState } from './useTerminalState.ts';

function complete(e: KeyboardEvent, { choices, text, ctx, pick, setText, setChoices, setPick }: TerminalState): void {
  const list = choices.length > 0 ? choices : completions(text, ctx.dialect);
  if (list.length === 0) return;
  if (choices.length > 0 || list.length === 1) {
    const selection = choices.length > 0 ? Math.min(pick, list.length - 1) : 0;
    const next = applyCompletion(text, list[selection] as Completion);
    setChoices([]);
    if (next === text) return;
    e.preventDefault();
    setText(next);
    return;
  }
  e.preventDefault();
  const prefix = commonPrefix(list);
  setText(applyCompletion(text, { text: prefix, meaning: '' }));
  setChoices(list);
  setPick(0);
}

export function terminalKeys(state: TerminalState, send: (value: string) => void) {
  const { search, history, text, setText, setSearch, choices, setPick } = state;
  const searchHit = search === null ? null : history.search(search.query, search.index ?? undefined);

  // Both Enter and Send first put the search result in the field for review.
  const submit = (value: string): void => {
    if (search === null) return send(value);
    setText(searchHit?.line ?? text);
    setSearch(null);
  };

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'r' && e.ctrlKey) {
      e.preventDefault();
      state.setChoices([]);
      setSearch((s) => (s === null ? { query: '', index: null } : { query: s.query, index: searchHit?.index ?? s.index }));
      return;
    }
    const historyArrow = e.key === 'ArrowUp' || e.key === 'ArrowDown';
    if (e.key === 'Enter' || (search !== null && historyArrow)) {
      e.preventDefault();
      submit((e.currentTarget as HTMLInputElement).value);
      return;
    }
    if (e.key === 'Tab' && !e.shiftKey && search === null) {
      complete(e, state);
      return;
    }
    if (historyArrow) {
      e.preventDefault();
      const up = e.key === 'ArrowUp';
      if (choices.length > 1) {
        setPick((p) => (up ? (p - 1 + choices.length) % choices.length : (p + 1) % choices.length));
        return;
      }
      setText(up ? history.up(text) : history.down(text));
    }
  };
  return { searchHit, onKey, submit };
}

function describeCommand(c: TerminalCommand, snapshot: TerminalState['snapshot']) {
  if (c.kind === 'move') {
    const parsed = parseTypedLine(c.line);
    return parsed.ok ? movePreview(parsed.value, boardModes(snapshot)) : null;
  }
  if (c.kind === 'read') return `Reads ${c.token}`;
  if (c.kind === 'spindle' || c.kind === 'coolant' || c.kind === 'offset' || c.kind === 'home')
    return `Same as the ${c.kind === 'offset' ? 'zero and offset' : c.kind} button${c.confirm === null ? '' : `, after ${c.confirm}`}`;
  if (c.kind === 'realtime') return c.action === 'pause' ? 'Presses Pause' : c.action === 'resume' ? 'Presses Resume' : 'Presses Stop job';
  if (c.kind === 'refused') return 'Not sent: press Enter to see why';
  return null;
}

export function terminalPreview({ text, search, ctx, snapshot }: TerminalState) {
  const t = text.trim();
  if (t === '' || search !== null) return null;
  const c = classify(t, ctx);
  return describeCommand(c, snapshot);
}
