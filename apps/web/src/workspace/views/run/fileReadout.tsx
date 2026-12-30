/** @jsxImportSource preact */
import { headerHints } from '../../fileZero.ts';
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import { SAMPLES } from '../../samples.ts';
import { Icon } from '../../icons.ts';
import { activeJob } from '../../jobModel.ts';
import { num } from '../../status.ts';

const samples = SAMPLES.map(s => s.text());
function isSample(bytes: Uint8Array): boolean {
  return samples.some(text => bytes.length === text.length && new TextDecoder().decode(bytes) === text);
}

export function FileCard({ name, result }: { name: string; result: PreviewResult }) {
  const facts = result.facts;
  const source = isSample(result.bytes) ? 'Run sample' : result.cam ? 'Made with ' + result.cam : null;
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

function zeroLabel(bytes: Uint8Array) {
  const header = new TextDecoder().decode(bytes.subarray(0, 8192));
  if (header.includes('(Units mm. Work zero: stock front-left corner, top.)')) return 'Front-left, top';
  const { corner, height } = headerHints(header);
  if (!corner || !height) return 'Not in the file';
  return (corner === 'center' ? 'Centre' : corner.charAt(0).toUpperCase() + corner.slice(1)) + ', ' + height;
}

export function FileReadout({ result, advanced }: { result: PreviewResult; advanced: boolean }) {
  const stock = result.facts.stock;
  const machine = activeJob.value?.machine;
  return <div class="job-source-readout">
    <p>{Icon('file', 15)}Run read these from the file.</p>
    <dl>
      <dt>Stock</dt>
      <dd>{stock ? <span class="mono">{stock.width} × {stock.depth} × {stock.thickness} <small>mm</small></span> : 'Not in the file'}</dd>
      <dt>Zero</dt><dd>{zeroLabel(result.bytes)}</dd>
    </dl>
    {advanced && <dl class="job-source-details">
      <dt>Lines</dt><dd>{num(result.fileLines)} · {num(result.sourceLines.length)} to send</dd>
      {stock && <><dt>Units</dt><dd>mm</dd></>}
      {machine && <><dt>Machine</dt><dd>{machine.name}</dd></>}
    </dl>}
  </div>;
}
