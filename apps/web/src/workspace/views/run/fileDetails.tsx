import { h, type ComponentChild } from 'preact';
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import { routineChanges, shownCounts } from '../../../preview/gcodeList.ts';
import { fileLevel } from '../../../preview/PreviewView.tsx';
import { Icon } from '../../icons.ts';
import { fileFacts } from '../../samples.ts';
import { num } from '../../status.ts';
import { toolStore } from '../../library.ts';
import { toolLabel } from '../../tools/displayName.ts';
import { CheckRow } from '../../ui.ts';


const fmtMm = (n: number): string => String(Math.round(n * 100) / 100);

function verdictRows(s: PreviewResult['summary'], stock: string | null): ComponentChild[] {
  const rows: ComponentChild[] = [];
  if (s.blocked) rows.push(h(CheckRow, { key: 'v', tone: 'danger', label: `Blocked: ${num(Math.max(1, s.counts.block))} ${s.counts.block === 1 ? 'finding stops' : 'findings stop'} this file`, attr: 'verdict' }));
  else if (stock === null) rows.push(h(CheckRow, { key: 'v', tone: 'ok', label: 'No blocking findings', attr: 'verdict' }));
  if (stock !== null) rows.push(h(CheckRow, { key: 'stock', tone: 'warn', label: stock, attr: 'stock' }));
  return rows;
}

/** The job's checks as a compact list: icon, short label, value. Details sit behind the expander. */
export function jobChecks(result: PreviewResult, facts: ReturnType<typeof fileFacts>, stock: string | null = null): ComponentChild[] {
  const s = result.summary;
  const b = s.bounds;
  const routine = routineChanges(result);
  const counts = shownCounts(result);
  const changes = counts.change;
  const rows = verdictRows(s, stock);
  if (s.counts.warn > 0) rows.push(h(CheckRow, { key: 'w', tone: 'warn', label: `${num(s.counts.warn)} ${s.counts.warn === 1 ? 'warning' : 'warnings'}`, attr: 'warn' }));
  if (changes > 0) rows.push(h(CheckRow, { key: 'c', tone: 'warn', label: `${num(changes)} ${changes === 1 ? 'change' : 'changes'}`, attr: 'change' }));
  if (result.routineLines > 0) {
    const parts = [routine.comments > 0 ? 'comments removed' : null, routine.renumbered > 0 ? 'line numbers' : null, routine.empty > 0 ? 'empty lines' : null].filter((x): x is string => x !== null);
    rows.push(h('li', { key: 'n', class: 'check-row tone-info', 'data-check': 'routine', title: `Run's routine clean-up, not listed line by line: ${parts.join(', ')}` }, h('span', { class: 'check-icon' }, Icon('lines', 15)), h('span', { class: 'check-label' }, 'Clean-up by Run'), h('strong', { class: 'check-value' }, `${num(result.routineLines)} ${result.routineLines === 1 ? 'line' : 'lines'}`)));
  }
  rows.push(h(CheckRow, { key: 'e', tone: 'info', icon: 'ruler', label: 'Extent', value: b === null ? 'nothing drawn' : `${fmtMm(b.max[0] - b.min[0])} × ${fmtMm(b.max[1] - b.min[1])} × ${fmtMm(b.max[2] - b.min[2])} mm`, attr: 'extent' }));
  rows.push(h(CheckRow, { key: 'l', tone: 'info', icon: 'lines', label: 'Lines with commands', value: num(result.sourceLines.length), attr: 'lines' }));
  const tools = facts.toolRuns.map(({ tool, speeds }) => {
    const name = tool === null ? 'none named' : `T${tool}`;
    return speeds.length ? `${name} · ${speeds.map(x => num(x)).join(', ')} rpm` : name;
  });
  rows.push(h(CheckRow, { key: 't', tone: 'info', icon: 'tools', label: 'Tools', value: tools.join('\n') || 'none named', attr: 'tools' }));
  return rows;
}

export function JobDetails({ result, facts }: { readonly result: PreviewResult; readonly facts: ReturnType<typeof fileFacts> }): ComponentChild {
  const s = result.summary;
  const b = s.bounds;
  const operations = facts.operations.length ? facts.operations : result.analysis.operations.flatMap(op => {
    const name = toolLabel(op.tool, toolStore.value.value);
    return name === null ? [] : [{ line: op.fromLine, name }];
  });
  return h(
    'div',
    { class: 'job-details' },
    operations.length === 0
      ? null
      : h(
        'section',
        null,
        h('h3', null, 'Operations'),
        h('ol', { class: 'job-ops' }, operations.slice(0, 8).map((op, i) => h('li', { key: String(op.line) }, h('span', { class: `op-swatch op-${i < 3 ? i + 1 : 4}`, 'aria-hidden': 'true' }, String(i + 1)), h('span', { class: 'name' }, op.name, h('small', null, `from line ${num(op.line)}`))))),
      ),
    h(
      'section',
      null,
      h('h3', null, 'The check'),
      h(
        'dl',
        { class: 'job-facts', 'data-preview': 'summary-detail' },
        h('dt', null, 'Findings'),
        h('dd', null, `${num(s.counts.block)} block, ${num(s.counts.warn)} warn, ${num(s.counts.change)} change, ${num(s.counts.info)} info`),
        h('dt', null, 'Lines'),
        h('dd', null, `${num(result.fileLines)} in the file, ${num(result.sourceLines.length)} to send`),
        h('dt', null, 'Extent'),
        h('dd', null, b === null ? 'nothing drawn' : `X ${fmtMm(b.min[0])} to ${fmtMm(b.max[0])}, Y ${fmtMm(b.min[1])} to ${fmtMm(b.max[1])}, Z ${fmtMm(b.min[2])} to ${fmtMm(b.max[2])} mm`),
        h('dt', null, 'Distance'),
        h('dd', null, `${fmtMm(s.stats.feedMm)} mm cutting, ${fmtMm(s.stats.rapidMm)} mm traverse, ${num(s.stats.arcs)} arcs`),
        h('dt', null, 'Envelope'),
        h('dd', null, 'From the board’s travel settings, once a board is connected.'),
        h('dt', null, 'Start'),
        h('dd', null, 'Assumed machine at 0, 0, 0 in G54 with zero offsets, G21 G90 G17.'),
        h('dt', null, 'Time'),
        h('dd', null, 'Available after checking with the connected board.'),
      ),
      fileLevel(s.fileLevel),
    ),
  );
}
