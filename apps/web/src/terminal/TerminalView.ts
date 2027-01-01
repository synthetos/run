/**
 * The terminal (H91, OD-31; docs/design/terminal-typed-moves.md): type a line, and it takes the same path as the
 * button that does the same thing. There is no second path to the board.
 *
 * - reads go through the worker's read path (live/consoleRead.ts);
 * - a G0..G4 line is the session's `typedMove`, decided again there; the session's answer comes back as its typed
 *   notice: done, refused, the travel question, or "Z is low. Raise Z first?";
 * - spindle, coolant, zero, offset and home lines are the buttons' commands, after the buttons' confirmations;
 * - `!`, `~` and `%` press the page's real Pause, Resume and Stop job;
 * - more than one line pasted offers "Open as a job".
 *
 * Escape is never handled here, so it still pauses. Typing only fills the line: nothing is sent before Enter.
 */
import { h, type ComponentChild } from 'preact';
import { JOB_STREAMING } from '../console/translate.ts';
import { useMemo } from 'preact/hooks';
import { openReport } from '../report/state.ts';
import { Icon } from '../workspace/icons.ts';
import type { WorkspaceModel } from '../workspace/model.ts';
import type { StopHooks } from '../workspace/views/JobStatusCard.ts';
import { applyCompletion } from './complete.ts';
import { KIND_CLASS, SYMBOL } from './format.ts';
import { modesLine } from './preview.ts';
import { TerminalAsk } from './TerminalAsk.ts';
import { boardModes, typedRunning } from './terminalSession.ts';
import { timeOf, visible, type Entry } from './transcript.ts';
import { useTerminalState, type TerminalState } from './useTerminalState.ts';
import { openAsJob, terminalCommands } from './terminalCommands.ts';
import { terminalKeys, terminalPreview } from './terminalInput.ts';

export { resetFirstMoveNotice } from './terminalCommands.ts';

// Errors carry ✕; notes carry their own symbol (✓ ⚠ ⏸); a sent line gets the prompt from the stylesheet.
const SYMBOL_OF: Readonly<Record<Entry['kind'], string>> = { sent: '', reply: '', error: SYMBOL.error, status: '', note: '' };

/** `text` with each `quoted` part as code (typo help names what was typed and what was meant that way). */
function withCode(text: string): ComponentChild[] {
  return text.split('`').map((part, i) => (i % 2 === 1 ? h('code', { key: String(i) }, part) : part));
}

function EntryRow({ entry }: { readonly entry: Entry }): ComponentChild {
  const symbol = /^[✓⚠✕⏸▶]/.test(entry.text) ? '' : SYMBOL_OF[entry.kind];
  return h(
    'li',
    { class: `term-entry ${KIND_CLASS[entry.kind]}`, 'data-terminal-entry': entry.kind },
    h('time', null, timeOf(entry.at)),
    h('span', { class: 'term-text' }, symbol === '' ? null : h('span', { class: 'term-sym', 'aria-hidden': 'true' }, `${symbol} `), withCode(entry.text)),
  );
}

function terminalHeader({ isConnected, snapshot, filter, setFilter }: TerminalState) {
  const modes = isConnected ? modesLine(boardModes(snapshot)) : 'Not connected';
  return h(
    'div',
    { class: 'cl-head' },
    h('span', { class: 'cl-title' }, Icon('terminal', 15), 'Terminal'),
    h(
      'span',
      { class: 'cl-phase', 'data-terminal': 'modes', title: modes + '\nUnits, distance mode and work coordinate system, as read from the board' },
      modes,
    ),
    h(
      'label',
      { class: 'term-filter' },
      h('input', {
        type: 'checkbox',
        checked: !filter.hideStatus,
        'data-terminal-filter': 'status',
        onChange: (e: Event) => setFilter((f) => ({ ...f, hideStatus: !(e.currentTarget as HTMLInputElement).checked })),
      }),
      ' Status',
    ),
    h(
      'label',
      { class: 'term-filter' },
      h('input', {
        type: 'checkbox',
        checked: filter.raw,
        'data-terminal-filter': 'raw',
        onChange: (e: Event) => setFilter((f) => ({ ...f, raw: (e.currentTarget as HTMLInputElement).checked })),
      }),
      ' Raw',
    ),
    h(
      'button',
      { type: 'button', class: 'small quiet-link', 'data-action': 'report-console', onClick: () => openReport({ origin: 'console' }) },
      Icon('flag', 13),
      'Report',
    ),
  );
}

function terminalLog({ transcript, filter, log, ctx, snapshot }: TerminalState) {
  const shown = visible(transcript, filter);
  if (shown.length === 0 && snapshot?.overlays.includes('LOST')) return null;
  if (shown.length === 0 && ctx.jobStreaming) return h('p', { class: 'cl-empty' }, JOB_STREAMING);
  return shown.length === 0
    ? h(
        'p',
        { class: 'cl-empty' },
        'Type a move such as ',
        h('code', null, 'g0 x10'),
        ', ',
        h('code', null, '?'),
        ' for a status report, or a setting name such as ',
        h('code', null, '$xvm'),
        '. Each line does what its button does.',
      )
    : h(
        'ol',
        { class: 'cl-log term-log rows', ref: log, tabindex: 0, 'aria-label': 'Terminal', 'aria-live': 'polite', 'data-terminal': 'log' },
        shown.map((e) => h(EntryRow, { key: String(e.id), entry: e })),
      );
}

