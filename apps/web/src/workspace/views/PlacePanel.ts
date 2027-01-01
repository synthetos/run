import { h, type ComponentChild } from 'preact';
import { ZeroMap } from './zero/ZeroMap.tsx';
import { MoreRow, moreOpen } from './run/MoreRow.tsx';
import { centreCut, zeroProblem, actLine } from './zero/zeroProblem.ts';
import { placeMargins } from '../placeMargins.ts';
import { placementCut, severalZeros } from './placementCut.ts';
import { placementOffset, withDatum, type Job } from '../jobModel.ts';
import { Icon } from '../icons.ts';
import { boardAxes, zeroPress } from '../zeroAdoption.ts';
import { fileZeroOf } from '../fileZeroOf.ts';
import { POINT_NAMES } from '../placeFit.ts';
import { axesText } from '../motion.ts';
import { zeroTooHighText } from '../run/zeroTooHigh.ts';
import { nextAxes, placedByTool, type ZeroBlock } from '../zeroAgain.ts';
import { PRESS_HERE, systemsText, WRITE_SYSTEM_WHY, writeSystemText, type ZeroAsk } from '../zeroCard.ts';
import { selectFirstLabel } from '../zeroSystem.ts';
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

/** The rows in Position whose Zero is to be pressed: XYZ for all three, else each axis of its own. */
function rowsText(axes: ReturnType<typeof nextAxes>) {
  return axes.length === 3 ? 'XYZ row' : axesText(axes) + (axes.length === 1 ? ' row' : ' rows');
}

/** What to do with the tool, naming the button in Position by its picture; or what comes before it. */
function jogLine(job: Job, { press, select, unnamed }: ZeroAsk, rows = 'XYZ row') {
  // The Position panel says why: another tab has the machine.
  if (press === 'elsewhere') return null;
  if (press === 'check') return h('p', { class: 'zero-act', 'data-place': 'zero-check' }, 'Press Check… in Position first.');
  if (unnamed) return h('p', { class: 'zero-act', 'data-place': 'zero-write', title: WRITE_SYSTEM_WHY }, writeSystemText(unnamed));
  return h('p', { class: 'zero-act' }, h('svg', { width: 18, height: 18, 'aria-hidden': true, stroke: 'var(--blue)', fill: 'none' },
    h('circle', { cx: 9, cy: 9, r: 6 }), h('path', { d: 'M9 0V18M0 9H18' })),
    h('span', null, select && h('strong', { 'data-place': 'zero-select' }, `${selectFirstLabel(select)}. `), actLine(job), h('span', { class: 'zero-key', role: 'img', 'aria-label': 'Zero' }, Icon('zeroHere', 14)), ` on the ${rows} in Position.`));
}

/** The next press while zeros are open. An axis that turns is not set by the place of the tool: its row alone shows it. */
function againLine(job: Job, again: ZeroBlock, ask: ZeroAsk) {
  return placedByTool(again) || ask.press === 'check' ? jogLine(job, { ...ask, select: null, unnamed: null }, rowsText(nextAxes(again))) : null;
}

/** Zero is on the board: here, while the tool still stands at it. */
function setLine(onMachine: boolean) {
  const here = zeroPress.value === 'here';
  return h('p', { class: 'zero-act zero-done', 'data-place': 'machine-zero' }, Icon('check', 18),
    here ? h('span', null, h('strong', null, 'Work zero set here.'), ' X 0.000 · Y 0.000 · Z 0.000')
      : h('span', null, 'Zero set on the board.' + (onMachine ? ' The plan uses it.' : '')));
}

/** The line that says what to do about zero, or that it is done. */
function zeroLine(job: Job, onMachine: boolean, { travel, tooHigh, again, ask = PRESS_HERE }: Pick<PlaceProps, 'travel' | 'tooHigh' | 'again' | 'ask'>) {
  // Every other line about the zero is about the one the board had before.
  if (again) return [h('p', { key: 'why', class: 'zero-again', role: 'status', 'data-place': 'zero-again' }, again.text), againLine(job, again, ask)];
  if (tooHigh) return h('p', { class: 'zero-act', ...(onMachine ? { 'data-place': 'machine-zero' } : {}) }, zeroTooHighText());
  // With a second system to zero, the first one's zero is not the end of it. Nor is one that a cut goes past travel from.
  const set = ask.select === null && !ask.stops && ask.unnamed === null && (onMachine || zeroPress.value !== null);
  return [systemsLine(ask.systems), ask.stops && travelLine(travel), set ? setLine(onMachine) : jogLine(job, ask)];
}

