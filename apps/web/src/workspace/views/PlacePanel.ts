import { h, type ComponentChild } from 'preact';
import { ZeroMap } from './zero/ZeroMap.tsx';
import { MoreRow, moreOpen } from './run/MoreRow.tsx';
import { zeroProblem, actLine } from './zero/zeroProblem.ts';
import { placementCut } from './placementCut.ts';
import { placementOffset, withOffset, withDatum, withMachineZero, type Job } from '../jobModel.ts';
import { fileZeroOf } from '../fileZeroOf.ts';
import { POINT_NAMES } from '../placeFit.ts';
import { PlaceOffset } from './PlaceOffset.tsx';

type Edit = (change: (job: Job) => Job) => void;

/** "A point on the stock" or "The machine's work zero": offered only while the board's zero is known. */
function ZeroSource({ job, edit, live }: { readonly job: Job; readonly edit: Edit; readonly live: { readonly x: number; readonly y: number; readonly z: number } | null }): ComponentChild {
  const machine = job.placement.zeroFrom === 'machine';
  if (live === null && !machine) return null;
  return h(
    'div',
    { class: 'place-source' },
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Where zero goes', 'data-place': 'zero-source' },
      h('button', { type: 'button', class: machine ? undefined : 'selected', 'aria-pressed': machine ? 'false' : 'true', onClick: () => edit((j) => withMachineZero(j, false)) }, 'A point on the stock'),
      h('button', { type: 'button', class: machine ? 'selected' : undefined, 'aria-pressed': machine ? 'true' : 'false', disabled: live === null, 'data-action': 'place-machine-zero', onClick: () => edit((j) => withMachineZero(j, true)) }, 'The board’s work zero')),
    !machine
      ? null
      : live === null
        ? h('p', { class: 'warn-text', role: 'status', 'data-place': 'machine-zero' }, 'The machine’s work zero is not known now. The plan uses the point on the stock.')
        : h('p', { class: 'fine', 'data-place': 'machine-zero' }, 'Placed at the machine’s work zero. Nothing is sent to the board.'),
  );
}

const mm = (n: number) => n.toFixed(2);

function heightToggle(job: Job, edit: Edit) {
  return h('div', { class: 'zero-height' }, 'Height',
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Zero height' }, (['top', 'bottom'] as const).map(height => {
      const active = job.placement.datum.height === height;
      return h('button', { type: 'button', key: height, class: active ? 'selected' : undefined, 'aria-pressed': active,
        onClick: () => edit(j => withDatum(j, { ...j.placement.datum, height })) },
        h('svg', { width: 18, height: 12, 'aria-hidden': true }, h('rect', { x: 1, y: 1, width: 16, height: 10, fill: 'none', stroke: 'currentColor' }),
          h('path', { d: height === 'top' ? 'M0 1H18' : 'M0 11H18', stroke: 'currentColor', 'stroke-width': 3 })),
        height === 'top' ? 'Stock top' : 'Stock bottom');
    })));
}

function fileNote(guess: NonNullable<ReturnType<typeof fileZeroOf>>) {
  const unclear = guess.confidence === 'unclear' || !guess.corner;
  const words = guess.corner && !unclear
    ? "Your file's zero: " + POINT_NAMES[guess.corner] + (guess.height ? ', ' + guess.height : '') + '.'
    : "Your file's zero is not clear. Pick the point you will use.";
  return h('p', { class: unclear ? 'warn-text' : '', 'data-place': 'file-zero', 'data-confidence': guess.confidence }, words);
}

export function PlacePanel({ job, edit, advanced, travel }: { readonly job: Job; readonly edit: Edit; readonly advanced: boolean; readonly travel: string | null }): ComponentChild {
  const { file, live, onMachine, zero, preview, margins } = placementCut(job);
  const guess = fileZeroOf(file);
  const issue = margins && zeroProblem(job, margins);
  const offset = placementOffset(job);
  const rows = h('div', { class: 'zero-rows' },
    h(ZeroSource, { job, edit, live }),
    !onMachine && h(PlaceOffset, { job, edit }),
    h('div', { class: 'zero-plan' }, onMachine ? 'Work zero: ' : "Plan's zero: ",
      h('span', { 'data-job': 'planned-zero' }, `X ${mm(zero.x)} · Y ${mm(zero.y)} · Z ${mm(zero.z)}`)),
    travel && h('p', { class: 'fine', 'data-place': 'travel' }, travel));
  return h('div', { class: 'zero-panel' },
    !advanced && guess && fileNote(guess),
    h('div', { class: onMachine ? 'zero-machine' : 'zero-pick' },
      h(ZeroMap, { job, margins, compact: advanced || moreOpen('zero'), machine: onMachine,
        pick: corner => edit(j => withDatum(j, { ...j.placement.datum, corner })) })),
    !margins && h('p', { class: 'fine' }, !preview ? 'Open a file to see its margins.' : 'Margins need the drawn file (not lite mode).'),
    !onMachine && heightToggle(job, edit),
    !onMachine && h('p', { class: 'zero-act' }, h('svg', { width: 18, height: 18, 'aria-hidden': true, stroke: 'var(--blue)', fill: 'none' },
      h('circle', { cx: 9, cy: 9, r: 6 }), h('path', { d: 'M9 0V18M0 9H18' })), actLine(job)),
    problem(issue, onMachine, edit),
    advanced ? rows : h(MoreRow, { step: 'zero', label: 'shift, depth, machine Z', changed: Object.values(offset).filter(Boolean).length }, rows));
}

function problem(issue: ReturnType<typeof zeroProblem>, onMachine: boolean, edit: Edit) {
  return issue && h('div', { class: 'zero-issue', role: 'status', 'data-place': 'mismatch' }, issue.text,
      !onMachine && issue.shift && h('button', { type: 'button', class: 'small', 'data-action': 'place-use-fit',
        onClick: () => edit(j => withOffset(j, { ...placementOffset(j), ...issue.shift })) }, 'Centre the cut'));
}
