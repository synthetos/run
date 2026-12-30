/** @jsxImportSource preact */
/**
 * Analyze's list and its one open card. A new file starts on what it needs first; after that only the user changes
 * the card, so an answer never moves the page.
 */
import type { ComponentChild } from 'preact';
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Finding } from '@synthetos/gcode';
import type { MotionView } from '../../analysisState.ts';
import { advisorOperations, advisorRows, advisorStock, machineInput, operationAnswers } from '../../advisorState.ts';
import { toolStore } from '../../library.ts';
import type { useAnalysis } from '../useAnalysis.ts';
import { DetailsCard } from './DetailsCard.tsx';
import { fixesFor } from './findings.ts';
import { FixList } from './FixList.tsx';
import { MachineCard } from './MachineCard.tsx';
import { OperationCard } from './OperationCard.tsx';
import { PageList } from './PageList.tsx';
import { operationTitle, pageOrder, startPage, type Page, type PageInputs } from './pages.ts';

export interface PagesProps {
  readonly analysis: ReturnType<typeof useAnalysis>;
  readonly view: MotionView;
  readonly onJob?: (() => void) | undefined;
}

function pageInputs(blocks: readonly Finding[], fixes: number, advanced: boolean): PageInputs {
  const known = toolStore.value.value.map((t) => String(t.number));
  return {
    blocked: blocks.length > 0, fixes: fixes > 0, advanced, machineReady: machineInput.value.machine !== null,
    needsTool: advisorRows.value.map(({ operation }) => operation.tool === null && !known.includes(operationAnswers(operation)['tool'] ?? '')),
  };
}

/** The open card, kept until the user picks another or a new file opens. Reading the same file again keeps it. */
function usePage(inputs: PageInputs, file: unknown) {
  const [picked, pick] = useState<{ file: unknown; page: Page } | null>(null);
  const start = useMemo<Page>(() => startPage(inputs), [file]);
  const pages = pageOrder(inputs);
  const wanted = picked !== null && picked.file === file ? picked.page : start;
  return { pages, page: pages.includes(wanted) ? wanted : 'machine' as const, open: (page: Page) => pick({ file, page }) };
}

function Footer({ page, pages, onStep, onJob }: { readonly page: Page; readonly pages: readonly Page[]; readonly onStep: (page: Page) => void; readonly onJob?: (() => void) | undefined }) {
  const at = pages.indexOf(page);
  const before = pages[at - 1], after = pages[at + 1];
  const row = after?.startsWith('op-') ? advisorRows.value[Number(after.slice(3))] : undefined;
  const title = row === undefined ? after === 'details' ? 'Details' : 'Spindle and frame' : operationTitle(row, toolStore.value.value);
  const next = page === 'machine' && row !== undefined ? 'Check the operations' : `Next: ${title}`;
  return <>
    {before === undefined || page === 'machine' ? null : <button type="button" class="small" data-action="analyze-previous" onClick={() => onStep(before)}>Previous</button>}
    {after !== undefined ? <button type="button" class="primary" data-action="analyze-next" title={next} onClick={() => onStep(after)}><span>{next}</span></button>
      : onJob ? <button type="button" class="primary" data-action="analyze-done" onClick={onJob}>Back to Job</button> : null}
  </>;
}

export function Pages({ analysis, view, onJob }: PagesProps) {
  const { file, advanced, estimate, blocks, cam } = analysis;
  const rows = advisorRows.value;
  const fixes = fixesFor(view.report, cam, estimate).length;
  const { page, pages, open } = usePage(pageInputs(blocks, fixes, advanced), analysis.fileKey);
  const card = useRef<HTMLDivElement>(null);
  const stepped = useRef(false);
  // The footer's button leaves with its card: move the keyboard to the new one. On a phone this also scrolls to it.
  useLayoutEffect(() => {
    if (stepped.current) card.current?.querySelector<HTMLElement>('.analyze-card')?.focus();
    stepped.current = false;
  }, [page]);
  const step = (next: Page): void => { stepped.current = true; open(next); };
  const pickFromList = (next: Page): void => {
    open(next);
    requestAnimationFrame(() => card.current?.scrollIntoView({ block: 'nearest' }));
  };
  const footer = <Footer page={page} pages={pages} onStep={step} onJob={onJob} />;
  const at = page.startsWith('op-') ? Number(page.slice(3)) : -1;
  const row = rows[at];
  const content = (): ComponentChild => {
    if (analysis.refreshing && (page === 'fixes' || page === 'details')) return null;
    if (page === 'fixes') return <FixList blocks={blocks} report={view.report} cam={cam} estimate={estimate} advanced={advanced} footer={footer} />;
    if (page === 'details') return <DetailsCard view={view} motion={file?.preview?.motionCoverage} footer={footer} />;
    if (row === undefined) return <MachineCard footer={footer} />;
    return <OperationCard key={page} refreshing={analysis.refreshing} row={row} number={at + 1} material={advisorStock.value?.name ?? null} advanced={advanced} footer={footer} onMachine={() => step('machine')} />;
  };
  return <div class="analyze-columns">
    {analysis.refreshing ? <div key="reading" /> : <PageList page={page} pages={pages} rows={rows} blocks={blocks} fixes={fixes} summary={file?.preview?.summary} problem={advisorOperations.value.problem} onPage={pickFromList} />}
    <div ref={card} class="analyze-open">{content()}</div>
  </div>;
}
