/** @jsxImportSource preact */
/** Render only geometric modules. A four-module paper border is part of the image. */
export function QrSvg({ matrix }: { matrix: boolean[][] }) {
  const size = matrix.length + 8;
  const path = matrix.map((row, y) =>
    row.map((dark, x) => dark ? 'M' + (x + 4) + ' ' + (y + 4) + 'h1v1h-1z' : '').join('')).join('');
  return <svg role="img" aria-label="Scan to watch" viewBox={`0 0 ${size} ${size}`} shape-rendering="crispEdges">
    <rect width={size} height={size} fill="white" />
    <path d={path} fill="black" />
  </svg>;
}
