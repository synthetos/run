/** @jsxImportSource preact */
import type { OperationDepth } from '../../../gcode-worker/fileFacts.ts';
import { datumPoint, fixtureTop, type Job } from '../../jobModel.ts';
import { bedIsPlaceholder } from '../../machineBeds.ts';

export function depthBands(cuts: readonly OperationDepth[]) {
  if (cuts.length <= 6) return cuts;
  const tools = new Map<number | null, OperationDepth>();
  for (const cut of cuts) {
    if (cut.z < (tools.get(cut.tool)?.z ?? Infinity)) tools.set(cut.tool, cut);
  }
  return [...tools.values()];
}

const mm = (n: number) => Number(n.toFixed(2));
function dimension(x: number, start: number, height: number) {
  const arrow = Math.min(4,height/2);
  return <path stroke="currentColor" fill="none" d={`M${x} ${start}v${height}m-3 -${arrow}l3 ${arrow} 3 -${arrow}M${x-3} ${start+arrow}l3 -${arrow} 3 ${arrow}`}/>;
}

export function SideView({ job, cuts, zeroZ, color }: { color?: (tool: number | null) => string; job: Job; cuts: readonly OperationDepth[]; zeroZ?: number }) {
  if (!cuts.length) return null;
  const stock = job.setup.stock.thickness;
  const top = fixtureTop(job) + stock;
  const { bed } = job.setup;
  // The board's zero says how deep the cut is only over a bed whose height was measured.
  const shift = top - (zeroZ === undefined || bedIsPlaceholder(bed) ? datumPoint(job).z : zeroZ - bed.toMachine.z);
  const bands = depthBands(cuts);
  const depths = bands.map(c => Math.max(0, shift-c.z));
  const deepest = depths.reduce((a,b) => Math.max(a,b),0);
  const k = Math.min(6, 39/stock);
  const y = 18+stock*k;
  const h = Math.min(deepest*k, y);
  const step = 138/depths.length;
  return <svg class="check-side" viewBox="0 0 320 78" role="img" aria-label={'Side view, depth to scale. '+mm(deepest)+' mm'}>
    <text y="11">Side view, depth to scale</text>
    <rect width="270" y="18" height={stock*k} fill="var(--stock-fill)"/>
    <rect width="270" y={y} height="18" fill="var(--muted)" opacity=".16"/>
    <path d={'M0 18H270M0 '+y+'H270'} stroke="var(--tan)" stroke-width="1.6"/>
    {depths.map((depth,i) => {
      const x = 5+step*(i+.22);
      return <path key={i} d={`M${x} 17v${1+Math.min(depth*k,y)}h${step*.56}V17`} fill="var(--sheet)" stroke={color?.(bands[i]!.tool) ?? 'var(--carve-cut)'} stroke-width="2"/>;
    })}
    {dimension(151,18,h)}
    <text x="160" y={Math.max(30,18+h/2+4)} class="depth">{mm(deepest)} mm</text>
    {mm(deepest-stock)>0 && <text class="below" x="161" y={y+14}>{mm(deepest-stock)} mm below the stock</text>}
    {dimension(278,18,stock*k)}
    <text class="thickness" x="284" y={Math.max(28,22+stock*k/2)}>{mm(stock)}</text>
    <text x="284" y={y+14}>Bed</text>
  </svg>;
}
