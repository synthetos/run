// DXF / SVG fixture import: a small local parser (no HTML parsing sinks).
function readEntity(lines, val, j) {
  const ent = { pts: [], x: 0, y: 0, r: 0 };
  let px = null;
  while (j < lines.length - 1 && lines[j] !== '0') {
    const c = lines[j], v = parseFloat(lines[j + 1]);
    if (val === 'LWPOLYLINE') {
      if (c === '10') px = v;
      if (c === '20' && px != null) { ent.pts.push([px, v]); px = null; }
    } else {
      if (c === '10') ent.x = v;
      if (c === '20') ent.y = v;
      if (c === '40') ent.r = v;
    }
    j += 2;
  }
  return { ent, j };
}

export function parseDXF(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()); const polys = []; const circles = [];
  for (let i = 0; i < lines.length - 1; i += 2) {
    const val = lines[i + 1];
    if (lines[i] === '0' && (val === 'LWPOLYLINE' || val === 'CIRCLE')) {
      const { ent, j } = readEntity(lines, val, i + 2);
      if (val === 'LWPOLYLINE' && ent.pts.length > 2) polys.push(ent.pts); if (val === 'CIRCLE' && ent.r > 0) circles.push([ent.x, ent.y, ent.r]);
      i = j - 2;
    }
  }
  return { polys, circles };
}

function pathPoints(path) {
  const pts = []; let cx = 0, cy = 0;
  for (const c of path.matchAll(/([MLHVZmlhvz])([^MLHVZmlhvz]*)/g)) {
    const v = c[2].trim().split(/[\s,]+/).filter(Boolean).map(Number); const k = c[1];
    if (k === 'M' || k === 'L') for (let i = 0; i + 1 < v.length; i += 2) { cx = v[i]; cy = v[i + 1]; pts.push([cx, cy]); }
    if (k === 'm' || k === 'l') for (let i = 0; i + 1 < v.length; i += 2) { cx += v[i]; cy += v[i + 1]; pts.push([cx, cy]); }
    if (k === 'H') { cx = v[0]; pts.push([cx, cy]); } if (k === 'V') { cy = v[0]; pts.push([cx, cy]); }
    if (k === 'h') { cx += v[0]; pts.push([cx, cy]); } if (k === 'v') { cy += v[0]; pts.push([cx, cy]); }
  }
  return pts;
}

export function parseSVG(text) {
  const polys = []; const circles = [];
  const num = (tag, a) => { const m = new RegExp(`\\s${a}="([-\\d.]+)`).exec(tag); return m ? parseFloat(m[1]) : 0; };
  for (const m of text.matchAll(/<rect\b[^>]*>/g)) { const x = num(m[0], 'x'), y = num(m[0], 'y'), w = num(m[0], 'width'), hh = num(m[0], 'height'); if (w && hh) polys.push([[x, y], [x + w, y], [x + w, y + hh], [x, y + hh]]); }
  for (const m of text.matchAll(/<circle\b[^>]*>/g)) circles.push([num(m[0], 'cx'), num(m[0], 'cy'), num(m[0], 'r')]);
  for (const m of text.matchAll(/<(?:polygon|polyline)\b[^>]*points="([^"]+)"/g)) { const v = m[1].trim().split(/[\s,]+/).map(Number); const pts = []; for (let i = 0; i + 1 < v.length; i += 2) pts.push([v[i], v[i + 1]]); if (pts.length > 2) polys.push(pts); }
  for (const m of text.matchAll(/<path\b[^>]*\sd="([^"]+)"/g)) {
    const pts = pathPoints(m[1]);
    if (pts.length > 2) polys.push(pts);
  }
  const maxY = Math.max(0, ...polys.flat().map((p) => p[1]), ...circles.map((c) => c[1] + c[2]));
  return { polys: polys.map((p) => p.map(([x, y]) => [x, maxY - y])), circles: circles.filter((c) => c[2] > 0).map(([x, y, r]) => [x, maxY - y, r]) };
}
