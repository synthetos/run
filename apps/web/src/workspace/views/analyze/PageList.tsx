/** @jsxImportSource preact */
/** Analyze's list on the left: what to fix, the machine, then every operation, each with its state. */
import type { Finding } from '@synthetos/gcode';
import type { PreviewSummary } from '../../../gcode-worker/pipeline.ts';
import type { AdvisorRow } from '../../advisorModel.ts';
import { machineInput } from '../../advisorState.ts';
import { goToSourceLine } from '../../analysisState.ts';
import { blockedLines } from '../../blockingFindings.ts';
import { selectedMachine, toolStore } from '../../library.ts';
import { toolLabel } from '../../tools/displayName.ts';
import { plural } from './format.ts';
import { Mark, type MarkKind } from './Mark.tsx';
import { operationTitle, type Page } from './pages.ts';
import { operationMark } from './results.ts';

/** More operations than this show as numbers, so the list never needs a scroll bar. */
const NAMED = 4;

export interface PageListProps {
  readonly page: Page;
  readonly pages: readonly Page[];
  readonly rows: readonly AdvisorRow[];
  readonly blocks: readonly Finding[];
  readonly fixes: number;
  readonly summary: PreviewSummary | undefined;
  readonly problem: string | null;
  readonly onPage: (page: Page) => void;
}

interface ItemProps {
  readonly badge?: string;
  readonly colour?: number;
  readonly title: string;
  readonly text?: string | null;
  readonly mark: MarkKind | null;
  readonly current: boolean;
  readonly onPick?: (() => void) | undefined;
}

function Item({ badge, colour, title, text, mark, current, onPick }: ItemProps) {
  const content = <>
    {badge ? <span class="analyze-badge" data-colour={colour}>{badge}</span> : null}
    <span class="analyze-item-text"><strong title={title}>{title}</strong>{text ? <small title={text}>{text}</small> : null}</span>
    {mark === null ? null : <Mark kind={mark} />}
  </>;
  return <li>{onPick ? <button type="button" aria-current={current ? 'true' : undefined} onClick={onPick}>{content}</button> : <div>{content}</div>}</li>;
}

export function fileState(blocks: number, fixes: number, summary: PreviewSummary | undefined): { readonly text: string; readonly mark: MarkKind | null } {
  if (blocks > 0) return { text: `${blocks} ${blocks === 1 ? 'blocks' : 'block'} the job.`, mark: 'stop' };
  if (fixes > 0) return { text: `${fixes} to look at.`, mark: 'info' };
  if (summary === undefined || summary.blocked || summary.counts.block > 0) return { text: '', mark: null };
  return summary.counts.warn > 0 ? { text: plural(summary.counts.warn, 'warning', 'warnings'), mark: 'info' } : { text: 'File checks found nothing to fix.', mark: 'ok' };
}

function Operations({ rows, page, onPage }: Pick<PageListProps, 'rows' | 'page' | 'onPage'>) {
  const tools = toolStore.value.value;
  if (rows.length === 0) return <p>No cutting moves.</p>;
  if (rows.length > NAMED) {
    return <div class="analyze-numbers" role="group" aria-label="Operations, in cutting order">
      {rows.map((row, i) => {
        const title = operationTitle(row, tools), mark = operationMark(row);
        return <button key={i} type="button" class="small" title={title} aria-label={`${i + 1}. ${title}`} data-mark={mark ?? undefined}
          aria-current={page === `op-${i}` ? 'true' : undefined} onClick={() => onPage(`op-${i}`)}>{i + 1}</button>;
      })}
    </div>;
  }
  return <ul class="analyze-list">{rows.map((row, i) => {
    const title = operationTitle(row, tools), mark = operationMark(row), tool = toolLabel(row.operation.tool, tools);
    return <Item key={i} badge={String(i + 1)} colour={i + 1} title={title} mark={mark} current={page === `op-${i}`}
      text={[tool === title ? null : tool, mark === null ? 'Waiting' : null].filter(Boolean).join(' · ')} onPick={() => onPage(`op-${i}`)} />;
  })}</ul>;
}

function Foot({ blocks, problem }: Pick<PageListProps, 'blocks' | 'problem'>) {
  const first = blocks[0];
  if (first !== undefined) {
    return <p class="warn-text">Fix the blocked lines first ({blockedLines(blocks).length}). <button type="button" class="link" onClick={() => goToSourceLine(first.line)}>Show</button></p>;
  }
  if (problem !== null) return <p class="warn-text">{problem}</p>;
  return <p class="analyze-names">Names come from the file’s comments. Without them, one per tool.</p>;
}

export function PageList({ page, pages, rows, blocks, fixes, summary, problem, onPage }: PageListProps) {
  const machine = selectedMachine.value;
  const ready = machineInput.value.machine !== null;
  const file = fileState(blocks.length, fixes, summary);
  return <section class="analyze-card analyze-index" data-analyze="list" aria-labelledby="analyze-list-title">
    <header class="analyze-card-head">
      <div>
        <h2 id="analyze-list-title">Feeds and speeds</h2>
        <p>{ready ? 'Checked for each operation.' : 'Answer once for this machine.'}</p>
      </div>
    </header>
    <div class="analyze-card-body">
      <ul class="analyze-list">
        <Item title="What to fix" text={file.text} mark={file.mark} current={page === 'fixes'} onPick={pages.includes('fixes') ? () => onPage('fixes') : undefined} />
      </ul>
      <h3>Machine</h3>
      <ul class="analyze-list">
        <Item badge="M" title="Spindle and frame" text={ready ? `Saved with ${machine?.name ?? ''}` : 'Needed first'} mark={ready ? 'ok' : 'warn'} current={page === 'machine'} onPick={() => onPage('machine')} />
      </ul>
      <h3>Operations, in cutting order</h3>
      <Operations rows={rows} page={page} onPage={onPage} />
      <Foot blocks={blocks} problem={problem} />
      {pages.includes('details') ? <ul class="analyze-list"><Item title="Details" mark={null} current={page === 'details'} onPick={() => onPage('details')} /></ul> : null}
    </div>
  </section>;
}
