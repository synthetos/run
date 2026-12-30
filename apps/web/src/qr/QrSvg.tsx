/** @jsxImportSource preact */
import { RunWordmark } from '../brand/RunWordmark.tsx';

/** Render only geometric modules. A four-module paper border is part of the image. */
export function QrSvg({ matrix, label='Scan this code with the Run Pendant app on your phone.' }: { matrix: boolean[][]; label?:string }) {
  const size = matrix.length + 8;
  const path = matrix.map((row, y) =>
    row.map((dark, x) => dark ? 'M' + (x + 4) + ' ' + (y + 4) + 'h1v1h-1z' : '').join('')).join('');
  return <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} shape-rendering="crispEdges">
    <rect width={size} height={size} fill="white" />
    <path d={path} fill="black" />
    {/* On 14-H only, cells 29–43 lie strictly between alignment patterns. */}
    {matrix.length === 73 && <g class="pendant-mark" shape-rendering="geometricPrecision" aria-hidden="true">
      <rect x="33" y="33" width="15" height="15" rx="2" fill="white" />
      <svg x="34" y="34" width="13" height="13" viewBox="0 0 13 13">
        <RunWordmark height={13} />
      </svg>
    </g>}
  </svg>;
}
