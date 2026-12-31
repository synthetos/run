/** @jsxImportSource preact */
/** Analyze's list on the left: what to fix, the machine, then every operation, each with its state. */
import type { Finding } from '@synthetos/gcode';
import type { PreviewSummary } from '../../../gcode-worker/pipeline.ts';
import type { AdvisorRow } from '../../advisorModel.ts';
import { machineInput } from '../../advisorState.ts';
import { goToSourceLine } from '../../analysisState.ts';
import { blockedLines } from '../../blockingFindings.ts';
import { jobTools } from '../../demoTools.ts';
import { selectedMachine } from '../../library.ts';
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

function fileState(blocked: number, fixes: number, summary: PreviewSummary | undefined): { readonly text: string; readonly mark: MarkKind | null } {
  if (blocked > 0) return { text: `${blocked} ${blocked === 1 ? 'line stops' : 'lines stop'} the job.`, mark: 'stop' };
  if (fixes > 0) return { text: `${fixes} to look at.`, mark: 'info' };
  if (summary === undefined || summary.blocked || summary.counts.block > 0) return { text: '', mark: null };
  return summary.counts.warn > 0 ? { text: plural(summary.counts.warn, 'warning', 'warnings'), mark: 'info' } : { text: 'Nothing to fix in the file', mark: 'ok' };
}

function Operations({ rows, page, onPage }: Pick<PageListProps, 'rows' | 'page' | 'onPage'>) {
  const tools = jobTools.value;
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
      text={[mark === null ? 'Needs answers' : null, tool === title ? null : tool].filter(Boolean).join(' · ')} onPick={() => onPage(`op-${i}`)} />;
  })}</ul>;
}

/** What the report calls an operation the file does not name (packages/advisor analysis/operations.ts). */
const UNNAMED = /^(Tool \d+|After the tool change|Whole file)$/;

function Foot({ rows, blocks, problem }: Pick<PageListProps, 'rows' | 'blocks' | 'problem'>) {
  const first = blocks[0];
  if (first !== undefined) {
    return <p class="warn-text">Fix the blocked lines first ({blockedLines(blocks).length}). <button type="button" class="link" onClick={() => goToSourceLine(first.line)}>Show</button></p>;
  }
  if (problem !== null) return <p class="warn-text">{problem}</p>;
  if (rows.length === 0 || !rows.every(({ operation }) => UNNAMED.test(operation.name))) return null;
  return <p class="analyze-names">No names in the file, so one per tool.</p>;
}

export function PageList({ page, pages, rows, blocks, fixes, summary, problem, onPage }: PageListProps) {
  const machine = selectedMachine.value;
  const ready = machineInput.value.machine !== null;
  const file = fileState(blockedLines(blocks).length, fixes, summary);
  return <section class="analyze-card analyze-index" data-analyze="list" aria-labelledby="analyze-list-title">
    <header class="analyze-card-head">
      <div>
        <h2 id="analyze-list-title">Feeds and speeds</h2>
        <p>{ready ? 'Checked for each operation.' : 'Answer once for this machine.'}</p>
      </div>
    </header>
    <div class="analyze-card-body">
      <ul class="analyze-list">
        <Item title="What to fix" text={file.text} mark={file.mark === 'ok' && rows.some(row => operationMark(row) === null) ? null : file.mark} current={page === 'fixes'} onPick={pages.includes('fixes') ? () => onPage('fixes') : undefined} />
      </ul>
      <h3>Machine</h3>
      <ul class="analyze-list">
        <Item badge="M" title="Spindle and frame" text={ready ? `Saved with ${machine?.name ?? ''}` : 'Needed first'} mark={ready ? 'ok' : 'warn'} current={page === 'machine'} onPick={() => onPage('machine')} />
      </ul>
      <h3>Operations, in cutting order</h3>
      <Operations rows={rows} page={page} onPage={onPage} />
      <Foot rows={rows} blocks={blocks} problem={problem} />
      {pages.includes('details') ? <ul class="analyze-list"><Item title="Details" mark={null} current={page === 'details'} onPick={() => onPage('details')} /></ul> : null}
    </div>
  </section>;
}
