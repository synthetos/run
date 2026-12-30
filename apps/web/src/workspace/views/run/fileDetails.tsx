import { h, type ComponentChild } from 'preact';
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import { shownCounts } from '../../../preview/gcodeList.ts';
import { fileLevel } from '../../../preview/PreviewView.tsx';
import { visibleNotes } from '../../notes/notes.ts';
import { checkTime } from '../check/checkFacts.ts';
import { fileFacts } from '../../samples.ts';
import { num } from '../../status.ts';
import { toolStore } from '../../library.ts';
import { toolLabel } from '../../tools/displayName.ts';
import { CheckRow } from '../../ui.ts';


const fmtMm = (n: number): string => String(Math.round(n * 100) / 100);

function verdictRows(s: PreviewResult['summary'], stock: string | null): ComponentChild[] {
  const rows: ComponentChild[] = [];
  if (s.blocked) rows.push(h(CheckRow, { key: 'v', tone: 'danger', label: `Blocked: ${num(Math.max(1, s.counts.block))} ${s.counts.block === 1 ? 'finding stops' : 'findings stop'} this file`, attr: 'verdict' }));
  else if (stock === null && !s.counts.warn) rows.push(h(CheckRow, { key: 'v', tone: 'ok', label: 'No problems found', attr: 'verdict' }));
  if (stock !== null) rows.push(h(CheckRow, { key: 'stock', tone: 'warn', label: stock, attr: 'stock' }));
  return rows;
}

/** The job's checks as a compact list: icon, short label, value. Details sit behind the expander. */
export function jobChecks(result: PreviewResult, facts: ReturnType<typeof fileFacts>, stock: string | null = null): ComponentChild[] {
  const s = result.summary;

  const counts = shownCounts(result);
  const changes = counts.change;
  const rows = verdictRows(s, stock);
  if (changes && !s.blocked && !stock && !s.counts.warn) rows.length = 0;
  for (const f of s.blocks ?? []) rows.push(h('li', { class: 'tone-danger' }, '× ', f.line ? 'Line '+f.line+' · ' : '', f.message));
  if (s.counts.warn > 0) rows.push(h(CheckRow, { key: 'w', tone: 'warn', label: `${num(s.counts.warn)} ${s.counts.warn === 1 ? 'warning' : 'warnings'}`, attr: 'warn' }));
  if (changes > 0) rows.push(h(CheckRow, { key: 'c', tone: 'warn', label: `${num(changes)} ${changes === 1 ? 'change' : 'changes'}`, attr: 'change' }));
  const tools = facts.toolRuns.map(({tool, speeds}, i) => {
    const name = toolLabel(tool,toolStore.value.value)?.split(' · ').slice(1).join(' · ');
    return h('div',{class:'check-tool',key:i},
      tool === null ? 'none named' : h('span',{class:'tool-chip'},'T'+tool),
      h('span',{title:name},name),
      h('span',null,speeds.length ? speeds.map(x=>num(x)).join(', ')+' rpm' : ''));
  });
  rows.push(h('li',{'data-check':'tools','aria-label':'Tools'},tools.length ? tools : 'Tools · none named'));
  return rows;
}

export function JobDetails({ result, facts, tab, travel, color }: { color?: (tool: number | null) => string; tab: string; travel: string | null; readonly result: PreviewResult; readonly facts: ReturnType<typeof fileFacts> }): ComponentChild {
  const s = result.summary;
  const b = s.bounds;
  const operations = facts.operations.length ? headingTools(result, facts.operations) : result.analysis.operations.flatMap(op => {
    const name = toolLabel(op.tool, toolStore.value.value);
    return name === null ? [] : [{ line: op.fromLine, name, tool: op.tool }];
  });
  return h(
    'div',
    { class: 'job-details' },
    tab === 'Details' || operations.length === 0
      ? null
      : h(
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
