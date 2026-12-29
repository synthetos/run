import { CuttingChoices } from './CuttingChoices.tsx';
import type { Finding } from '@synthetos/gcode';
import type { PreviewSummary } from '../../../gcode-worker/pipeline.ts';
import { goToSourceLine } from '../../analysisState.ts';
/**
 * Analyze → What to fix (docs/design/ANALYZE.md §3, slice 1): at most three findings in Simple, ranked, each with
 * one or two short lines, one thing to do, the rest behind Details, and two links: "Show on toolpath" (Job, the lines
 * highlighted in 3D) and "Go to line" (Job, the G-code list at that line). Advanced lists the rest and, collapsed,
 * every dense section.
 */
import { h, type ComponentChild } from 'preact';
import type { Estimate, ProgramReport } from '@synthetos/advisor';
import { goToLine, showOnToolpath } from '../../analysisState.ts';
import { fixesFor, type Fix } from './findings.ts';
import { lineRange, plural, shortMm, time, whole } from './format.ts';

import { ResultList } from './ResultList.tsx';

const SIMPLE_COUNT = 3;

function FixCard({ fix, advanced, current }: { readonly fix: Fix; readonly advanced: boolean; readonly current: boolean }): ComponentChild {
  return h(
    'li',
    { class: 'analyze-fix', 'data-fix': fix.kind, 'data-result-current': String(current) },
    h('h3', null, fix.title),
    fix.meaning.map((m) => h('p', { key: m }, m)),
    h('div', { class: 'analyze-todo' }, h('strong', null, 'What to do'), fix.todo.map((t) => h('p', { key: t }, t))),
    fix.details.length === 0
      ? null
      : h('details', { class: 'analyze-sections', 'data-fix-details': fix.kind }, h('summary', null, 'Details'), h('ul', { class: 'rows' }, fix.details.map((d) => h('li', { key: d }, d)))),
    advanced && fix.regions.length > 1
      ? h(
          'details',
          { class: 'analyze-sections' },
          h('summary', null, `${plural(fix.regions.length, 'dense section', 'dense sections')}`),
          h('ul', { class: 'rows' }, fix.regions.map((r) => h('li', { key: r.id }, h('button', { type: 'button', class: 'linklike', 'data-action': 'show-section', onClick: () => showOnToolpath(r.fromSent, r.toSent) }, lineRange(r.fromLine, r.toLine)), `: ${plural(r.lines, 'move', 'moves')} of ${shortMm(r.meanMoveMm)}, ${time(r.seconds)} at ${whole(r.feed)} mm/min, ${whole(r.linesPerSecond)} lines/s.`))),
        )
      : null,
    !fix.linked ? null : h(
      'div',
      { class: 'analyze-links' },
      h('button', { type: 'button', class: 'small', 'data-action': 'show-on-toolpath', 'data-from-line': String(fix.line), onClick: () => showOnToolpath(fix.fromSent, fix.toSent) }, 'Show on toolpath'),
      h('button', { type: 'button', class: 'small quiet', 'data-action': 'go-to-line', 'data-line': String(fix.line), onClick: () => goToLine(fix.lineSent) }, `Go to line ${whole(fix.line)}`),
    ),
  );
}

function blocker(b: Finding, index: number, advanced: boolean) {
  const label = b.line === 0 ? 'File setup' : `Line ${b.line}`;
  return {
    id: `block-${index}`, label, blocker: true,
    card: (current: boolean) => h('li', {
      class: 'analyze-fix', key: index, 'data-analyze': 'blocked', 'data-result-current': String(current),
    }, h('h3', null, label), h('p', null, b.message),
    advanced ? h('p', { class: 'fine' }, b.rule === 'mid-file-program-end' ? 'H35 · mid-file-program-end' : b.rule) : null,
    h('button', { type: 'button', class: 'small', onClick: () => goToSourceLine(b.line, b) }, 'Show in G-code')),
  };
}

export function FixList({ report, cam, estimate, advanced, summary, blocks = [] }: { readonly summary: PreviewSummary | undefined; readonly blocks?: readonly Finding[]; readonly report: ProgramReport; readonly cam: string | null; readonly estimate: Estimate | null; readonly advanced: boolean }): ComponentChild {
  const fixes = fixesFor(report, cam, estimate);
  const shown = advanced ? fixes : fixes.slice(0, SIMPLE_COUNT);
  return h(
    'section',
    { class: 'panel analyze-fixes', 'data-analyze': 'fixes', 'aria-labelledby': 'analyze-fixes-title' },
    h('h2', { id: 'analyze-fixes-title' }, 'What to fix'),
    blocks.length > 0 && h('p', { class: 'warn-text' },
      h('span', { class: 'blocked-count' }, `${blocks.length} ${blocks.length === 1 ? 'blocks' : 'block'} the job.`),
      h('span', { class: 'blocked-total' }, `${blocks.length} blocking ${blocks.length === 1 ? 'finding' : 'findings'}.`)),
    shown.length === 0 && blocks.length === 0
      ? h('div', { 'data-analyze': 'no-fixes' },
          summary && !summary.blocked && !summary.counts.block ? h('p', { class: 'fine' }, summary.counts.warn ? plural(summary.counts.warn, 'warning', 'warnings') : 'File checks found nothing to fix.') : null,
          h(CuttingChoices, null))
      : h(ResultList, {
          name: 'What to fix', list: 'analyze-fix-list',
          items: [...blocks.map((b, i) => blocker(b, i, advanced)), ...shown.map(fix => ({
            id: fix.id, label: fix.title,
            card: (current: boolean) => h(FixCard, { fix, advanced, current, key: fix.id }),
          }))],
        }),
    fixes.length > shown.length ? h('p', { class: 'fine' }, `${whole(fixes.length - shown.length)} more in Advanced.`) : null,
  );
}
