/** @jsxImportSource preact */
import { ReadoutField } from '../fields/ReadoutField.tsx';
import type { Job } from '../../jobModel.ts';
import type { placementCut } from '../placementCut.ts';
import { executionLock } from '../../fileBridge.ts';
import type { FileStock } from '../../../gcode-worker/fileStock.ts';

type Stock = Job['setup']['stock'];
type Axis = 'width' | 'depth' | 'diameter' | 'thickness';
interface Props {
  job: Job;
  compact: boolean;
  stated: FileStock | undefined;
  placement: ReturnType<typeof placementCut>;
  save: (patch: Partial<Stock>) => void;
}

function size(p: Props) {
  const round = p.job.setup.stock.shape === 'round';
  const w = round ? p.job.setup.stock.diameter ?? p.job.setup.stock.width : p.job.setup.stock.width;
  const d = round ? w : p.job.setup.stock.depth;
  const k = Math.min(200 / w, 140 / d, 1) * (p.compact ? 0.8 : 1);
  return { round, k, width: k * w, depth: k * d, thick: Math.min(24, Math.max(4, k * p.job.setup.stock.thickness)) };
}

function dimension(axis: Axis, path: string) {
  return <g data-dimension={axis} onClick={e => {
    e.currentTarget.closest('.stock-plan')?.querySelector<HTMLInputElement>(`[data-well="${axis}"] input`)?.focus();
  }}>
    <path d={path} stroke-width="12" stroke="transparent" fill="none"/>
    <path class="stock-line" d={path} stroke="currentColor" fill="none" stroke-width="1.2"/>
  </g>;
}

function well(p: Props, axis: Axis, left: number, top: number) {
  const value = p.job.setup.stock[axis] ?? p.job.setup.stock.width;
  const label = axis.charAt(0).toUpperCase() + axis.slice(1);
  const thick = axis === 'thickness';
  return <div data-well={axis} key={axis}>
    <ReadoutField label={label} value={value} unit="mm" size="drawing" top={top} left={left} width={86}
      changed={axis !== 'diameter' && !!p.stated && value !== p.stated[axis]}
      save={n => p.save({ [axis]: n })} step={thick ? 0.05 : 0.5} min={thick ? 0.1 : 0}
      max={10000} positive disabled={executionLock.value !== null} error="Enter a valid positive number."/>
  </div>;
}

export function cutBox(p: Props) {
  const { cut, pathZero: zero, margins } = p.placement;
  if (!cut || !margins) return null;
  const radius = margins.radius ?? 0;
  const { stock, bed } = p.job.setup;
  const { width, depth, k } = size(p);
  const x = (cut.minX - radius + zero.x - bed.toMachine.x - stock.position.x) * k;
  const y = (cut.maxY + radius + zero.y - bed.toMachine.y - stock.position.y) * k;
  const w = cut.maxX - cut.minX + radius * 2;
  const d = cut.maxY - cut.minY + radius * 2;
  return { x: 8 + width / 2 + x, y: 8 + depth / 2 - y, w: w * k, d: d * k,
    label: Math.round(w * 10) / 10 + ' × ' + Math.round(d * 10) / 10 };
}

function cutCaption(compact: boolean, cut: ReturnType<typeof cutBox>) {
  return !compact && cut ? null : <text class="stock-caption" x="18" y="28">{cut ? 'Cut ' + cut.label : 'Top'}</text>;
}

export function StockPlan(p: Props) {
  const { round, width: w, depth: d, thick } = size(p);
  const wide = round ? 'diameter' : 'width';
  const x = w + 24, y = d + 36;
  const cut = cutBox(p);
  return <div class="stock-plan" data-compact={p.compact}>
    <svg data-stock-plan="" width="320" height={p.compact ? 174 : 254} aria-hidden="true">
      {round ? <circle class="blank" cx={8+w/2} cy={8+d/2} r={w/2}/> : <rect class="blank" x="8" y="8" width={w} height={d}/>}
      {cut && <rect x={cut.x} y={cut.y} width={cut.w} height={cut.d} fill="none" stroke="var(--carve-cut)" stroke-width="1.5" stroke-dasharray="5 3"/>}
      {cutCaption(p.compact, cut)}
      {dimension(wide, `M8 ${d+12}V${y+6}M${w+8} ${d+12}V${y+6}M8 ${y}h${w}M15 ${y-3}l-7 3 7 3M${w+1} ${y-3}l7 3 -7 3`)}
      {!round && dimension('depth', `M${x-12} 8h20M${x-12} ${d+8}h20M${x} 8v${d}M${x-3} 15l3 -7 3 7M${x-3} ${d+1}l3 7 3 -7`)}
      {!p.compact && <>
        <text x="8" y="214">Front</text>
        <rect class="blank" x="8" y="222" width={w} height={thick}/>
        {dimension('thickness', `M${x} 206v16l-3 -7m3 7l3 -7M${x} ${222+thick}v16m-3 -9l3 -7 3 7`)}
      </>}
    </svg>
    {!p.compact && cut && <button type="button" class="stock-top" aria-label={'Top · Cut ' + cut.label + ' mm'}
      onClick={event => event.currentTarget.focus()}>Top<span>Cut {cut.label} mm</span></button>}
    {well(p, wide, p.compact ? 42 : 63, p.compact ? 122 : d + 10)}
    {!round && well(p, 'depth', p.compact ? 196 : 234, Math.max(0, 8 + d/2 - 26))}
    {well(p, 'thickness', p.compact ? 196 : 234, p.compact ? 122 : 196 + thick/2)}
  </div>;
}
