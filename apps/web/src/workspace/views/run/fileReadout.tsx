/** @jsxImportSource preact */
import { sizeLabel, type Choose } from './UnitChoice.tsx';
import { fileZeroOf } from '../../fileZeroOf.ts';
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import { isSampleFile } from '../../samples.ts';
import { Icon } from '../../icons.ts';
import { activeJob } from '../../jobModel.ts';
import { num } from '../../status.ts';

export function FileCard({ name, result }: { name: string; result: PreviewResult }) {
  const facts = result.facts;
  const source = isSampleFile(result.bytes) ? 'Run sample' : result.cam ? 'Made with ' + result.cam : null;
  const operations = facts.operations.length;
  const tools = facts.tools.length;
  const details = [
    source,
    operations ? num(operations) + (operations === 1 ? ' operation' : ' operations') : null,
    tools ? num(tools) + (tools === 1 ? ' tool' : ' tools') : null,
  ].filter(Boolean);
  return <div class="job-source-card">{Icon('file', 30)}
    <div><strong data-preview="file-name" title={name}>{name}</strong>
      <small>{details.length ? details.join(' · ') : num(result.fileLines) + ' file lines'}</small>
    </div>
  </div>;
}

function zeroLabel(result: PreviewResult) {
  const stated = fileZeroOf({ bytes: result.bytes, preview: result })?.stated;
  const corner = stated?.corner;
  const label = corner === 'center' ? 'Centre' : corner && corner.charAt(0).toUpperCase() + corner.slice(1);
  return [label, stated?.height].filter(Boolean).join(', ') || 'Not in the file';
}

export function FileReadout({ result, advanced, choose }: { result: PreviewResult; advanced: boolean; choose?: Choose | undefined }) {
  const stock = result.facts.stock;
  const zero = zeroLabel(result);
  const machine = activeJob.value?.machine;
  return <div class="job-source-readout">
    {(stock || zero !== 'Not in the file') && <p>{Icon('file', 15)}Run read these from the file.</p>}
    <dl>
      {result.fileUnits?.choice && <><dt>Cut</dt><dd class="unit-size">
        {sizeLabel(result.fileUnits, result.fileUnits.choice)}
        {choose && <button type="button" class="small" onClick={() => choose(result.fileUnits?.choice === 'in' ? 'mm' : 'in')}>Change</button>}
      </dd></>}
      <dt>Stock</dt>
      <dd>{stock ? <span class="mono">{stock.width} × {stock.depth} × {stock.thickness} <small>mm</small></span> : 'Not in the file'}</dd>
      <dt>Zero</dt><dd>{zero}</dd>
    </dl>
    {advanced && <dl class="job-source-details">
      <dt>Lines</dt><dd>{num(result.fileLines)} · {num(result.sourceLines.length)} to send</dd>
      {stock && !result.fileUnits && <><dt>Units</dt><dd>mm</dd></>}
      {machine && <><dt>Machine</dt><dd>{machine.name}</dd></>}
    </dl>}
  </div>;
}
