import { $, $$, h, s, st, notify } from './prototypeState.mjs';

// ---------- Board: wiring, firmware, backups ----------
function selectCtab(name) {
  st.ctab = name;
  for (const b of $$('[data-ctab]')) b.setAttribute('aria-selected', String(b.dataset.ctab === name));
  for (const p of $$('[data-cpane]')) p.hidden = p.dataset.cpane !== name;
}
for (const b of $$('[data-ctab]')) b.addEventListener('click', () => selectCtab(b.dataset.ctab));
for (const g of $$('.pins')) { const x = +g.dataset.x, y = +g.dataset.y, n = +g.dataset.n, r = +g.dataset.r; const step = n === 6 ? 22 : 23; for (let i = 0; i < n; i++) g.append(s('circle', { cx: x + i * step, cy: y, r, class: 'contact' }), s('path', { d: `m${x + i * step - 3} ${y}h6`, stroke: '#4c5d59' })); }

const releases = [
  { v: '450.01', date: '18 Oct 2026', title: 'Planner reports and faster status', notes: ['Planner queue reports on by default', 'Status reports down to every 100 ms', 'Fix: Z soft limit after homing'], rec: true },
  { v: '449.12', date: '2 Aug 2026', title: 'Homing and input fixes', notes: ['Switch debounce is configurable', 'Fix: a limit switch could re-trigger during back-off'] },
  { v: '445.03', date: '9 Jan 2026', title: 'Arc accuracy', notes: ['Smoother small-radius arcs', 'The status report includes the active tool'] },
  { v: '440.20', date: '14 Mar 2025', title: 'Long-term release', notes: ['The last release before the planner report change'] },
];
function renderFirmware() {
  const installed = st.fwOld ? '440.20' : '450.01';
  $('#fw-version').textContent = `Firmware ${installed}`;
  $('#fw-detail').textContent = 'TinyG · hardware version 8 · board TG-8-0412 · read when connected';
  const status = $('#fw-status'); status.textContent = st.fwOld ? 'Older than supported' : 'Up to date'; status.className = `pill ${st.fwOld ? 'warn' : 'ok'}`;
  $('#fw-flag').hidden = !st.fwOld;
  $('#fw-lede').textContent = st.fwOld ? 'Run supports 450.01 and newer. This board can connect, be viewed and backed up; jobs, jogging and settings changes stay locked until it is updated.' : 'This board runs the recommended release. You can still review the steps.';
  $('#open-update').textContent = st.fwOld ? 'Update to 450.01' : 'Review the update steps';
  const ol = $('#releases'); ol.replaceChildren();
  for (const r of releases) {
    const ver = h('div', { class: 'rel-ver' }, h('strong', { text: r.v }), h('small', { text: r.date }));
    if (r.rec) ver.append(h('span', { class: 'tag ok', text: 'Recommended' }));
    if (r.v === installed && !r.rec) ver.append(h('span', { class: 'tag', text: 'On this board' }));
    ol.append(h('li', {}, ver, h('div', { class: 'rel-notes' }, h('h3', { text: r.title }), h('ul', {}, ...r.notes.map((n) => h('li', { text: n }))), h('p', { class: 'installed', text: `Example notes · signed build for hardware v8${r.v === installed ? ' · on this board' : ''}` }))));
  }
}

