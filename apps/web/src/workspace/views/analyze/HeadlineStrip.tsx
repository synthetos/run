/**
 * Analyze → the headline (docs/design/ANALYZE.md §3): the time, one short line under it with a (?) for how it was
 * found, the facts as numbers, and the file's coverage limits when there are any. Words in headlineText.ts.
 */
import { h, type ComponentChild } from 'preact';
import type { Estimate } from '@synthetos/advisor';
import { ContextHelp } from '../../../shell/ContextHelp.tsx';
import { boardTab, viewRequest } from '../../boardNavigation.ts';
import type { MotionView } from '../../analysisState.ts';
import { chips, headline, helpLines, subLine } from './headlineText.ts';

export interface HeadlineProps {
  readonly view: MotionView;
  readonly connected: boolean;
  /** The firmware time model's estimate, or null (settings not known, or still running). */
  readonly estimate?: Estimate | null;
  /** Where the settings come from ("Board settings", "Last read …"). */
  readonly settingsLabel?: string | null;
  /** True when the machine's planner settings are known (an estimate is coming or here). */
  readonly modelled?: boolean;
  /** True when some machine settings were read (live or saved). */
  readonly reading?: boolean;
  /** Plain names of the planner settings still missing. */
  readonly missing?: readonly string[];
  readonly material?: string | null;
  /** Simple leaves out the line count. */
  readonly advanced?: boolean;
}

/** The same words, with each number in the readout face. */
const numbers = (text: string): ComponentChild[] => text.split(/(\d[\d.,]*)/).map((part, i) => (i % 2 === 1 ? h('b', { key: i }, part) : part));

/** Opens Board → All settings (navigation only; nothing is sent). */
const openBoardSettings = (): void => { boardTab.value = 'settings'; viewRequest.value = 'board'; };

export function HeadlineStrip({ view, connected, estimate = null, settingsLabel = null, modelled = false, reading = false, missing = [], material = null, advanced = true }:HeadlineProps): ComponentChild {
  const r = view.report;
  const sub = subLine({ estimate, modelled, connected, reading, missing });
  return h(
    'section',
    { class: 'analyze-strip', 'data-analyze': 'summary', 'aria-labelledby': 'analyze-time' },
    h('h2', { id: 'analyze-time', class: 'analyze-headline', 'data-analyze': 'time' }, numbers(headline(view, estimate))),
    h(
      'p',
      { class: 'analyze-strip-sub' },
      h('span', { 'data-analyze': sub.kind }, sub.text),
      ' ',
      sub.kind === 'settings' ? h('button', { type: 'button', class: 'link', 'data-action': 'open-board-settings', onClick: openBoardSettings }, 'Open Board settings') : null,
      sub.kind === 'settings' ? ' ' : null,
      h(ContextHelp, { id: 'analyze-time-help', label: 'How this time is found', below: true }, helpLines(view, estimate, settingsLabel).map((line) => h('span', { class: 'help-line', key: line, 'data-analyze': 'help-line' }, line))),
    ),
    h('ul', { class: 'analyze-chips' }, chips(view).filter((c) => advanced || c.fact !== 'lines').map((c) => h('li', { key: c.fact, 'data-fact': c.fact }, numbers(c.text))),
      h('li', { 'data-fact': 'material' }, material === null ? 'No material chosen.' : `Material ${material}`)),
    r.coverage.reasons.length === 0 ? null : h('p', { class: 'fine warn-text', 'data-analyze': 'coverage' }, r.coverage.reasons.join(' ')),
  );
}
