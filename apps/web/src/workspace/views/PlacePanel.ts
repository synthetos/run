import { h, type ComponentChild } from 'preact';
import { ZeroMap } from './zero/ZeroMap.tsx';
import { MoreRow, moreOpen } from './run/MoreRow.tsx';
import { centreCut, zeroProblem, actLine } from './zero/zeroProblem.ts';
import { placeMargins } from '../placeMargins.ts';
import { placementCut } from './placementCut.ts';
import { placementOffset, withDatum, type Job } from '../jobModel.ts';
import { boardAxes } from '../zeroAdoption.ts';
import { fileZeroOf } from '../fileZeroOf.ts';
import { POINT_NAMES } from '../placeFit.ts';
import { zeroTooHighText } from '../run/zeroTooHigh.ts';
import { PlaceOffset } from './PlaceOffset.tsx';

type Edit = (change: (job: Job) => Job) => boolean | void;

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

function fileNote(guess: NonNullable<ReturnType<typeof fileZeroOf>>, onMachine: boolean) {
  const unclear = guess.confidence === 'unclear' || !guess.corner;
  // The line names the point and the height, so the file must state both.
  const stated = Boolean(guess.stated?.corner && guess.stated.height);
  // A guess ends with the zero set on the board.
  if (onMachine && !stated) return null;
  const words = guess.corner && !unclear
    ? (stated ?"Your file's zero: " : "Run's guess from the cuts: ") + POINT_NAMES[guess.corner] + (guess.height ? ', ' + guess.height : '') + '.'
    : "Your file's zero is not clear. Pick the point you will use.";
  return h('p', { 'data-place': 'file-zero', 'data-confidence': guess.confidence }, words);
}

/** "Set on the board: X and Z." while an axis is still to be set. */
function setAxes(job: Job) {
  const axes = boardAxes(job);
  if (axes.length === 0 || axes.length === 3) return null;
  return h('p', { class: 'fine', 'data-place': 'set-axes' }, 'Set on the board: ' + axes.join(' and ').replace(/\b[xyz]\b/g, a => a.toUpperCase()) + '.');
}

/** Where to jog while the point on the stock still counts. */
function stockPoint(job: Job, edit: Edit, tooHigh: boolean) {
  return [heightToggle(job, edit),
    tooHigh ? h('p', { class: 'zero-act' }, zeroTooHighText()) : h('p', { class: 'zero-act' }, h('svg', { width: 18, height: 18, 'aria-hidden': true, stroke: 'var(--blue)', fill: 'none' },
      h('circle', { cx: 9, cy: 9, r: 6 }), h('path', { d: 'M9 0V18M0 9H18' })), actLine(job)),
    setAxes(job)];
}

function plannedIssue(job: Job, { onMachine, live, cut, zero }: ReturnType<typeof placementCut>, issue: ReturnType<typeof zeroProblem>) {
  if (onMachine) return null;
  // A plan edit cannot move the live path. Keep the warning about the actual cut,
  // but base Centre the cut on the datum the user can edit.
  return issue && live && cut ? zeroProblem(job, placeMargins(job, cut, 0, zero)) : issue;
}

interface PlaceProps {
  readonly job: Job;
  readonly edit: Edit;
  readonly advanced: boolean;
  readonly travel: string | null;
  /** The file is blocked only because Z zero is too high: the card says what to do instead of where zero is. */
  readonly tooHigh?: boolean;
}

export function PlacePanel({ job, edit, advanced, travel, tooHigh = false }: PlaceProps): ComponentChild {
  const placement = placementCut(job);
  const { file, onMachine, zero, preview, margins } = placement;
  const guess = fileZeroOf(file);
  const issue = margins && zeroProblem(job, margins);
  const offset = placementOffset(job);
  const rows = h('div', { class: 'zero-rows' },
    !onMachine && h(PlaceOffset, { job, edit }),
    h('div', { class: 'zero-plan' }, onMachine ? 'Work zero: ' : "Plan's zero: ",
      h('span', { 'data-job': 'planned-zero' }, `X ${mm(zero.x)} · Y ${mm(zero.y)} · Z ${mm(zero.z)}`)),
    travel && h('p', { class: 'fine', 'data-place': 'travel' }, travel));
  return h('div', { class: 'zero-panel' },
    !advanced && guess && fileNote(guess, onMachine),
    h('div', { class: onMachine ? 'zero-machine' : 'zero-pick' },
      h(ZeroMap, { job, margins, compact: advanced || moreOpen('zero'), machine: onMachine,
        pick: corner => edit(j => withDatum(j, { ...j.placement.datum, corner })) })),
    !margins && h('p', { class: 'fine' }, !preview ? 'Open a file to see its margins.' : 'Margins need the drawn file (not lite mode).'),
    onMachine ? h('p', { class:'zero-act', 'data-place':'machine-zero' }, tooHigh ? zeroTooHighText() : 'Zero set on the board. The plan uses it.') : stockPoint(job, edit, tooHigh),
    problem(issue, plannedIssue(job, placement, issue), edit),
    advanced ? rows : h(MoreRow, { step: 'zero', label: 'shift, depth, machine Z', changed: Object.values(offset).filter(Boolean).length }, rows));
}

function problem(issue: ReturnType<typeof zeroProblem>, planned: ReturnType<typeof zeroProblem>, edit: Edit) {
  const shift = planned?.shift;
  return issue && h('div', { class: 'zero-issue', role: 'status', 'data-place': 'mismatch' }, issue.text,
      shift && h('button', { type: 'button', class: 'small', 'data-action': 'place-use-fit',
        onClick: () => edit(j => centreCut(j, shift)) }, 'Centre the cut'));
}
