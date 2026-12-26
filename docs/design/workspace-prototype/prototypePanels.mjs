import { materials, tools, toolKinds, machine, setup, sampleFixture, operations, opById, toolById, fmtTime, advise, job } from './job.mjs';
import { snapshot } from './telemetry.mjs';
import { $, $$, h, s, nf, st, effectiveOp, refreshScenes, notify } from './prototypeState.mjs';
import { parseDXF, parseSVG } from './prototypeFixtures.mjs';

// ---------- Setup ----------
const matSelects = [$('#st-material'), $('#adv-material')];
for (const sel of matSelects) for (const [id, m] of Object.entries(materials)) sel.append(h('option', { value: id, text: m.name }));
function swatch(el) { el.style.background = `rgb(${materials[setup.stock.material].color.join(',')})`; }
function renderSetup() {
  const sk = setup.stock; const fx = setup.fixtures[0];
  for (const b of $$('[data-shape]')) b.classList.toggle('selected', b.dataset.shape === sk.shape);
  for (const f of $$('#stock-dims [data-shapes]')) f.hidden = !f.dataset.shapes.split(' ').includes(sk.shape);
  for (const sel of matSelects) sel.value = sk.material;
  swatch($('#st-swatch')); swatch($('#key-material'));
  $('#key-stock').textContent = `${materials[sk.material].name} · ${sk.shape === 'round' ? `Ø ${sk.diameter} × ${sk.thickness} mm` : `${sk.width} × ${sk.depth} × ${sk.thickness} mm`}`;
  const bedTop = setup.bed.thickness, fxTop = bedTop + fx.height, stTop = fxTop + sk.thickness;
  $('#h-bed').textContent = bedTop.toFixed(2); $('#h-fixture').textContent = fxTop.toFixed(2); $('#h-stock').textContent = stTop.toFixed(2);
  $('#z-clear').textContent = `${(machine.travel.z - (stTop - bedTop) - 25).toFixed(1)} mm`;
  const plate = fx.outline ? fx : { ...fx, ...sampleFixture() };
  const w = sk.shape === 'round' ? sk.diameter : sk.width, d = sk.shape === 'round' ? sk.diameter : sk.depth;
  const fits = sk.x >= plate.x && sk.y >= plate.y && sk.x + w <= plate.x + plate.width && sk.y + d <= plate.y + plate.depth;
  const tag = $('#stock-fit'); tag.textContent = fits ? 'Sits on the fixture' : 'Overhangs the fixture'; tag.className = `tag ${fits ? 'ok' : 'warn'}`;
  $('#clamps-toggle').setAttribute('aria-pressed', String(setup.clamps)); $('#clamps-toggle').textContent = setup.clamps ? '4 clamps' : 'No clamps';
  const thumb = $('#fixture-thumb'); thumb.replaceChildren(); thumb.setAttribute('viewBox', `-6 -6 ${plate.width + 12} ${plate.depth + 12}`);
  thumb.append(s('path', { class: 'ol', d: plate.outline.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${(plate.depth - y).toFixed(1)}`).join('') + 'Z' }));
  for (const [x, y, r] of plate.holes) thumb.append(s('circle', { cx: x, cy: plate.depth - y, r: Math.max(r, 2) }));
}

export function readFixture(name, text, renderJob) {
  const isSvg = /\.svg$/i.test(name) || text.trimStart().startsWith('<');
  const { polys, circles } = isSvg ? parseSVG(text) : parseDXF(text);
  if (!polys.length) { $('#upload-status').textContent = `No closed outline found in ${name}. Supported: polylines, rectangles, polygons and simple paths.`; return false; }
  const area = (p) => Math.abs(p.reduce((a, [x, y], i) => { const [x2, y2] = p[(i + 1) % p.length]; return a + x * y2 - x2 * y; }, 0) / 2);
  const outline = polys.sort((a, b) => area(b) - area(a))[0];
  const minx = Math.min(...outline.map((p) => p[0])), miny = Math.min(...outline.map((p) => p[1]));
  const fx = setup.fixtures[0];
  fx.outline = outline.map(([x, y]) => [x - minx, y - miny]); fx.holes = circles.map(([x, y, r]) => [x - minx, y - miny, r]);
  fx.width = Math.max(...fx.outline.map((p) => p[0])); fx.depth = Math.max(...fx.outline.map((p) => p[1]));
  fx.source = name; fx.name = name.replace(/\.(dxf|svg)$/i, '').replace(/[-_]/g, ' ');
  $('#fixture-name').textContent = fx.name; const holes = `${fx.holes.length} hole${fx.holes.length === 1 ? '' : 's'}`;
  $('#fixture-meta').textContent = `${name} · ${Math.round(fx.width)} × ${Math.round(fx.depth)} mm · ${holes}`;
  $('#upload-status').textContent = `Read ${name}: one outline and ${holes}, at ${fx.height} mm high. Drawing units are taken as millimetres.`;
  renderSetup(); renderJob(); refreshScenes(true); return true;
}

// ---------- Tools ----------
function drawTool(svg, tool, { dims = false } = {}) {
  svg.replaceChildren(); svg.classList.add('tool-art');
  const D = tool.diameter, sh = tool.shank, FL = tool.fluteLength, OL = tool.overall, r = D / 2, rs = sh / 2;
  const tipLen = tool.type === 'vbit' ? (r - 0.3) / Math.tan(tool.angle / 2 * Math.PI / 180) : tool.type === 'drill' ? r / Math.tan(59 * Math.PI / 180) : tool.type === 'ball' ? r : 0;
  const y0 = OL - FL, y1 = OL;
  svg.append(s('rect', { class: 'shank', x: -rs, y: 0, width: sh, height: y0 + 0.01, rx: 0.3 }));
  const body = tool.type === 'vbit' ? `M${-r} ${y0}H${r}V${y1 - tipLen}L0.3 ${y1}H-0.3L${-r} ${y1 - tipLen}Z`
    : tool.type === 'drill' ? `M${-r} ${y0}H${r}V${y1 - tipLen}L0 ${y1}L${-r} ${y1 - tipLen}Z`
      : tool.type === 'ball' ? `M${-r} ${y0}H${r}V${y1 - r}A${r} ${r} 0 0 1 ${-r} ${y1 - r}Z` : `M${-r} ${y0}H${r}V${y1}H${-r}Z`;
  svg.append(s('path', { class: 'body', d: body }));
  const pitch = Math.max(D * 1.4, 3); const fl = [];
  for (let y = y0 + pitch * 0.3; y < y1 - tipLen - pitch * 0.45; y += pitch / tool.flutes) fl.push(`M${-r} ${y.toFixed(2)}L${r} ${(y + pitch * 0.45).toFixed(2)}`);
  if (tool.type !== 'vbit') svg.append(s('path', { class: 'flute', d: fl.join('') }));
  if (tool.type === 'vbit') svg.append(s('path', { class: 'flute', d: `M${-r * 0.4} ${y0 + 1}L0 ${y1 - 0.6}` }));
  let vb;
  if (dims) {
    vb = drawDimensions(svg, tool, { D, sh, FL, OL, r, rs, tipLen, y0, y1, pitch });
  } else { const W = Math.max(D, sh) / 2 + 0.8; vb = [-W, -0.5, W * 2, OL + 1]; }
  svg.setAttribute('viewBox', vb.map((v) => v.toFixed(2)).join(' '));
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
}

function drawDimensions(svg, tool, { D, sh, FL, OL, r, rs, tipLen, y0, y1, pitch }) {
  // Lay the tool on its side for the detail drawing: shank left, tip right.
  const inner = [...svg.childNodes]; const g = s('g', { transform: 'rotate(-90)' }); g.append(...inner); svg.append(g);
  const fs = 2.6; const top = -Math.max(D, sh) / 2 - 3.5, bot = Math.max(D, sh) / 2 + 3.5;
  const tx = (t, x, y, anchor = 'middle') => { const e = s('text', { x, y, 'text-anchor': anchor, 'font-size': fs }); e.textContent = t; return e; };
  // In rotated space: length runs along +x from -OL (shank end) to 0 (tip)... compute directly instead.
  svg.replaceChildren();
  const hg = s('g', {});
  hg.append(s('rect', { class: 'shank', x: 0, y: -rs, width: y0 + 0.01, height: sh, rx: 0.3 }));
  const bodyH = tool.type === 'vbit' ? `M${y0} ${-r}V${r}H${y1 - tipLen}L${y1} 0.3V-0.3L${y1 - tipLen} ${-r}Z`
    : tool.type === 'drill' ? `M${y0} ${-r}V${r}H${y1 - tipLen}L${y1} 0L${y1 - tipLen} ${-r}Z`
      : tool.type === 'ball' ? `M${y0} ${-r}V${r}H${y1 - r}A${r} ${r} 0 0 0 ${y1 - r} ${-r}Z` : `M${y0} ${-r}V${r}H${y1}V${-r}Z`;
  hg.append(s('path', { class: 'body', d: bodyH }));
  const flH = []; for (let x = y0 + pitch * 0.3; x < y1 - tipLen - pitch * 0.45; x += pitch / tool.flutes) flH.push(`M${x.toFixed(2)} ${-r}L${(x + pitch * 0.45).toFixed(2)} ${r}`);
  if (tool.type !== 'vbit') hg.append(s('path', { class: 'flute', d: flH.join('') }));
  hg.append(s('path', { class: 'dim', d: `M0 ${top + 1.5}V${top - 1}M${y1} ${top + 1.5}V${top - 1}M0 ${top}H${y1}M${y0} ${bot - 1.5}V${bot + 1}M${y0} ${bot}H${y1}M${y1} ${bot - 1.5}V${bot + 1}M${y1 + 2} ${-r}H${y1 + 5}M${y1 + 2} ${r}H${y1 + 5}M${y1 + 4} ${-r}V${r}` }));
  hg.append(tx(`${OL} mm overall`, y1 / 2, top - 1.6), tx(`${FL} mm cutting length`, (y0 + y1) / 2, bot + 3.6), tx(tool.type === 'vbit' ? `${tool.angle}°, Ø ${D}` : `Ø ${D}`, y1 + 5.6, 1, 'start'));
  svg.append(hg);
  return [-3, top - 5.5, y1 + 18, bot - top + 11];
}

function renderTools() {
  const body = $('#tool-rows'); body.replaceChildren();
  for (const t of tools) {
    if (st.toolFilter !== 'all' && t.type !== st.toolFilter) continue;
    const art = s('svg', { 'aria-hidden': 'true' }); drawTool(art, t);
    const used = operations.filter((o) => st.opTools[o.id] === t.id).map((o) => o.number).join(', ');
    const sync = s('svg', { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'aria-hidden': 'true' }); sync.append(s('path', { d: 'M4.5 12.5h7a3 3 0 0 0 .4-6A4 4 0 0 0 4.3 7a2.8 2.8 0 0 0 .2 5.5Z' }), s('path', { d: t.synced ? 'm6.2 9.4 1.4 1.4 2.6-2.6' : 'M8 7.5v3' }));
    const tr = h('tr', { 'aria-selected': String(st.tool === t.id), tabindex: '0' },
      h('td', { class: 't-art' }, art),
      h('td', {}, h('strong', { text: `${t.id} · ${t.name}` }), h('small', { text: `${toolKinds[t.type]} · ${t.vendor}` })),
      h('td', { class: 'num', text: t.type === 'vbit' ? `${t.angle}° · ${t.diameter}` : `${t.diameter} mm` }),
      h('td', { class: 'num', text: String(t.flutes) }),
      h('td', {}, t.material, h('small', { text: ` · ${t.coating}` })),
      h('td', { class: 'used', text: used ? `Operation ${used}` : '—' }),
      h('td', { class: `sync${t.synced ? '' : ' pending'}`, title: t.synced ? 'Synced' : 'Waiting to sync' }, sync, h('span', { class: 'sr-only', text: t.synced ? 'Synced' : 'Waiting to sync' })));
    const pick = () => { st.tool = t.id; renderTools(); };
    tr.addEventListener('click', pick); tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
    body.append(tr);
  }
  const t = toolById(st.tool);
  $('#tool-title').textContent = `${t.id} · ${t.name}`;
  drawTool($('#tool-drawing'), t, { dims: true });
  $('#tl-dia').value = t.diameter; $('#tl-flutes').value = t.flutes; $('#tl-flute').value = t.fluteLength; $('#tl-overall').value = t.overall; $('#tl-material').value = t.material; $('#tl-coating').value = t.coating;
  const used = $('#tool-used'); used.replaceChildren();
  const ops = operations.filter((o) => st.opTools[o.id] === t.id);
  used.append(h('div', {}, h('dt', { text: 'Used in' }), h('dd', { text: ops.length ? ops.map((o) => `${o.number} ${o.name}`).join(', ') : 'No operation in this job' })));
  used.append(h('div', {}, h('dt', { text: 'Sync' }), h('dd', { text: t.synced ? 'Synced to your account' : 'Waiting to sync' })));
  const slots = $('#slot-table tbody'); slots.replaceChildren();
  for (const row of snapshot(st.scenario).toolTable) slots.append(h('tr', {}, h('td', { text: String(row.slot) }), h('td', { text: row.tool }), h('td', { text: `${row.length} mm` })));
  for (const svg of $$('.tool-mini')) drawTool(svg, toolById(svg.dataset.tool));
}
// ---------- Analyze ----------
function renderAnalyze() {
  const rows = $('#advisor-rows'); rows.replaceChildren();
  $('#m-length').textContent = `${(operations.reduce((a, o) => a + o.length, 0) / 1000).toFixed(1)} m`; $('#m-time').textContent = fmtTime(job.seconds);
  for (const op0 of operations) {
    const op = effectiveOp(op0); const tool = toolById(op.tool); const a = advise(op, tool, setup.stock.material, st.coolant);
    const hot = (w) => (a.findings.some((f) => f.text.startsWith(w)) ? 'hot' : '');
    const tr = h('tr', { 'aria-selected': String(st.advOp === op.id), tabindex: '0' },
      h('td', {}, `${op.number} ${op.name}`), h('td', { text: tool.id }), h('td', { class: hot('Chip'), text: `${nf(op.feed)} mm/min` }), h('td', { text: `${nf(op.rpm)} rpm` }),
      h('td', { class: hot('Depth'), text: `${op.doc} mm` }), h('td', { class: hot('Chip'), text: `${a.fz.toFixed(3)} mm` }), h('td', { class: hot('Removal'), text: `${a.mrr.toFixed(1)} cm³/min` }),
      h('td', {}, h('span', { class: `tag ${a.verdict === 'Too aggressive' ? 'warn' : a.verdict === 'Check' ? '' : 'ok'}`, text: a.verdict })));
    const pick = () => { st.advOp = op.id; renderAnalyze(); };
    tr.addEventListener('click', pick); tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') pick(); });
    rows.append(tr);
  }
  const op = effectiveOp(opById[st.advOp]); const tool = toolById(op.tool); const a = advise(op, tool, setup.stock.material, st.coolant);
  const m = materials[setup.stock.material];
  const det = $('#advisor-detail'); det.replaceChildren();
  const ul = h('ul', { class: 'findings' });
  for (const f of a.findings) ul.append(h('li', { class: f.level, text: f.text }));
  if (!a.findings.length) ul.append(h('li', { class: 'medium', text: 'Nothing stands out for this combination. Listen to the cut and check the first pass.' }));
  const left = h('div', {}, h('h3', { text: `${tool.diameter} mm ${toolKinds[tool.type].toLowerCase()} in ${m.name}, ${nf(op.feed)} mm/min, ${op.doc} mm deep, ${st.coolant === 'none' ? 'no coolant' : st.coolant}` }), ul);
  const right = h('div', { class: 'suggest' });
  if (a.suggestion) {
    const sg = a.suggestion;
    right.append(h('h3', { text: 'A safer starting point' }), h('dl', {},
      h('div', {}, h('dt', { text: 'Feed' }), h('dd', {}, h('s', { text: nf(op.feed) }), `${nf(sg.feed)} mm/min`)),
      h('div', {}, h('dt', { text: 'Depth per pass' }), h('dd', {}, h('s', { text: String(op.doc) }), `${sg.doc} mm × ${sg.passes}`)),
      h('div', {}, h('dt', { text: 'Coolant' }), h('dd', { text: sg.coolant })),
      h('div', {}, h('dt', { text: 'Removal rate' }), h('dd', { text: `${sg.mrr.toFixed(1)} cm³/min` }))),
    h('button', { class: 'small', disabled: true, text: 'Make a revised copy' }), h('p', { class: 'fine', text: 'Makes a new file version for you to review; it never edits an armed file. Arrives with the analysis engine.' }));
  } else right.append(h('h3', { text: 'No change suggested' }), h('p', { class: 'fine', text: 'Values are rules of thumb for a hobby router. They are estimates, not a guarantee and not a machining prescription.' }));
  det.append(left, right);
  const cl = $('#change-list'); cl.replaceChildren();
  for (const c of job.changes) cl.append(h('li', {}, h('code', { text: `line ${c.line}` }), h('span', { text: `${c.from ?? 'T1 in the spindle'} to ${c.to} · ${toolById(c.to)?.name ?? 'unknown tool'}` }), h('span', { class: `tag ${c.known ? 'ok' : 'warn'}`, text: c.known ? 'In library' : 'Not in library' })));
  cl.append(h('li', {}, h('code', { text: 'pre-scan' }), h('span', { text: 'Run stops before each M6, waits for idle with an empty queue, then shows the tool-change card' }), h('span')));
  renderPlanChart();
}

function renderPlanChart() {
  const svg = $('#plan-chart'); svg.replaceChildren(); const W = 600, top = 14, bot = 128;
  for (const y of [top, (top + bot) / 2, bot]) svg.append(s('path', { class: 'grid', d: `M0 ${y}H${W}` }));
  let t = 0; const yv = (f) => bot - f / 1600 * (bot - top); let d = `M0 ${bot}`;
  for (const seg of job.segments) {
    const ch = job.changes.find((c) => c.op === seg.op); const o = opById[seg.op];
    if (ch) { const x = t / job.seconds * W; svg.append(s('path', { class: 'tc', d: `M${x.toFixed(1)} ${top}V${bot}` })); const tx = s('text', { x: x + 4, y: top + 10 }); tx.textContent = `${ch.to} change`; svg.append(tx); t += job.changeSeconds; d += `L${(t / job.seconds * W).toFixed(1)} ${bot}`; }
    const x0 = t / job.seconds * W, x1 = (t + seg.seconds) / job.seconds * W;
    for (let i = 0; i <= 30; i++) { const xx = x0 + (x1 - x0) * i / 30; const v = seg.op === 'drill' ? (i % 4 < 2 ? o.plunge * 3 : 0) : o.feed * (i % 5 === 0 ? 0.55 : 0.92); d += `L${xx.toFixed(1)} ${yv(v).toFixed(1)}`; }
    const lab = s('text', { x: x0 + 4, y: bot + 16 }); lab.textContent = `${o.number} ${o.name}`; svg.append(lab);
    t += seg.seconds;
  }
  d += `L${W} ${bot}`;
  svg.append(s('path', { class: 'feedfill', d: `${d}Z` }), s('path', { class: 'feed', d }));
}

export function bindPanels(renderJob, importFixture) {
  function bindNum(id, apply, allowZero = false) { $(id).addEventListener('input', (e) => { const v = parseFloat(e.target.value); if (!Number.isFinite(v) || (!allowZero && v <= 0)) return; apply(v); renderSetup(); renderJob(); refreshScenes(true); }); }
  bindNum('#st-width', (v) => { setup.stock.width = v; }); bindNum('#st-depth', (v) => { setup.stock.depth = v; }); bindNum('#st-diameter', (v) => { setup.stock.diameter = v; });
  bindNum('#st-thick', (v) => { setup.stock.thickness = v; }); bindNum('#st-x', (v) => { setup.stock.x = v; }, true); bindNum('#st-y', (v) => { setup.stock.y = v; }, true);
  bindNum('#fx-height', (v) => { setup.fixtures[0].height = v; }, true); bindNum('#fx-x', (v) => { setup.fixtures[0].x = v; }, true); bindNum('#fx-y', (v) => { setup.fixtures[0].y = v; }, true);
  bindNum('#bed-w', (v) => { setup.bed.width = v; }); bindNum('#bed-d', (v) => { setup.bed.depth = v; }); bindNum('#bed-t', (v) => { setup.bed.thickness = v; });
  for (const b of $$('[data-shape]')) b.addEventListener('click', () => { setup.stock.shape = b.dataset.shape; if (b.dataset.shape === 'sheet') { setup.stock.thickness = 3; setup.stock.width = 280; setup.stock.depth = 190; setup.stock.x = 170; setup.stock.y = 125; } else if (b.dataset.shape === 'block') { setup.stock.thickness = 6.35; setup.stock.width = 180; setup.stock.depth = 120; setup.stock.x = 220; setup.stock.y = 160; } else { setup.stock.thickness = 12; setup.stock.x = 235; setup.stock.y = 145; } for (const [id, k] of [['#st-thick', 'thickness'], ['#st-width', 'width'], ['#st-depth', 'depth'], ['#st-x', 'x'], ['#st-y', 'y']]) $(id).value = String(setup.stock[k]); renderSetup(); renderJob(); refreshScenes(true); });
  for (const sel of matSelects) sel.addEventListener('change', () => { setup.stock.material = sel.value; renderSetup(); renderJob(); renderAnalyze(); refreshScenes(true); });
  for (const b of $$('[data-zero]')) b.addEventListener('click', () => { st.zero = b.dataset.zero; for (const x of $$('[data-zero]')) x.setAttribute('aria-checked', String(x === b)); renderJob(); });
  for (const b of $$('.zero-pick .seg button')) b.addEventListener('click', () => { for (const x of $$('.zero-pick .seg button')) x.classList.toggle('selected', x === b); });
  $('#clamps-toggle').addEventListener('click', () => { setup.clamps = !setup.clamps; renderSetup(); renderJob(); refreshScenes(); });
  $('#fixture-file').addEventListener('change', async (e) => { const file = e.target.files?.[0]; if (file) importFixture(file.name, await file.text()); });
  for (const b of $$('[data-tool-filter]')) b.addEventListener('click', () => { st.toolFilter = b.dataset.toolFilter; for (const x of $$('[data-tool-filter]')) x.classList.toggle('selected', x === b); renderTools(); });
  for (const [id, key, num] of [['#tl-dia', 'diameter', true], ['#tl-flutes', 'flutes', true], ['#tl-flute', 'fluteLength', true], ['#tl-overall', 'overall', true], ['#tl-material', 'material'], ['#tl-coating', 'coating']]) {
    $(id).addEventListener('change', (e) => { const t = toolById(st.tool); const v = num ? parseFloat(e.target.value) : e.target.value; if (num && !(v > 0)) return; t[key] = v; t.synced = false; renderTools(); renderAnalyze(); renderJob(); refreshScenes(true); notify('Changed in this preview’s memory. In the app the library syncs to your account.'); });
  }
  for (const b of $$('[data-coolant]')) b.addEventListener('click', () => { st.coolant = b.dataset.coolant; for (const x of $$('[data-coolant]')) x.classList.toggle('selected', x === b); renderAnalyze(); renderJob(); });
}

export { renderSetup, renderTools, renderAnalyze };
