import { analysisDialect } from '../../../preview/analysisDialect.ts';
import { goToSourceLine } from '../../analysisState.ts';
import { checkNotes, noteText } from '../check/fileNotes.ts';
import { speedList } from '../../run/boardSpeed.ts';
import { zeroTooHigh, zeroTooHighText } from '../../run/zeroTooHigh.ts';
import type { SpindleRanges } from '../../spindleReadout.ts';
import { UNNAMED_TOOL } from '../../../preview/activeTool.ts';
import { pickedTool, SpindleTool } from '../check/SpindleTool.tsx';
import { missingCutter, openMissingTool, reviewed, spindleQuestion } from '../check/verdict.ts';
import { h, type ComponentChild } from 'preact';
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import { shownCounts } from '../../../preview/gcodeList.ts';
import { fileLevel } from '../../../preview/PreviewView.tsx';
import { visibleNotes } from '../../notes/notes.ts';
import { checkTime } from '../check/checkFacts.ts';
import { fileFacts } from '../../samples.ts';
import { num } from '../../status.ts';
import { jobTools } from '../../demoTools.ts';
import { toolLabel } from '../../tools/displayName.ts';
import type { JobSnapshot } from '../../jobUi.ts';
import { jobStep } from '../../jobWorkflow.ts';
import { CheckRow } from '../../ui.ts';


const fmtMm = (n: number): string => String(Math.round(n * 100) / 100);

function verdictRows(s: PreviewResult['summary'], stock: string | null, canPass: boolean, review: { board: ComponentChild; checked: boolean }): ComponentChild[] {
  const { board, checked } = review;
  const rows: ComponentChild[] = [];
  if (s.blocked) rows.push(h(CheckRow, { key: 'v', tone: 'danger', label: `Blocked: ${num(Math.max(1, s.counts.block))} ${s.counts.block === 1 ? 'finding stops' : 'findings stop'} this file`, attr: 'verdict' }));
  else if (board) rows.push(board);
  else if (canPass && stock === null && !s.counts.warn) rows.push(h(CheckRow, { key: 'v', tone: 'ok', label: checked ? 'File check passed' : 'No problems in the file', attr: 'verdict' }));
  if (stock !== null) rows.push(h(CheckRow, { key: 'stock', tone: 'warn', label: stock, attr: 'stock' }));
  return rows;
}

function boardVerdict(job: JobSnapshot | null, hash: string): ComponentChild {
  if (!job || job.hash !== hash) return null;
  if (job.phase === 'loading') return h(CheckRow, { tone: 'todo', label: 'Checking with this board…', attr: 'verdict' });
  if (job.phase !== 'blocked' && !job.report?.blocked) return null;
  if (zeroTooHigh(job.report)) return h(CheckRow, { tone: 'danger', label: zeroTooHighText(), attr: 'verdict',
    action: h('button', { type: 'button', class: 'small', 'data-action': 'check-zero', onClick: () => { jobStep.value = 'zero'; } }, 'Go to Zero') });
  const label = job.report?.blocks[0]?.message ?? job.message ?? 'The check stopped this file.';
  return h(CheckRow, { tone: 'danger', label, attr: 'verdict' });
}

interface Board {
  readonly snapshot?: import('../../jobUi.ts').JobUi['snapshot'];
  readonly job?: JobSnapshot | null;
  readonly ranges?: SpindleRanges | null;
  /** Opens the view where a tool Run does not know is put right. */
  readonly onView?: ((view: string) => void) | undefined;
}

/** The tool question of a file that names no tool, and a tool Run does not know. The first of them leads the card. */
function toolRows(result: PreviewResult, onView: Board['onView'], leads: boolean): ComponentChild[] {
  const missing = missingCutter(result);
  const question = onView ? spindleQuestion(result) : null;
  const rows: ComponentChild[] = [];
  const attr = () => leads && !rows.length ? 'verdict' : 'missing-tool';
  if (onView && question !== null) rows.push(h(SpindleTool, { key: 'tool', question, attr: attr(), onView }));
  if (missing && (question === null || pickedTool() !== null)) {
    const way = onView && missing.way
      ? { action: h('button', { type: 'button', class: 'small', 'data-action': 'missing-tool', onClick: () => openMissingTool(missing, onView) }, missing.way.label) } : {};
    rows.push(h(CheckRow, { tone: 'todo', label: missing.label, attr: attr(), ...way }));
  }
  return rows;
}

function reviewRows(result: PreviewResult, stock: string | null, { job = null, onView }: Board, canPass: boolean) {
  const board = boardVerdict(job, result.hash);
  const stopped = Boolean(board) || result.summary.blocked;
  const [first = null, ...others] = toolRows(result, onView, !stopped);
  const rows = verdictRows(result.summary, stock, canPass, { board: board || first, checked: reviewed(job, result.hash) });
  if (stopped) rows.push(first);
  rows.push(...others);
  return rows;
}

function fileRows(result: PreviewResult, board: Board, stock: string | null, changes: number) {
  // The preview can draw with a fallback dialect. Only the selected board can pass Check.
  const covered = !board.snapshot || analysisDialect(true, board.snapshot.classification?.dialectId, board.snapshot.classification?.mode === 'readOnly').note === null;
  const notes = covered ? checkNotes(result, board.snapshot) : [];
  const rows = reviewRows(result, stock, board, covered && !changes && !notes.length);
  for (const note of notes) rows.push(h('li', { key: note.kind },
    h('button', { type: 'button', class: 'link', 'data-file-note':note.kind, onClick: () => goToSourceLine(note.line) }, noteText(note))));
  return rows;
}

