import { machine } from './job.mjs';
import { snapshot } from './telemetry.mjs';
import { $, $$, h, nf, st, LIVE, scenarios, currentTool, runScene, notify } from './prototypeState.mjs';

// ---------- Machine strip and Run inspector ----------
function renderStrip() {
  const sc = scenarios[st.scenario]; const pill = $('#state-pill');
  if (st.switchCheck) {
    $('#machine-state').textContent = 'Check limit switches'; pill.textContent = 'Locked'; pill.className = 'pill warn'; $('#state-text').textContent = 'The update changed the switch settings';
    $('#scenario-heading').textContent = 'Check your limit switches. The update changed the switch settings.'; $('#scenario-copy').textContent = 'Jobs and jogging stay locked until your backup is restored and every setting is read back and checked.'; $('#scenario-action').textContent = 'Restore my settings';
  } else { $('#machine-state').textContent = sc.state; pill.textContent = sc.pill[0]; pill.className = `pill ${sc.pill[1]}`; $('#state-text').textContent = sc.text; $('#scenario-heading').textContent = sc.head; $('#scenario-copy').textContent = sc.copy; $('#scenario-action').textContent = sc.action; }
  const snap = snapshot(st.scenario); const s0 = snap.status;
  $('#ro-feed').replaceChildren(s0?.vel != null ? nf(s0.vel) : '—', h('small', { text: ` / ${s0?.feed ? nf(s0.feed) : '—'}` }));
  $('#ro-spindle').replaceChildren(snap.spindle ? nf(snap.spindle.commanded) : '—', h('small', { text: ' rpm' }));
  $('#ro-coolant').textContent = snap.coolant.mist ? 'Mist' : snap.coolant.flood ? 'Flood' : 'Off';
  $('#ro-progress').textContent = `${Math.round(st.f * 100)} %`;
  const paused = ['running', 'held', 'toolchange'].includes(st.scenario);
  $('#sync-badge').dataset.sync = paused ? 'paused' : 'synced';
  $('#sync-row').dataset.sync = paused ? 'paused' : 'synced';
  $('#sync-title').textContent = paused ? 'Sync paused while a job runs' : 'All changes synced';
  $('#sync-detail').textContent = paused ? 'Your changes are kept and sync when the job ends' : 'Projects, machines, tools and backups · 2 minutes ago';
  $('#account-button').setAttribute('aria-label', `Account: Jamie Doe. ${paused ? 'Sync paused while a job runs' : 'All changes synced'}`);
  const so = $('#sign-out'); so.disabled = paused; so.textContent = paused ? 'Sign out (not while a job runs)' : 'Sign out';
}
function renderPosition() {
  const s0 = snapshot(st.scenario).status;
  const unknown = !s0 || s0.posx == null;
  const tool = currentTool();
  const work = unknown ? null : tool && LIVE.has(st.scenario) ? tool.pos : [s0.posx, s0.posy, s0.posz];
  const g = runScene.geometry(); const off = [g.stock.x, g.stock.y, g.stock.z + g.stock.t - 52];
  $$('.dro-row').forEach((row, i) => {
    row.querySelector('strong').textContent = work ? nf(work[i], 3).replace('-', '−') : '—';
    row.querySelector('span:last-child').textContent = work ? nf(work[i] + off[i], 3).replace('-', '−') : '—';
  });
  $('#pos-source').textContent = !s0 ? 'Not read' : st.scenario === 'lost' ? 'Last report · 8 s ago' : s0.age == null ? 'Not trusted' : `Live · ${s0.age} s`;
  $('#pos-tool').textContent = s0?.tool ? `T${s0.tool}, reported` : '—';
  $('#pos-homing').textContent = st.scenario === 'disconnected' ? '—' : 'Not verified';
}
function renderSpindle() {
  const snap = snapshot(st.scenario); const sp = snap.spindle;
  // Commanded speed only: TinyG has no spindle speed sensor (MACHINING_ASSISTANT.md §6.1).
  const rpm = sp?.on ? sp.commanded : 0;
  $('#dial-value').setAttribute('stroke-dasharray', `${(rpm / machine.spindle.maxRpm) * 75} 100`);
  $('#spindle-rpm').replaceChildren(sp ? nf(rpm) : '—', h('small', { text: ' rpm commanded' }));
  $('#spindle-line').textContent = !sp ? 'Not reported' : sp.on ? `On · ${sp.dir === 'cw' ? 'clockwise' : 'counter-clockwise'}` : 'Off';
  $('#spindle-cmd').textContent = !sp ? 'No report from the controller' : sp.on ? `M3 S${sp.commanded}, after the speed clamp · no speed sensor, so not measured` : 'Last commanded: M5';
  $('#dial-dir').classList.toggle('ccw', sp?.dir === 'ccw');
  $$('.sec-spindle .seg button').forEach((b, i) => b.classList.toggle('selected', i === (sp?.on ? 1 : 0)));
  $('#mist').setAttribute('aria-pressed', String(snap.coolant.mist)); $('#flood').setAttribute('aria-pressed', String(snap.coolant.flood));
  renderOverrideLocks();
}

function renderOverrideLocks() {
  const live = st.scenario === 'running' || st.scenario === 'held';
  for (const el of $$('.sec-overrides input, .sec-overrides button')) el.disabled = !live;
  $('#ovr-note').textContent = live ? 'Mock: the firmware has no live overrides yet, so nothing is sent. A runtime shape such as {rt:{fo:0.8}} is only under discussion.' : 'Adjust while a job runs. The firmware has no live overrides yet; this is where they will live.';
  $('#jog-note').textContent = st.switchCheck ? 'Check your limit switches. The update changed the switch settings. Jogging stays locked until they are restored and checked.' : st.fwOld ? 'Jogging is locked until this board runs firmware 450.01 or newer.' : LIVE.has(st.scenario) ? 'Jogging is not available while a job is in progress.' : 'Jogging arrives with motion control. These controls show what is coming and send nothing.';
  $('#spindle-note').textContent = st.fwOld ? 'Spindle and coolant control stay locked until the firmware update.' : 'Spindle and coolant control arrive with motion control. Coolant shows the last M7, M8 or M9 sent; the controller does not report it.';
}
function syncOverride(kind, value) { const input = $(`#ovr-${kind}`); input.value = String(value); $(`#ovr-${kind}-val`).textContent = `${input.value} %`; }
for (const kind of ['feed', 'spindle']) $(`#ovr-${kind}`).addEventListener('input', (e) => syncOverride(kind, e.target.value));
for (const b of $$('[data-ovr]')) b.addEventListener('click', () => { const i = $(`#ovr-${b.dataset.ovr}`); syncOverride(b.dataset.ovr, Math.max(+i.min, Math.min(+i.max, +i.value + +b.dataset.step))); notify('Mock override: nothing is sent. The firmware does not support live overrides yet.'); });
for (const b of $$('[data-rapid]')) b.addEventListener('click', () => { for (const x of $$('[data-rapid]')) x.classList.toggle('selected', x === b); });
$('#ovr-reset').addEventListener('click', () => { syncOverride('feed', 100); syncOverride('spindle', 100); for (const x of $$('[data-rapid]')) x.classList.toggle('selected', x.dataset.rapid === '100'); });

export { renderStrip, renderPosition, renderSpindle };
