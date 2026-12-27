import type { MotionCommand } from '../machine-worker/rpc.ts';
import { openJob } from '../workspace/fileBridge.ts';
import { resumeAction } from '../workspace/resumeAction.ts';
import { spindleConfirmSkipped } from '../workspace/spindleConfirm.ts';
import type { StopHooks } from '../workspace/views/JobStatusCard.ts';
import { FIRST_MOVE_NOTICE, SYMBOL } from './format.ts';
import { asProgram } from './paste.ts';
import type { AskResult } from './TerminalAsk.ts';
import { readEntry } from './terminalSession.ts';
import type { TerminalState } from './useTerminalState.ts';
import { classify, type TerminalCommand } from './translate.ts';

/** The first-move notice is shown once per page load (design doc, "Notice"). */
let firstMoveNoticeShown = false;

/** Tests only: show the first-move notice again. */
export function resetFirstMoveNotice(): void {
  firstMoveNoticeShown = false;
}

function sessionActions({ model, note, isConnected, setWaiting, snapshot, add, ctx }: TerminalState, stops: StopHooks) {
  const send = async (command: MotionCommand, line: string): Promise<void> => {
    const motion = model?.actions.value?.motion;
    if (motion === undefined) {
      note('error', 'The machine worker is not running in this browser.');
      return;
    }
    const refusal = await motion(command);
    note(refusal === null ? 'note' : 'error', refusal === null ? `${SYMBOL.done} ${line}: sent.` : refusal);
  };

  const sendMove = async (line: string, travel: string | null, lowZ: 'raise' | 'asTyped' | null): Promise<void> => {
    const motion = model?.actions.value?.motion;
    if (motion === undefined || !isConnected) {
      note('error', isConnected ? 'The machine worker is not running in this browser.' : 'No board is connected. Connect first.');
      return;
    }
    if (!firstMoveNoticeShown) {
      firstMoveNoticeShown = true;
      note('note', `${SYMBOL.warn} ${FIRST_MOVE_NOTICE}`);
    }
    setWaiting({ line, before: snapshot?.notices.typed ?? null, travel, lowZ });
    const refusal = await motion({ op: 'typedMove', line, travel, lowZ });
    if (refusal !== null) {
      setWaiting(null);
      note('error', refusal);
    }
  };

  const read = async (token: string): Promise<void> => {
    const actions = model?.actions.value ?? null;
    if (actions === null) {
      note('error', 'The machine worker is not running in this browser.');
      return;
    }
    const answer = await actions.consoleRead(token).catch((e: unknown) => ({ ok: false as const, message: e instanceof Error ? e.message : String(e) }));
    add(readEntry(token, answer, ctx.dialect, Date.now()));
  };

  const realtime = (action: 'pause' | 'resume' | 'stop'): void => {
    if (action === 'pause') {
      if (stops.onPause === undefined) note('error', 'Pause is the button at the top right, or Escape.');
      else stops.onPause();
      return;
    }
    if (action === 'stop') {
      if (stops.onStopJob === undefined) note('error', 'Stop job is the red button at the top right.');
      else stops.onStopJob();
      return;
    }
    const resume = resumeAction(model);
    if (resume === null) note('error', 'Nothing is paused that Resume can continue.');
    else resume();
  };

  return { send, sendMove, read, realtime };
}

export function terminalCommands(state: TerminalState, stops: StopHooks) {
  const { ask, setAsk, setPaste, note, text, history, setText, setChoices, setSearch, ctx } = state;
  const { send, sendMove, read, realtime } = sessionActions(state, stops);
  const run = (command: TerminalCommand): void => {
    switch (command.kind) {
      case 'empty':
        return;
      case 'read':
        void read(command.token);
        return;
      case 'move':
        void sendMove(command.line, null, null);
        return;
      case 'realtime':
        realtime(command.action);
        return;
      case 'paste':
        setPaste(command.lines);
        note('note', `Pasted ${command.lines.length} lines. The terminal runs one line at a time.`);
        return;
      case 'refused':
        note('error', command.remedy === '' ? command.reason : `${command.reason} ${command.remedy}`);
        return;
      default: {
        // A button's command: its confirmation first, as the button asks (none for coolant and the offs).
        const skipC24 = command.confirm === 'C24' && spindleConfirmSkipped();
        if (command.confirm === null || skipC24) void send(command.command, command.line);
        else setAsk({ kind: 'button', command });
      }
    }
  };

  const submit = (): void => {
    const line = text.trim();
    if (line === '') return;
    history.add(line);
    setText('');
    setChoices([]);
    setSearch(null);
    note('sent', line);
    run(classify(line, ctx));
  };

  const onAsk = (result: AskResult): void => {
    setAsk(null);
    switch (result.kind) {
      case 'cancel':
        note('note', 'Cancelled. Nothing was sent.');
        return;
      case 'send':
        void send(result.command, ask?.kind === 'button' ? ask.command.line : '');
        return;
      case 'move':
        void sendMove(result.line, result.travel, result.lowZ);
        return;
      case 'home':
        setAsk({ kind: 'button', command: { kind: 'home', command: { op: 'home', axes: [result.axis] }, confirm: 'C4', line: `G28.2 ${result.axis.toUpperCase()}0` } });
        return;
    }
  };

  const onPaste = (e: ClipboardEvent): void => {
    const pasted = e.clipboardData?.getData('text') ?? '';
    if (!/[\r\n]/.test(pasted)) return;
    e.preventDefault();
    run(classify(pasted, ctx));
  };

  return { submit, onAsk, onPaste };
}

export function openAsJob({ setPaste, note }: TerminalState, lines: readonly string[]): void {
  setPaste(null);
  void openJob(new File([asProgram(lines)], 'pasted.nc', { type: 'text/plain' }), { kind: 'picker' }).then((r) =>
    note(r.ok ? 'note' : 'error', r.ok ? `${SYMBOL.done} Opened the pasted lines as a job. Check it in Run before you start.` : r.reason),
  );
}
