/** @jsxImportSource preact */
import { datumPoint, stockFootprint, type Job } from '../../jobModel.ts';
import type { Margins } from '../../placeMargins.ts';
import type { StockCorner } from '@synthetos/library';

interface Props {
  job: Job;
  margins: Margins | null;
  compact: boolean;
  machine: boolean;
  pick: (corner: StockCorner) => void;
}
const points = ['back-left', 'back-right', 'center', 'front-left', 'front-right'] as const;
const mm = (n: number) => (Math.abs(n) < 0.05 ? 0 : n).toFixed(1).replace('-', '−');

function edge(n: number, x: number, y: number) {
  return <text class="edge" data-past={n < -0.05} x={x} y={y}>{mm(n)}</text>;
}

function target(x: number, y: number) {
  return <g transform={'translate('+x+' '+y+')'} pointer-events="none" data-zero-target="">
    <circle r="9" fill="var(--blue-wash)" stroke="var(--blue)" stroke-width="2.2"/>
    <path d="M0 -14v5M0 9v5M-14 0h5M9 0h5" stroke="var(--blue)" stroke-width="2"/>
    <circle r="2.6" fill="var(--blue)"/>
  </g>;
}

function marker(p: Props, corner: StockCorner, x: number, y: number) {
  const selected = p.job.placement.datum.corner === corner;
  return <g key={corner} transform={'translate(' + x + ' ' + y + ')'} role="radio"
    aria-checked={selected} aria-label={corner.replace('-', ' ')} tabindex={selected ? 0 : -1}
    onClick={() => p.pick(corner)}
    onKeyDown={e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        p.pick(corner);
      } else if (['ArrowUp','ArrowRight','ArrowLeft','ArrowDown'].includes(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        const delta = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1;
        const i = (points.indexOf(corner) + delta + points.length) % points.length;
        e.currentTarget.parentElement?.querySelectorAll<SVGGElement>('[role="radio"]')[i]?.focus();
      }
    }}>
    <circle r="13" fill="transparent"/>
    <circle class="point" r={selected ? 9 : 6}/>
  </g>;
}

/** The stock as drawn. `outside` puts every label beside it: the numbers do not fit in a small one. */
interface Rect { x: number; y: number; w: number; d: number; outside: boolean }

/** The scale and place of the stock. Small stock is drawn larger, its longer side at least 120 px. */
function frame({ w, d }: { w: number; d: number }, compact: boolean): { r: Rect; k: number } {
  const height = compact ? 124 : 140;
  const full = Math.min(Math.max(compact ? 0.95 : 1.1, 120/Math.max(w,d)), 200/w, height/d);
  const outside = w*full <= 120 || d*full <= 100;
  // Beside the stock, a number such as 132.0 takes 48 px and stays 16 px clear of it, past the target's cross.
  const k = outside ? Math.min(full, 190/w) : full;
  return { k, r: { x: outside ? Math.max(64, 150-w*k/2) : 50, y: outside ? 40 : 34, w: w*k, d: d*k, outside } };
}

function sideLabels(r: Rect, m: Margins) {
  const side = (name: 'left' | 'right', x: number) =>
    <text class="edge" data-side={name} data-past={m[name] < -0.05} x={x} y={r.y+r.d/2+5}>{mm(m[name])}</text>;
  return <>{side('left',r.x-16)}{side('right',r.x+r.w+16)}</>;
}

function endLabel(name: 'Back' | 'Front', r: Rect, margins: Margins | null) {
  const n = r.outside && margins?.rim === undefined ? margins?.[name === 'Back' ? 'back' : 'front'] : undefined;
  const y = name === 'Back' ? r.y-(r.outside ? 10 : 6) : r.y+r.d+(r.outside ? 20 : 18);
  return <text x={r.x+r.w/2} y={y} text-anchor="middle">{name}{n === undefined ? null : [' ', <tspan class="edge" data-past={n < -0.05}>{mm(n)}</tspan>]}</text>;
}

function outline(r: Rect, m: Margins, k: number) {
  if (m.rim !== undefined) return edge(m.rim, r.x + r.w + 28, r.y + r.d / 2 + 5);
  const left = r.x + k*m.left, top = r.y + k*m.back;
  const w = r.w - k*(m.left+m.right), d = r.d - k*(m.front+m.back);
  const right = left + w, bottom = top + d;
  const a = Math.max(left,r.x), b = Math.max(top,r.y);
  const c = Math.min(right,r.x+r.w), e = Math.min(bottom,r.y+r.d);
  const hole = c > a && e > b ? 'M'+a+' '+b+'H'+c+'V'+e+'H'+a+'Z' : '';
  return <>
    <path d={'M'+left+' '+top+'H'+right+'V'+bottom+'H'+left+'Z'+hole} fill-rule="evenodd" fill="var(--warn)" fill-opacity=".55"/>
    <rect x={left} y={top} width={w} height={d} fill="none" stroke="var(--carve-cut)" stroke-width="1.5" stroke-dasharray="5 3"/>
    {r.outside ? sideLabels(r,m) : <>
      {edge(m.left,r.x-26,r.y+r.d/2+5)}{edge(m.right,r.x+r.w+28,r.y+r.d/2+5)}
      {edge(m.back,r.x+r.w/2,r.y+20)}{edge(m.front,r.x+r.w/2,r.y+r.d-8)}
    </>}
  </>;
}

export function ZeroMap(p: Props) {
  const { r, k } = frame(stockFootprint(p.job.setup.stock), p.compact);
  const point = datumPoint(p.job);
  const stock = p.job.setup.stock.position;
  return <svg class="zero-map" data-place="margins" viewBox={'0 0 320 '+(p.compact ? 186 : 206)}>
    <text x="0" y="11">Top view, mm to each edge{p.margins?.radius === null ? ', to the tool’s centre' : ''}</text>
    {endLabel('Back',r,p.margins)}
    {endLabel('Front',r,p.margins)}
    <rect class="blank" x={r.x} y={r.y} width={r.w} height={r.d} rx={p.job.setup.stock.shape === 'round' ? r.w/2 : 0}/>
    {p.margins && outline(r,p.margins,k)}
    {!p.machine && <g role="radiogroup" aria-label="Zero point on the stock">
      {points.map(point => marker(p,point,r.x+r.w*(point==='center' ? .5 : Number(point.includes('right'))),
        r.y+r.d*(point==='center' ? .5 : Number(point.includes('front')))))}
    </g>}
    {!p.machine && target(r.x+r.w/2+(point.x-stock.x)*k, r.y+r.d/2-(point.y-stock.y)*k)}
  </svg>;
}
