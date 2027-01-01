import { h, type ComponentChild, type ComponentChildren, type TargetedMouseEvent } from 'preact';
import { JOB_STEPS, type JobStep } from '../../jobWorkflow.ts';
import { stored } from '../../storage.ts';

const choices = new Map(JOB_STEPS.map(({ id }) =>
  [id, stored('job-more-' + id, false, (v): v is boolean => typeof v === 'boolean')] as const));

export function moreOpen(step: JobStep): boolean {
  return choices.get(step)?.value.value ?? false;
}

interface Props {
  readonly step: JobStep;
  readonly label: string;
  readonly onOpen?: (button: HTMLButtonElement) => void;
  readonly changed?: number;
  readonly children?: ComponentChildren;
}

export function MoreArrow() {
  return h('svg', { viewBox: '0 0 14 14', width: 14, height: 14, 'aria-hidden': true },
        h('path', { d: 'M2 5l5 5 5-5', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5 }));
}

export function MoreRow({ step, label, onOpen, changed = 0, children }: Props): ComponentChild {
  const choice = choices.get(step);
  const open = choice?.value.value ?? false;
  const id = 'job-more-' + step;
  return h('div', { class: 'job-more' },
    h('button', { type: 'button', 'aria-expanded': open, 'aria-controls': id, onClick: (e: TargetedMouseEvent<HTMLButtonElement>) => {
      if (!open) onOpen?.(e.currentTarget);
      choice?.set(!open);
    } },
      h(MoreArrow, null),
      open ? 'Fewer' : 'More · ' + label,
      changed > 0 ? h('span', null, changed + ' changed') : null),
    h('div', { id, hidden: !open }, children));
}
