/**
 * The G-code list (ROADMAP TB-03): virtualised, so a million-line file
 * renders only the rows in view (measured from the panel, not a fixed
 * height). Each row shows a breakpoint gutter, the file line, its safety
 * verdict and, for rows in view, the worst finding's message, fetched from
 * the worker for the visible range only.
 *
 * - Routine renumbering (Run replaces each N word with its own line
 *   number) gets no row: the Job card counts it once (gcodeList.ts).
 * - Go to line, and Follow: on by default it keeps the executing line in
 *   view; scrolling by hand turns it off and "Jump to current" turns it on.
 * - Breakpoints are kept per file in this browser and take effect when
 *   running jobs arrives. They never gate Pause or Stop job.
 */
import { h, type ComponentChild } from 'preact';
import { uiLevel } from '../workspace/jobWorkflow.ts';
import { MANUAL_SCROLL_KEYS } from './gcodeList.ts';
import { listRows } from './lineRows.ts';
import { lineTools } from './LineTools.ts';
import { useLineWindow, type LineListProps } from './useLineWindow.ts';

export { listRows, worstByLine, VERDICT_WORD, type ListData, type RowOptions } from './lineRows.ts';
export { LIST_HEIGHT, ROW_HEIGHT, type LineListProps } from './useLineWindow.ts';

export function LineList(props: LineListProps): ComponentChild {
  const { data, highlightLine, onReportLine } = props;
  const {
    count, box, explained, setExplained, setScrollTop, worst, dispatch, win, bpSet,
    onToggle, manual, jumpBack, executingLine, tools,
  } = useLineWindow(props);

  return h(
    'div',
    { class: 'gcode-list', 'data-gcode': 'panel' },
    lineTools(tools),
    explained === null || !worst.has(explained) ? null : h('div', { class: 'gcode-finding-detail', 'data-gcode': 'finding-detail', tabIndex: 0, role: 'region', 'aria-label': `Finding for line ${explained}` },
      h('strong', null, `Line ${explained}: `), worst.get(explained)?.message,
      uiLevel.value.value === 'advanced' ? h('small', null, worst.get(explained)?.rule === 'mid-file-program-end' ? ' H35' : ` ${worst.get(explained)?.rule}`) : null),
    h(
      'div',
      { class: 'gcode-scroll' },
      h(
        'div',
        {
          ref: box,
          class: 'preview-list',
          tabIndex: 0,
          role: 'list',
          'aria-label': `G-code lines (${count.toLocaleString('en-US')})`,
          'data-preview': 'list',
          onScroll: (e: Event) => { setScrollTop((e.currentTarget as HTMLDivElement).scrollTop); },
          onWheel: manual,
          onTouchMove: manual,
          onPointerDown: (e: PointerEvent) => {
            // A press on the scrollbar (outside the rows' box) drags the list by hand.
            const el = e.currentTarget as HTMLDivElement;
            if (e.target === el && (e.offsetX >= el.clientWidth || e.offsetY >= el.clientHeight)) manual();
          },
          onKeyDown: (e: KeyboardEvent) => { if (e.target === e.currentTarget && MANUAL_SCROLL_KEYS.has(e.key)) manual(); },
        },
        h(
          'div',
          { class: 'preview-list-space', style: { height: `${String(win.totalHeight)}px` } },
          h('div', { class: 'preview-list-rows', style: { transform: `translateY(${String(win.offsetTop)}px)` } }, listRows(data, win, highlightLine, { worst, breakpoints: bpSet, executing: executingLine, onToggleBreakpoint: onToggle, onExplain: setExplained, ...(onReportLine === undefined ? {} : { onReportLine }) })),
        ),
      ),
      jumpBack ? h('button', { type: 'button', class: 'gcode-jump-current', 'data-gcode': 'jump-to-current', onClick: () => { dispatch({ kind: 'jump-to-current' }); } }, `Jump to current · line ${String(executingLine)}`) : null,
    ),
  );
}