function runningStatus({ snapshot }: TerminalState) {
  const running = typedRunning(snapshot) ? snapshot?.motion : null;
  return running === null || running === undefined
    ? null
    : h(
        'p',
        { class: 'term-running', role: 'status', 'data-terminal': 'running' },
        `${running.held ? SYMBOL.paused : SYMBOL.running} `,
        running.held ? 'Paused. Type ~ or press Resume to go on.' : 'Moving. Pause, Escape or Stop job stops it.',
      );
}

function pasteOffer(state: TerminalState) {
  const { paste, setPaste } = state;
  return paste === null
    ? null
    : h(
        'div',
        { class: 'term-paste', 'data-terminal': 'paste' },
        h('span', null, `${paste.length} lines pasted.`),
        h('button', { type: 'button', class: 'small primary', 'data-action': 'terminal-open-job', onClick: () => openAsJob(state, paste) }, 'Open as a job'),
        h('button', { type: 'button', class: 'small', 'data-action': 'terminal-paste-cancel', onClick: () => setPaste(null) }, 'Cancel'),
      );
}

function suggestions({ choices, pick, text, setText, setChoices }: TerminalState) {
  return choices.length === 0
    ? null
    : h(
        'ul',
        { class: 'cl-suggest', id: 'term-suggest', role: 'listbox', 'aria-label': 'Completions' },
        choices.map((c, i) =>
          h(
            'li',
            {
              key: c.text,
              id: `term-opt-${i}`,
              role: 'option',
              'aria-selected': i === pick ? 'true' : 'false',
              onMouseDown: (e: MouseEvent) => {
                e.preventDefault();
                setText(applyCompletion(text, c));
                setChoices([]);
              },
            },
            h('code', null, c.text),
            h('span', null, c.meaning === '' ? 'No plain-words name yet' : c.meaning),
          ),
        ),
      );
}

function commandForm(
  { search, choices, pick, isConnected, text, setSearch, setText, setChoices, ctx }: TerminalState,
  { onPaste }: ReturnType<typeof terminalCommands>,
  { onKey, searchHit, submit }: ReturnType<typeof terminalKeys>,
  preview: string | null,
) {
  return h(
    'form',
    {
      class: 'cl-form',
      onSubmit: (e: Event) => {
        e.preventDefault();
        const field = (e.currentTarget as HTMLFormElement).querySelector<HTMLInputElement>('#terminal-input');
        if (field) submit(field.value);
      },
    },
    h('label', { class: 'sr-only', for: 'terminal-input' }, 'Command: G-code, a setting name, ? or JSON'),
    h('span', { class: 'cl-prompt', 'aria-hidden': 'true' }, search === null ? '›' : '?'),
    h('input', {
      id: 'terminal-input',
      type: 'text',
      autoComplete: 'off',
      spellcheck: false,
      role: 'combobox',
      'aria-expanded': choices.length > 0 ? 'true' : 'false',
      ...(choices.length > 0 ? { 'aria-controls': 'term-suggest', 'aria-activedescendant': `term-opt-${pick}` } : {}),
      'aria-autocomplete': 'list',
      placeholder:
        search !== null
          ? 'Search history (Ctrl-R again for older, Enter to take it)'
          : isConnected
            ? (ctx.jobStreaming ? '' : 'g0 x10   g1 x20 f500   ?   $xvm')
            : 'Connect a board to use the terminal',
      value: search !== null ? search.query : text,
      maxLength: 254,
      'data-terminal': 'input',
      onInput: (e: Event) => {
        const v = (e.currentTarget as HTMLInputElement).value;
        if (search !== null) setSearch({ query: v, index: null });
        else setText(v);
        setChoices([]);
      },
      onKeyDown: onKey,
      onPaste,
    }),
    search !== null && searchHit !== null
      ? h('code', { class: 'cl-preview', 'data-terminal': 'search-hit' }, searchHit.line)
      : preview === null
        ? null
        : h('span', { class: 'term-preview', 'data-terminal': 'preview' }, preview),
    h(
      'button',
      {
        type: 'submit',
        class: 'small',
        'data-machine-control': 'terminal',
        'data-action': 'terminal-send',
        disabled: !isConnected || (text.trim() === '' && search === null),
        title: ctx.jobStreaming ? JOB_STREAMING : isConnected ? 'Send the line: it does what its button does' : 'Connect a board first',
      },
      'Send',
    ),
  );
}

function inputHint({ choices, pick, waiting, snapshot }: TerminalState) {
  return h(
    'p',
    { class: 'cl-hint', 'data-terminal': 'hint' },
    choices.length > 0
      ? `${choices[pick]?.text ?? ''}: ${choices[pick]?.meaning ?? ''}. Tab takes it.`
      : waiting !== null && !typedRunning(snapshot)
        ? `Checking ${waiting.line}…`
        : '↑ ↓ history · Ctrl-R search · Tab completes · ! pauses · ~ resumes · % stops the job',
  );
}

export function TerminalView({
  model,
  stops,
}: {
  readonly model: WorkspaceModel | null;
  readonly stops: StopHooks;
}): ComponentChild {
  const state = useTerminalState(model);
  const { ask, snapshot, search, text } = state;
  const commands = terminalCommands(state, stops);
  const keys = terminalKeys(state, commands.submit);
  // What the line will do, before Enter: a move's words with the modes it runs in, or which button it presses.
  const preview = useMemo(() => terminalPreview(state), [text, search, snapshot]);
  return h(
    'div',
    { class: 'cl term', 'data-region': 'terminal' },
    terminalHeader(state),
    terminalLog(state),
    runningStatus(state),
    pasteOffer(state),
    suggestions(state),
    commandForm(state, commands, keys, preview),
    inputHint(state),
    h(TerminalAsk, { ask, model, onResult: commands.onAsk }),
  );
}