/** The job's checks as a compact list: icon, short label, value. Details sit behind the expander. */
export function jobChecks(result: PreviewResult, facts: ReturnType<typeof fileFacts>, stock: string | null = null, board: Board = {}): ComponentChild[] {
  const { ranges = null } = board;
  const s = result.summary;

  const counts = shownCounts(result);
  const changes = counts.change;
  const rows = fileRows(result, board, stock, changes);
  for (const f of s.blocks ?? []) rows.push(h('li', { class: 'tone-danger' }, '× ', f.line ? 'Line '+f.line+' · ' : '', f.message));
  if (s.counts.warn > 0) rows.push(h(CheckRow, { key: 'w', tone: 'warn', label: `${num(s.counts.warn)} ${s.counts.warn === 1 ? 'warning' : 'warnings'}`, attr: 'warn' }));
  if (changes > 0) rows.push(h(CheckRow, { key: 'c', tone: 'warn', label: `${num(changes)} ${changes === 1 ? 'change' : 'changes'}`, attr: 'change' }));
  const tools = facts.toolRuns.map(({tool: named, speeds}, i) => {
    const tool = named === UNNAMED_TOOL ? null : named;
    const name = toolLabel(tool,jobTools.value)?.split(' · ').slice(1).join(' · ');
    return h('div',{class:'check-tool',key:i},
      tool === null ? h('span', null, speeds.length ? 'Spindle' : 'none named') : h('span',{class:'tool-chip'},'T'+tool),
      h('span',{title:name},name),
      h('span',null,speeds.length ? speedList(speeds, ranges, ', ') : ''));
  });
  rows.push(h('li',{'data-check':'tools','aria-label':'Tools'},tools.length ? tools : 'Tools · none named'));
  return rows;
}

export function JobDetails({ result, facts, tab, travel, color }: { color?: (tool: number | null) => string; tab: string; travel: string | null; readonly result: PreviewResult; readonly facts: ReturnType<typeof fileFacts> }): ComponentChild {
  const s = result.summary;
  const b = s.bounds;
  const operations = facts.operations.length ? headingTools(result, facts.operations) : result.analysis.operations.flatMap(op => {
    const name = op.tool === UNNAMED_TOOL ? null : toolLabel(op.tool, jobTools.value);
    return name === null ? [] : [{ line: op.fromLine, name, tool: op.tool }];
  });
  return h(
    'div',
    { class: 'job-details' },
    tab === 'Details'
      ? null
      : operations.length === 0 ? h('p', { class: 'fine' }, 'This file names no operations.') : h(
        'section',
        null,
        h('h3', null, 'Operations'),
        h('ol', { class: 'job-ops' }, operations.map((op, i) => h('li', { key: String(op.line) }, h('span', { class: 'op-swatch', style:{background:color?.(op.tool)}, 'aria-hidden': 'true' }, String(i + 1)), h('span', { class: 'name' }, op.name, h('small', null, `from line ${num(op.line)}`))))),
      ),
    tab !== 'Operations' && h(
      'section',
      null,
      h(
        'dl',
        { class: 'job-facts', 'data-preview': 'summary-detail' },
        h('dt', null, 'Findings'),
        h('dd', null, `${num(s.counts.block)} block, ${num(s.counts.warn)} warn, ${num(s.counts.change)} change, ${num(s.counts.info)} info`),
        h('dt', null, 'Lines'),
        h('dd', { 'data-check': 'lines' }, num(result.fileLines)+' · '+num(result.sourceLines.length)+' to send'),
        result.routineLines ? [h('dt',null,'Clean-up by Run'),h('dd',{'data-check':'routine'},num(result.routineLines)+' lines')] : null,
        b && ['X','Y','Z'].map((axis,i) => [
          h('dt',null,axis+' path'),
          h('dd',null,fmtMm(b.min[i]!)+' to '+fmtMm(b.max[i]!)+' mm'+(i ? '' : ', bit centre')),
        ]),
        h('dt',null,'Cutting'),h('dd',null,fmtMm(s.stats.feedMm/1000)+' m'),
        h('dt',null,'Rapids'),h('dd',null,fmtMm(s.stats.rapidMm/1000)+' m'),
        h('dt',null,'Assumes'),h('dd',null,'G54, mm, absolute'),
        h('dt',null,'Notes'),h('dd',null,num(visibleNotes().length)+', in the Notes tab'),
        h('dt',null,'Travel'),h('dd',null,travel ?? 'Checked once the board is connected and homed.'),
        h('dt',null,'Time'),h('dd',null,checkTime(result)),
      ),
      fileLevel(s.fileLevel),
    ),
  );
}

// Match a comment to its first cut, including repeat visits by the same tool.
function headingTools(result: PreviewResult, headings: ReturnType<typeof fileFacts>['operations']) {
  const spans = result.analysis.operations.flatMap(op =>
    op.spans.map(({fromLine}) => ({fromLine, tool:op.tool}))).sort((a,b) => a.fromLine-b.fromLine);
  let cursor = 0;
  return headings.map((heading, i) => {
    while (cursor < spans.length && spans[cursor]!.fromLine < heading.line) cursor++;
    const first = spans[cursor];
    const tool = first && first.fromLine < (headings[i+1]?.line ?? Infinity) ? first.tool : null;
    return { ...heading, tool };
  });
}
