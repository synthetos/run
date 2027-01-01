/**
 * The tool change's Resume (first walk, finding 9). On the Run step it sits in the Job panel's fixed footer, in the
 * place Start had, right of Pause and Stop job, so a short window never scrolls it out of sight. One press goes on: the
 * button says when the spindle turns on after it (toolResumeFace.ts). In its first second it takes no press, so the
 * second press of a double press on Start does not land on it.
 *
 * Its answer is shared: the stop card says why Resume was refused (JobViews.ts). The Run step's card and the inspector's
 * compact card are never shown together.
 */
import { signal } from '@preact/signals';
import { h, type ComponentChild } from 'preact';
import type { JobSnapshot } from '../../jobUi.ts';
import type { LiveActions } from '../../model.ts';
import { pressGuard } from '../../pressGuard.ts';
import { resumeFace } from './toolResumeFace.ts';

export const TOOL_RESUME_GUARD_MS = 1000;

type Send = NonNullable<LiveActions['job']>;
interface Answer {
  /** Sent, and not answered yet. */
  readonly sending: boolean;
  /** Why it was refused. */
  readonly note: string | null;
}

const NONE: Answer = { sending: false, note: null };
export const toolResumeAnswer = signal<Answer>(NONE);

/** Another stop, or the job went on: an answer still to come says nothing about this one. */
export function newToolStop(): void {
  toolResumeAnswer.value = NONE;
}

/** A new zero was read back: Resume judges it afresh. */
export function dropToolRefusal(): void {
  if (!toolResumeAnswer.peek().sending) toolResumeAnswer.value = NONE;
}

async function resume(send: Send, spindleRestart: boolean): Promise<void> {
  const sent: Answer = { sending: true, note: null };
  toolResumeAnswer.value = sent;
  const note = await send({ op: 'resume', skip: false, spindleRestart }).catch(() => 'The worker could not complete the request.');
  if (toolResumeAnswer.peek() === sent) toolResumeAnswer.value = { sending: false, note };
}

export function ToolResumeButton({ tc, send }: { readonly tc: NonNullable<JobSnapshot['toolChange']>; readonly send: Send }): ComponentChild {
  const { label, spindleRestart, off } = resumeFace(tc);
  const ready = off === null && !toolResumeAnswer.value.sending;
  // Asked again at the press: a second one can come before the page is drawn again.
  const press = (): void => { if (off === null && !toolResumeAnswer.peek().sending) void resume(send, spindleRestart); };
  return h('button', {
    type: 'button', key: 'tool-resume', class: 'small primary', 'data-machine-control': 'resume', 'data-action': 'tool-resume',
    // Not `disabled`: the focus stays on it.
    'aria-disabled': ready ? undefined : 'true', title: off ?? undefined,
    ...pressGuard(ready, press, { ms: TOOL_RESUME_GUARD_MS }),
  }, label);
}