const backups = [
  { id: 'b4', when: 'Today 09:12', fw: '450.01', why: 'Before update', n: 112 },
  { id: 'b3', when: '12 Oct 18:40', fw: '449.12', why: 'Taken by hand', n: 112 },
  { id: 'b2', when: '3 Aug 10:05', fw: '449.12', why: 'Before update', n: 110 },
  { id: 'b1', when: '14 Mar 2025', fw: '440.20', why: 'First connection', n: 108 },
];
const picked = new Set(['b4', 'b3']);
const diffs = {
  backup: [['X maximum speed', 'xvm', '16000', '12000'], ['Motor 1 travel per rev', '1tr', '40', '40.08'], ['Status report interval', 'si', '250', '100']],
  live: [['Motor 1 travel per rev', '1tr', '40.08', '40'], ['Switch type', 'st', 'NC', 'NO']],
};
function renderBackups() {
  const body = $('#backup-rows'); body.replaceChildren();
  for (const b of backups) {
    const cb = h('input', { type: 'checkbox', class: 'cmp', 'aria-label': `Compare the backup from ${b.when}` }); cb.checked = picked.has(b.id);
    cb.addEventListener('change', () => { if (cb.checked) { picked.add(b.id); if (picked.size > 2) picked.delete([...picked][0]); } else picked.delete(b.id); renderBackups(); });
    body.append(h('tr', { class: picked.has(b.id) ? 'picked' : '' }, h('td', {}, cb), h('td', { text: b.when }), h('td', { class: 'mono', text: b.fw }), h('td', { text: b.why }), h('td', { class: 'mono', text: String(b.n) })));
  }
  const rows = diffs[st.against]; const tb = $('#diff-table tbody'); tb.replaceChildren();
  for (const [name, key, a, b] of rows) tb.append(h('tr', {}, h('td', {}, h('strong', { text: name }), h('small', { text: key })), h('td', { class: 'old', text: a }), h('td', { class: 'new', text: b })));
  $('#diff-count').textContent = `${rows.length} differences`;
  const sel = backups.filter((b) => picked.has(b.id));
  $('#diff-caption').textContent = st.against === 'live' ? `${sel[0]?.when ?? 'Backup'} against the board now` : sel.length === 2 ? `${sel[1].when} against ${sel[0].when}` : 'Pick two backups to compare';
  const th = $$('#diff-table thead th'); th[1].textContent = st.against === 'live' ? 'Backup' : 'Older'; th[2].textContent = st.against === 'live' ? 'Board now' : 'Newer';
}
for (const b of $$('[data-against]')) b.addEventListener('click', () => { st.against = b.dataset.against; for (const x of $$('[data-against]')) x.classList.toggle('selected', x === b); renderBackups(); });
$('#backup-now').addEventListener('click', () => { backups.unshift({ id: `b${backups.length + 1}`, when: 'Just now', fw: st.fwOld ? '440.20' : '450.01', why: 'Taken by hand', n: 112 }); renderBackups(); notify('Example backup added. In the app this reads every setting, read-only, and saves it to your account.'); });
$('#export-json').addEventListener('click', () => {
  const data = JSON.stringify({ board: 'TG-8-0412', hv: 8, fb: st.fwOld ? '440.20' : '450.01', taken: 'example', settings: Object.fromEntries(diffs.backup.map(([, k, a]) => [k, a])) }, null, 2);
  const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  const a = h('a', { href: url, download: 'tinyg-backup-example.json' }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  notify('Exported an example backup as JSON.');
});
$('#import-json').addEventListener('change', async (e) => {
  const file = e.target.files?.[0]; if (!file) return;
  try { const data = JSON.parse(await file.text()); const n = Object.keys(data.settings ?? data).length; backups.unshift({ id: `b${backups.length + 1}`, when: 'Imported', fw: String(data.fb ?? 'unknown'), why: file.name, n }); renderBackups(); notify(`Imported ${n} settings for review. Nothing is written to the board.`); }
  catch { notify('That file is not valid JSON. Export a backup from Run and import that file.'); }
});

// Board wiring draft (from increment 1).
const drafts = new Map(); const working = new Map();
let selectedConnector = 'xmin'; let contact = 'NC';
const motorDefaults = (id) => ({ axis: { motor1: 'X', motor2: 'Y', motor3: 'Z', motor4: 'Unassigned' }[id], frame: 'NEMA 23', current: '', angle: '1.8', microsteps: '8', travel: '40' });
const defaultInput = { function: 'Homing + limit', contact: 'NC' };
function selectConnector(value) {
  selectedConnector = value; $('#connector-select').value = value;
  for (const el of $$('[data-connector]')) el.setAttribute('aria-pressed', String(el.dataset.connector === value));
  const motor = value.startsWith('motor');
  $('#input-fields').hidden = value !== 'xmin'; $('#motor-fields').hidden = !motor; $('#other-fields').hidden = value === 'xmin' || motor;
  if (motor) { $('#motor-title').textContent = `Motor ${value.slice(-1)}`; const v = working.get(value) ?? drafts.get(value) ?? motorDefaults(value); for (const f of ['axis', 'frame', 'current', 'angle', 'microsteps', 'travel']) $('#motor-' + f).value = v[f]; }
  $('#other-title').textContent = value === 'aux' ? 'Z / A inputs' : 'Spindle / coolant';
  $('#save-draft').disabled = !motor && value !== 'xmin';
  if (value === 'xmin') { const v = working.get(value) ?? drafts.get(value) ?? defaultInput; $('#switch-function').value = v.function; contact = v.contact; paintContact(); }
  updateConfiguration(false);
}
function paintContact() { $('#contact-arm').setAttribute('d', contact === 'NC' ? 'M93 32h63' : 'M93 32l60-12'); for (const b of $$('[data-contact]')) b.classList.toggle('selected', b.dataset.contact === contact); }
function configurationValues() { if (selectedConnector === 'xmin') return { function: $('#switch-function').value, contact }; return Object.fromEntries(['axis', 'frame', 'current', 'angle', 'microsteps', 'travel'].map((f) => [f, $('#motor-' + f).value])); }
function updateConfiguration(changed = true) {
  const motor = selectedConnector.startsWith('motor');
  if (!motor && selectedConnector !== 'xmin') { $('.draft-value').textContent = 'Not configured'; return; }
  const v = configurationValues(); if (changed) working.set(selectedConnector, v);
  const valid = !motor || (Number(v.travel) > 0 && (!v.current || Number(v.current) > 0));
  $('#save-draft').disabled = !valid;
  $('.draft-value').textContent = motor ? `${v.axis} · ${v.travel || '—'} mm/rev` : `${v.function} · ${contact}`;
  $('#controller-value').textContent = motor ? '40 mm/rev · example read' : 'Not read';
  $('#draft-status').textContent = !valid ? 'Enter a positive travel and, if recorded, current.' : JSON.stringify(v) === JSON.stringify(drafts.get(selectedConnector)) ? 'Saved in this example draft' : 'Unsaved proposal · controller unchanged';
  if (motor) renderMotor(v, valid);
}

function renderMotor(v, valid) {
  const steps = 360 / Number(v.angle) * Number(v.microsteps) / Number(v.travel);
  $('#mechanical-story').textContent = valid ? `One revolution: ${360 / Number(v.angle)} full steps × ${v.microsteps} microsteps → ${v.travel} mm of travel. ${Number(steps.toFixed(3))} steps/mm. A mechanical estimate, not a calibration.` : 'Enter the travel per revolution to see steps per millimetre.';
  const sel = $('[data-connector][aria-pressed="true"]'); if (sel) sel.querySelector('text:last-of-type').textContent = v.axis === 'Unassigned' ? 'Unassigned' : `${v.axis} axis`;
}
function syncDraftCount() { for (const el of $$('.draft-count-label')) el.textContent = `(${drafts.size})`; }
for (const el of $$('[data-connector]')) { const go = () => selectConnector(el.dataset.connector); el.addEventListener('click', go); el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }); }
$('#connector-select').addEventListener('change', (e) => selectConnector(e.target.value));
$('#switch-function').addEventListener('change', () => updateConfiguration());
for (const b of $$('[data-contact]')) b.addEventListener('click', () => { contact = b.dataset.contact; paintContact(); updateConfiguration(); });
for (const f of $$('#motor-fields input, #motor-fields select')) f.addEventListener('input', () => updateConfiguration());
$('#save-draft').addEventListener('click', () => { drafts.set(selectedConnector, configurationValues()); syncDraftCount(); updateConfiguration(false); notify('Saved to the example draft. Nothing was written to a board.'); });

export function seedDraft() {
  drafts.set('motor1', { ...motorDefaults('motor1'), travel: '20' }); syncDraftCount(); selectConnector('xmin');
}

export function clearDrafts() {
  drafts.clear();
  working.clear();
  syncDraftCount();
  selectConnector(selectedConnector);
}

export { drafts, selectCtab, renderFirmware, renderBackups };
