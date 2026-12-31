/**
 * The tool change's Resume… (first walk, finding 9). On the Run step it sits in the Job panel's fixed footer, in the
 * place Start had, right of Pause and Stop job, so a short window never scrolls it out of sight. The stop card asks
 * C34 (JobViews.ts). One shared flag: the Run step's card and the inspector's compact card are never shown together.
 */
import { signal } from '@preact/signals';
import { h, type ComponentChild } from 'preact';

/** Resume… was pressed and C34 is open. */
export const toolResumeAsked = signal(false);

export function ToolResumeButton(): ComponentChild {
  return h('button', { type: 'button', class: 'small primary', 'data-machine-control': 'resume', 'data-action': 'tool-resume', onClick: () => { toolResumeAsked.value = true; } }, 'Resume…');
}