/** The travel is why a new zero is asked for: it stands with that, not under More. */
function isReason({ tooHigh, again, ask }: Pick<PlaceProps, 'tooHigh' | 'again' | 'ask'>): boolean {
  return !again && !tooHigh && ask?.stops === true;
}

function travelLine(travel: string | null) {
  return travel && h('p', { key: 'travel', class: 'fine', 'data-place': 'travel' }, travel);
}

function systemsLine(systems: readonly string[]) {
  const text = systemsText(systems);
  return text && h('p', { key: 'systems', class: 'fine', 'data-place': 'zero-systems' }, text);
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
  readonly tooHigh?: boolean | undefined;
  /** Zeros to set again before this file can start (zeroAgain.ts). */
  readonly again?: ZeroBlock | null | undefined;
  readonly ask?: ZeroAsk | undefined;
}

export function PlacePanel({ job, edit, advanced, travel, tooHigh, again, ask }: PlaceProps): ComponentChild {
  const placement = placementCut(job);
  const { file, onMachine, zero, preview, margins } = placement;
  const guess = fileZeroOf(file);
  const issue = margins && zeroProblem(job, margins);
  const offset = placementOffset(job);
  const rows = h('div', { class: 'zero-rows' },
    !onMachine && h(PlaceOffset, { job, edit }),
    h('div', { class: 'zero-plan' }, onMachine ? 'Work zero: ' : "Plan's zero: ",
      h('span', { 'data-job': 'planned-zero' }, `X ${mm(zero.x)} · Y ${mm(zero.y)} · Z ${mm(zero.z)}`)),
    !isReason({ tooHigh, again, ask }) && travelLine(travel));
  return h('div', { class: namesSystem(preview) ? 'zero-panel names-system' : 'zero-panel' },
    !advanced && guess && fileNote(guess, onMachine),
    h('div', { class: onMachine ? 'zero-machine' : 'zero-pick' },
      h(ZeroMap, { job, margins, compact: advanced || moreOpen('zero'), machine: onMachine,
        pick: corner => edit(j => withDatum(j, { ...j.placement.datum, corner })) })),
    !margins && noMargins(preview),
    !onMachine && heightToggle(job, edit),
    zeroLine(job, onMachine, { travel, tooHigh, again, ask }),
    !onMachine && setAxes(job),
    problem(issue, plannedIssue(job, placement, issue), edit),
    advanced ? rows : h(MoreRow, { step: 'zero', label: 'shift, depth, machine Z', changed: Object.values(offset).filter(Boolean).length }, rows));
}

/** "Select G54 first." can come and go in the line below: its room is kept, so that Next stays where it is (zero-panel.css). */
function namesSystem(preview: ReturnType<typeof placementCut>['preview']): boolean {
  return preview?.cutSystems?.systems.some((system) => system !== 'board') === true;
}

function noMargins(preview: ReturnType<typeof placementCut>['preview']) {
  // The line with the file's systems says that each has its own zero.
  if (severalZeros(preview)) return null;
  return h('p', { class: 'fine' }, !preview ? 'Open a file to see its margins.' : 'Margins need the drawn file (not lite mode).');
}

function problem(issue: ReturnType<typeof zeroProblem>, planned: ReturnType<typeof zeroProblem>, edit: Edit) {
  const shift = planned?.shift;
  return issue && h('div', { class: 'zero-issue', role: 'status', 'data-place': 'mismatch' }, issue.text,
      shift && h('button', { type: 'button', class: 'small', 'data-action': 'place-use-fit',
        onClick: () => edit(j => centreCut(j, shift)) }, 'Centre the cut'));
}
