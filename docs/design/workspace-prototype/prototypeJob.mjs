import { job, progressAt, fmtTime } from './job.mjs';
import { snapshot, plannerHealth } from './telemetry.mjs';
import { $, $$, h, s, nf, mmss, st, LIVE, runScene } from './prototypeState.mjs';

// ---------- Timeline, G-code, console, live ----------
function renderTimeline() {
  const track = $('#track'); track.replaceChildren();
  const live = LIVE.has(st.scenario);
  let t = st.f * job.seconds;
  for (const { op, upto, seg } of progressAt(st.f)) {
    const ch = job.changes.find((c) => c.op === op.id);
    if (ch) {
      const now = st.scenario === 'toolchange' && ch.to === 'T1'; const done = t >= job.changeSeconds && !now;
      track.append(h('span', { class: `seg-tc${done ? ' done' : ''}${now ? ' now' : ''}`, style: `flex:${job.changeSeconds}`, title: `Tool change at line ${ch.line}: ${ch.from ?? 'spindle'} to ${ch.to}`, text: ch.to }));
      t -= job.changeSeconds;
    }
    track.append(h('span', { class: 'seg-op', style: `flex:${seg.seconds}`, title: `${op.number} ${op.name}` }, h('i', { class: 'fill', style: `width:${upto * 100}%` }), h('span', { text: `${op.number} ${op.name}` })));
    t -= seg.seconds;
  }
  $('#scrub').value = String(Math.round(st.f * 1000)); $('#scrub').disabled = live;
  $('#play').hidden = live;
  $('#time-label').textContent = live ? `${mmss(st.f * job.seconds)} · live` : `${mmss(st.f * job.seconds)} / ${mmss(job.seconds)}`;
  $('#key-sim').textContent = live ? 'Progress from controller reports' : 'Simulated from the toolpath';
}
function currentLine() {
  if (st.scenario === 'toolchange') return 71;
  for (const { upto, seg } of progressAt(st.f)) if (upto > 0 && upto < 1) return Math.round(seg.start + upto * (seg.end - seg.start));
  return null;
}
const gcodeList = $('#gcode');
job.lines.forEach((text, i) => {
  const n = i + 1; const tc = job.changes.find((c) => c.line === n);
  gcodeList.append(h('li', { class: `${text.startsWith('(') ? 'comment' : ''}${tc ? ' tc' : ''}`, 'data-n': n }, h('span', { class: 'n', text: String(n) }), h('span', { class: 't', text }), tc ? h('span', { class: 'flag', text: 'Tool change: Run stops before this line' }) : h('span')));
});
function renderGcode() {
  const cur = LIVE.has(st.scenario) ? currentLine() : null;
  for (const li of gcodeList.children) { const n = +li.dataset.n; li.classList.toggle('current', n === cur); li.classList.toggle('done', cur != null && n < cur); }
  $('#dock-summary').textContent = cur ? `Line ${cur} of ${job.lines.length}` : `${job.lines.length} lines · ${job.changes.length} tool changes`;
  if (cur) { const li = gcodeList.children[cur - 1]; if (li) gcodeList.parentElement.scrollTop = Math.max(0, li.offsetTop - 60); }
}
for (const [t, text] of [
  ['09:41:02', 'Connected · TinyG · firmware 450.01 · hardware v8'], ['09:41:02', 'Identified the board in 0.4 s'], ['09:41:03', 'Read 112 settings'],
  ['09:41:03', 'Status reports every 250 ms: line, position, feed, velocity, state'], ['09:41:03', 'Planner queue reports on'], ['09:41:04', 'Machine idle · no job running'],
  ['', 'Read-only transcript. This is not a command prompt.'],
]) $('#console').append(h('li', { class: t ? '' : 'dim' }, h('time', { text: t }), h('span', { text })));
function renderLive() {
  const live = LIVE.has(st.scenario); const s0 = snapshot(st.scenario).status;
  $('#live-empty').hidden = live; $('#live-grid').hidden = !live;
  if (!live) return;
  const cur = currentLine() ?? 0; const elapsed = st.f * job.seconds;
  $('#live-pct').textContent = `${Math.round(st.f * 100)} %`;
  const opNow = progressAt(st.f).find((p) => p.upto > 0 && p.upto < 1);
  $('#live-line').textContent = st.scenario === 'toolchange' ? 'Stopped before line 71 · tool change' : `Line ${cur} of ${job.lines.length}${opNow ? ` · ${opNow.op.name}` : ''}`;
  $('#live-bar').style.width = `${st.f * 100}%`;
  $('#live-elapsed').textContent = fmtTime(Math.round(elapsed)); $('#live-remaining').textContent = fmtTime(Math.round(job.seconds - elapsed));
  renderPlanner(s0);
  renderFeedChart();
  renderStream(cur, s0);
}

