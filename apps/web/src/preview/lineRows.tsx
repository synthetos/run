import { h, type ComponentChild } from 'preact';
import type { Finding } from '@synthetos/gcode';
import type { ListWindow } from '@synthetos/gcode-view';
import { lineText } from '../gcode-worker/lines.ts';
import { shownFinding } from './gcodeList.ts';

/** Verdict codes (gcode `VERDICT`) as the words the list shows. */
export const VERDICT_WORD = ['', 'info', 'change', 'warn', 'block'] as const;

export interface ListData {
  readonly addedUnits?: boolean;
  readonly bytes: Uint8Array;
  readonly spans: Uint32Array;
  /** Verdict per line as the list shows it (the result's `verdicts`: routine renumbering left out). */
  readonly verdicts: Uint8Array;
}

const RANK: Readonly<Record<string, number>> = { info: 1, change: 2, warn: 3, block: 4 };

/** The worst shown finding per file line (routine renumbering is left out). */
export function worstByLine(findings: readonly Finding[]): Map<number, Finding> {
  const out = new Map<number, Finding>();
  for (const f of findings) {
    if (!shownFinding(f)) continue;
    const had = out.get(f.line);
    if (had === undefined || (RANK[f.severity] ?? 0) > (RANK[had.severity] ?? 0)) out.set(f.line, f);
  }
  return out;
}

export interface RowOptions {
  readonly breakpoints?: ReadonlySet<number>;
  /** The file line the controller reports executing, or null. */
  readonly executing?: number | null;
  readonly onExplain?: (line: number) => void;
  readonly onToggleBreakpoint?: (line: number) => void;
  /** The line's context action: "Report a problem with this line" (REPORT_A_PROBLEM §2). */
  readonly onReportLine?: (line: number) => void;
}

function breakpointGutter(line: number, bp: boolean, toggle: RowOptions['onToggleBreakpoint']): ComponentChild {
  return h(
    'button',
    {
      type: 'button',
      class: 'preview-row-gutter',
      'aria-pressed': bp ? 'true' : 'false',
      'aria-label': `Breakpoint on line ${String(line)}`,
      title: bp ? 'Remove the breakpoint' : 'Set a breakpoint',
      'data-gcode': 'breakpoint',
      ...(toggle === undefined ? {} : { onClick: () => { toggle(line); } }),
    },
    h('span', { class: 'bp-dot', 'aria-hidden': 'true' }),
  );
}

/** The rows of one window (pure, for the tests). `highlightLine` is a 1-based file line; 0 for none. */
export function listRows(data: ListData, win: ListWindow, highlightLine: number, options: RowOptions & { readonly worst: ReadonlyMap<number, Finding> }): ComponentChild[] {
  const rows: ComponentChild[] = [];
  const toggle = options.onToggleBreakpoint;
  const report = options.onReportLine;
  for (let i = win.first; i < win.end; i++) {
    const line = i + 1;
    const word = VERDICT_WORD[data.verdicts[i] ?? 0] ?? '';
    const finding = options.worst.get(line);
    const bp = options.breakpoints?.has(line) === true;
    rows.push(
      h(
        'div',
        {
          class: 'preview-row',
          role: 'listitem',
          key: line,
          'data-line': line,
          'data-verdict': word === '' ? 'ok' : word,
          'data-highlight': line <= highlightLine ? 'true' : undefined,
          'data-odd': line % 2 === 1 ? 'true' : undefined,
          'data-breakpoint': bp ? 'true' : undefined,
          'data-executing': options.executing === line ? 'true' : undefined,
        },
        breakpointGutter(line, bp, toggle),
        h('span', { class: 'preview-row-n' }, String(line)),
        h('span', { class: 'verdict-badge' }, word === '' ? h('span', { class: 'sr-only' }, 'no findings') : [h('span', { class: 'sr-only', key: 'v' }, 'verdict '), word]),
        sourceCode(data, i),
        finding === undefined ? h('span', { class: 'preview-row-finding' }) : h('button', { type: 'button', class: 'preview-row-finding link', title: finding.message, onClick: () => options.onExplain?.(line) }, finding.message),
        report === undefined
          ? null
          : h(
              'button',
              { type: 'button', class: 'preview-row-report', 'aria-label': `Report a problem with line ${String(line)}`, title: 'Report a problem with this line', 'data-gcode': 'report', onClick: () => { report(line); } },
              h('svg', { viewBox: '0 0 24 24', width: 13, height: 13, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', 'aria-hidden': 'true' }, h('path', { d: 'M5 21V3.5m0 1h12.5l-2.5 4 2.5 4H5' })),
            ),
      ),
    );
  }
  return rows;
}

function sourceCode(data: ListData, index: number) {
  const added = index === 0 && data.addedUnits;
  return h('code', { class: 'preview-row-text', title: added ? 'G20 · added by Run' : undefined },
    lineText(data.bytes, data.spans, index), added ? h('small', { class: 'muted' }, ' · added by Run') : null);
}