function renderPlanner(s0) {
  $('#live-feed-num').textContent = s0?.vel != null ? `${nf(s0.vel)} / ${nf(s0.feed)}` : `— / ${nf(s0?.feed ?? 0)}`;
  const health = plannerHealth(s0?.qr, st.scenario === 'running');
  $('#live-qr').textContent = s0?.qr != null ? `${s0.qr} · ${health.label.toLowerCase()}` : 'Not reported';
  const meter = $('#qr-meter'); meter.replaceChildren(); meter.classList.toggle('starving', health.level === 'warn');
  for (let i = 0; i < 28; i++) meter.append(h('i', { class: s0?.qr != null && i < 28 - s0.qr ? 'used' : '' }));
}

function renderFeedChart() {
  const svg = $('#feed-chart'); svg.replaceChildren();
  const pts = [];
  for (let i = 0; i <= 120; i++) { const ph = (i % 9) / 9; let v = ph < 0.15 ? 380 + ph * 4000 : 1390 - Math.abs(Math.sin(i * 1.7)) * 120; if (st.scenario === 'held' && i > 112) v = Math.max(0, v - (i - 112) * 190); if (st.scenario === 'toolchange' && i > 60) v = 0; if (st.scenario === 'lost' && i > 104) v = NaN; pts.push([i / 120 * 300, 70 - v / 1600 * 64]); }
  const ok = pts.filter((p) => !Number.isNaN(p[1]));
  svg.append(s('path', { class: 'area', d: `M0 70${ok.map(([x, y]) => `L${x.toFixed(1)} ${y.toFixed(1)}`).join('')}L${ok.at(-1)[0].toFixed(1)} 70Z` }));
  svg.append(s('path', { class: 'prog', d: `M0 ${70 - 1500 / 1600 * 64}H300` }));
  svg.append(s('path', { class: 'act', d: ok.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('') }));
}

function renderStream(cur, s0) {
  const ev = [
    ['05:19', '', `Line ${cur} · feed ${s0?.vel != null ? nf(s0.vel) : '—'} of 1 500 mm/min`],
    ['05:02', 'warn', ['Planner running low: ', h('strong', { text: '19 of 28 buffers free' }), ' while cutting. The 1.3 mm stepover moves finish faster than lines arrive.']],
    ['04:47', '', 'Feed averages 74 % of programmed: the stepovers are too short to reach full speed.'],
    ['04:21', '', 'Pocket started · T1 · S18000 commanded'],
    ['04:20', 'tc', 'Tool change done: T1 fitted, Z touched off. Sent T1 M6.'],
    ['02:51', 'tc', 'Stopped before line 71 for a tool change: T5 to T1.'],
    ['01:30', '', 'Drilling started · T5 · S10000 commanded'],
    ['00:00', 'tc', 'Job started · stopped before line 4 to load T5.'],
  ];
  const list = {
    toolchange: [['02:51', 'tc', 'Stopped before line 71 for a tool change: T5 to T1. Machine idle, queue empty.'], ['02:50', '', 'Drilling done · 4 holes'], ['01:30', '', 'Drilling started · T5 · S10000 commanded'], ['00:00', 'tc', 'Job started · stopped before line 4 to load T5.']],
    lost: [['05:27', 'warn', [h('strong', { text: 'No report for 8 s.' }), ' The connection is lost; the machine may still be moving.']], ...ev.slice(0, 4)],
    held: [['05:21', 'warn', ['Paused: the controller reports a hold. ', h('strong', { text: 'Spindle still on.' })]], ...ev],
  }[st.scenario] ?? ev;
  const stream = $('#live-stream'); stream.replaceChildren();
  for (const [t, cls, text] of list) stream.append(h('li', { class: cls }, h('time', { text: t }), h('span', {}, ...[text].flat())));
}
function selectTab(name) {
  for (const b of $$('.dock-tabs [role="tab"]')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
  for (const p of $$('.dock-pane')) p.hidden = p.dataset.pane !== name;
}
function setDock(open) {
  $('#dock-panel').hidden = !open; $('#dock-toggle').setAttribute('aria-expanded', String(open));
  $('#dock-toggle').setAttribute('aria-label', open ? 'Collapse panel' : 'Expand panel');
  requestAnimationFrame(() => { runScene.render(); renderGcode(); });
}
for (const b of $$('.dock-tabs [role="tab"]')) b.addEventListener('click', () => { selectTab(b.dataset.tab); setDock(true); });
$('#dock-toggle').addEventListener('click', () => setDock($('#dock-panel').hidden));

export { renderTimeline, renderGcode, renderLive, selectTab, setDock };
