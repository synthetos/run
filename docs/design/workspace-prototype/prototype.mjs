// Static design review only: no worker, transport, storage or network API.
// Live machine values come only through telemetry.mjs (the seam).
import { materials, tools, setup, operations, opById, toolById, fmtTime, advise, job, progressAt } from './job.mjs';
import { catalogue, drawMachine } from './machines.mjs';
import { features } from './telemetry.mjs';
import { $, $$, h, s, st, LIVE, liveF, effectiveOp, runScene, setupScene, refreshScenes, notify, toastTimer, scenarios } from './prototypeState.mjs';
import { renderStrip, renderPosition, renderSpindle } from './prototypeMachine.mjs';
import { renderTimeline, renderGcode, renderLive, selectTab, setDock } from './prototypeJob.mjs';
import { bindPanels, readFixture, renderSetup, renderTools, renderAnalyze } from './prototypePanels.mjs';
import { seedDraft, clearDrafts, drafts, selectCtab, renderFirmware, renderBackups } from './prototypeBoard.mjs';

// ---------- Views ----------
const routeNames = ['run', 'setup', 'tools', 'configure', 'machines', 'projects', 'analyze'];
function view(name, push = true) {
  if (scenarios[name]) { setScenario(name); name = 'run'; }
  if (name === 'loaded') { loadFile(); name = 'run'; }
  if (!routeNames.includes(name)) name = 'run';
  for (const el of $$('[data-screen]')) el.hidden = el.dataset.screen !== name;
  for (const el of $$('.rail [data-view]')) el.setAttribute('aria-current', el.dataset.view === name ? 'page' : 'false');
  if (push) history.pushState(null, '', `#${name}`);
  document.title = `${name[0].toUpperCase() + name.slice(1)} — Run design preview`;
  closeMenu();
  requestAnimationFrame(() => { refreshScenes(); renderGcode(); });
}

function setScenario(name, { autoUpdate = true } = {}) {
  st.scenario = name; stopPlay();
  const sc = scenarios[name];
  $('.app').dataset.scenario = name; $('#scenario').value = name;
  $('#machine-state').textContent = sc.state;
  const pill = $('#state-pill'); pill.textContent = sc.pill[0]; pill.className = `pill ${sc.pill[1]}`;
  $('#state-text').textContent = sc.text;
  st.switchCheck = false;
  $('#scenario-heading').textContent = sc.head; $('#scenario-copy').textContent = sc.copy; $('#scenario-action').textContent = sc.action;
  st.fwOld = name === 'outdated'; $('.app').dataset.fw = st.fwOld ? 'old' : 'ok';
  st.loaded = name !== 'disconnected' && name !== 'orphaned';
  st.f = liveF[name] ?? 1;
  selectTab(['running', 'toolchange', 'held', 'lost'].includes(name) ? 'live' : 'gcode'); setDock(['running', 'toolchange'].includes(name));
  renderAll();
  clearTimeout(toastTimer); $('#toast').textContent = '';
  if (!$('#dialog-wrap').hidden) closeDialog();
  if (name === 'outdated' && autoUpdate) setTimeout(() => openUpdate(), 0);
}
function loadFile() { st.loaded = true; if (!LIVE.has(st.scenario)) st.f = 1; renderAll(); }

function toolSelect(opId) {
  const sel = h('select', { class: 'tool-pick', 'aria-label': `Tool for ${opById[opId].name}` });
  for (const t of tools) sel.append(h('option', { value: t.id, text: `${t.id} · ${t.type === 'vbit' ? `${t.angle}° V` : t.diameter}` }));
  sel.value = st.opTools[opId];
  sel.addEventListener('change', () => { st.opTools[opId] = sel.value; renderAll(); notify(`${opById[opId].name} now uses ${toolById(sel.value).name}. The preview and the checks follow.`); });
  return h('span', { class: 'select-wrap' }, sel);
}
function renderJob() {
  const live = LIVE.has(st.scenario);
  $('#job-none').hidden = st.loaded; $('#job-body').hidden = !st.loaded;
  $('#empty-prompt').hidden = st.loaded; $('#viewer-key').hidden = !st.loaded; $('#timeline').hidden = !st.loaded;
  $('#run-title').textContent = st.loaded ? 'Mounting plate' : 'Workshop router';
  $('#run-subtitle').textContent = st.loaded ? 'mounting-plate.nc · version 3 · 3 operations · 2 tools' : 'No file open';
  $('#load-file').textContent = st.loaded ? 'Open another file' : 'Open a file';
  renderOperations(live);
  const m = materials[setup.stock.material];
  const sk = setup.stock;
  $('#job-stock').textContent = `${m.name.replace('Hardwood · ', '').replace(' aluminium', '')} · ${sk.shape === 'round' ? `Ø ${sk.diameter} × ${sk.thickness}` : `${sk.width} × ${sk.depth} × ${sk.thickness}`}`;
  $('#job-time').textContent = `${fmtTime(job.seconds)}, estimated`;
  $('#job-progress').hidden = !live; $('#job-start').hidden = live; $('#job-checks').hidden = live;
  $('#job-bar').style.width = `${st.f * 100}%`; $('#job-pct').textContent = `${Math.round(st.f * 100)} %`; $('#job-remaining').textContent = `${fmtTime(Math.round(job.seconds * (1 - st.f)))} left, estimated`;
  const t = { running: ['Running', 'ok'], held: ['Paused', 'warn'], toolchange: ['Waiting', 'warn'], lost: ['State unknown', 'danger'] }[st.scenario] ?? (!st.loaded ? ['No file', ''] : st.switchCheck ? ['Locked', 'warn'] : st.fwOld ? ['Locked until update', 'warn'] : ['Ready to check', '']);
  const tag = $('#job-tag'); tag.textContent = t[0]; tag.className = `tag ${t[1]}`;
  renderChecks(sk, m);
}

function renderOperations(live) {
  const ol = $('#job-ops'); ol.replaceChildren();
  for (const { op, upto } of progressAt(st.f)) {
    const cls = live && upto >= 1 ? 'done' : live && upto > 0 ? 'now' : '';
    ol.append(h('li', { class: cls }, h('span', { class: 'num', text: op.number }), h('span', { class: 'name' }, op.name, h('small', { text: live && upto > 0 && upto < 1 ? `${Math.round(upto * 100)} % · running` : live && upto >= 1 ? 'Done' : fmtTime(op.seconds) })), toolSelect(op.id)));
  }
}

function renderChecks(sk, m) {
  const checks = $('#job-checks'); checks.replaceChildren();
  const items = jobChecks(sk, m);
  for (const [kind, text, small, link] of items) {
    const body = link ? h('button', { class: 'link', text, 'data-go': link }) : h('span', {}, text);
    checks.append(h('li', { class: kind }, h('div', {}, body, small ? h('small', { text: small }) : null)));
  }
  for (const b of $$('[data-go]', checks)) b.addEventListener('click', () => { if (b.dataset.go === 'update') openUpdate(5); else if (b.dataset.go === 'firmware') { view('configure'); selectCtab('firmware'); } else view('analyze'); });
  $('#start-job').textContent = st.fwOld ? 'Update firmware first' : st.switchCheck ? 'Check limit switches first' : 'Start job';
}

function jobChecks(sk, m) {
  const worst = operations.findIndex((op) => advise(effectiveOp(op), toolById(st.opTools[op.id]), sk.material, st.coolant).verdict === 'Too aggressive');
  const fits = sk.shape !== 'round' ? sk.width >= 170 && sk.depth >= 110 : sk.diameter >= 190;
  const unknownTools = job.changes.filter((c) => !toolById(c.to));
  return [
    ['ok', 'Fits the machine travel', 'Uses 180 × 120 of 750 × 750 mm'],
    fits ? ['ok', 'The part fits inside the stock', '10 mm margin on every side'] : ['warn', 'The part is larger than the stock', 'The cut-out needs 170 × 110 mm'],
    setup.clamps ? ['ok', 'Clears the clamps', 'Closest pass 6.4 mm from a clamp'] : null,
    unknownTools.length ? ['warn', `Tool ${unknownTools[0].to} is not in your library`, ''] : ['ok', '2 tool changes, both tools in your library', 'Run stops before each M6'],
    worst >= 0 ? ['warn', `${operations[worst].name}: too aggressive for ${m.name}`, null, 'analyze'] : ['ok', 'Feeds and speeds look reasonable', ''],
    st.zero !== 'front-left' ? ['warn', 'Work zero differs from the file', 'This file expects the front-left top corner'] : null,
    st.switchCheck ? ['warn', 'Check your limit switches. The update changed the switch settings.', null, 'update'] : null,
    st.fwOld ? ['warn', 'Update the firmware before running jobs', null, 'firmware'] : ['todo', 'Homing not verified', 'Arrives with motion control'],
  ].filter(Boolean);
}

// Playback of the simulated toolpath (not the machine).
let raf = null;
function stopPlay() { if (raf) cancelAnimationFrame(raf); raf = null; st.playing = false; $('#play').setAttribute('aria-pressed', 'false'); $('#play').setAttribute('aria-label', 'Play the preview'); }
$('#play').addEventListener('click', () => {
  if (st.playing) { stopPlay(); return; }
  if (st.f >= 1) st.f = 0;
  st.playing = true; $('#play').setAttribute('aria-pressed', 'true'); $('#play').setAttribute('aria-label', 'Pause the preview');
  let last = performance.now();
  const tick = (now) => { st.f = Math.min(1, st.f + (now - last) / 16000); last = now; runScene.heights = null; runScene.render(); renderTimeline(); if (st.f >= 1) { stopPlay(); renderAll(); return; } raf = requestAnimationFrame(tick); };
  raf = requestAnimationFrame(tick);
});
$('#scrub').addEventListener('input', (e) => { stopPlay(); st.f = +e.target.value / 1000; runScene.heights = null; runScene.render(); renderTimeline(); });
for (const b of $$('[data-mode]')) b.addEventListener('click', () => { runScene.mode = b.dataset.mode; for (const x of $$('[data-mode]')) x.classList.toggle('selected', x === b); runScene.render(); });
for (const b of $$('[data-camera]')) b.addEventListener('click', () => { runScene.setView(b.dataset.camera); const sel = b.dataset.camera === 'fit' ? 'iso' : b.dataset.camera; for (const x of $$('[data-camera]')) x.classList.toggle('selected', x.dataset.camera === sel); });
for (const b of $$('[data-camera2]')) b.addEventListener('click', () => { setupScene.setView(b.dataset.camera2); for (const x of $$('[data-camera2]')) x.classList.toggle('selected', x === b); });
for (const b of $$('[data-fit]')) b.addEventListener('click', () => { setupScene.fitTarget = b.dataset.fit; for (const x of $$('[data-fit]')) x.classList.toggle('selected', x === b); setupScene.render(); });

export function importFixture(name, text) {
  return readFixture(name, text, renderJob);
}
bindPanels(renderJob, importFixture);

// ---------- Machines ----------
function renderMachines() {
  const grid = $('#library-grid'); grid.replaceChildren();
  const q = $('#machine-search').value.trim().toLowerCase();
  for (const m of catalogue) {
    if (q && !m.name.toLowerCase().includes(q)) continue;
    if (st.filter !== 'all' && m.drive !== st.filter && m.drive !== 'any') continue;
    const art = s('svg', { 'aria-hidden': 'true' });
    grid.append(h('article', { class: 'machine-card', 'data-machine': m.name },
      h('div', { class: 'machine-art' }, art, h('span', { class: 'tag drive', text: m.drive === 'belt' ? 'Belt drive' : m.drive === 'screw' ? 'Screw drive' : 'Any drive' })),
      h('div', { class: 'card-body' }, h('h3', { text: m.name }), h('p', { text: m.blurb }), h('p', { class: 'meta', text: `${m.size} · ${m.note}` }),
        h('div', { class: 'card-bottom' }, h('span', { class: 'fine', text: m.id === 'custom' ? 'Nothing assumed' : 'Source review pending' }), h('button', { class: `small${m.id === 'custom' ? ' primary' : ''}`, 'data-fork': m.name, text: m.id === 'custom' ? 'Describe your machine' : 'Make a copy' })))));
    drawMachine(art, m.id);
  }
  for (const b of $$('[data-fork]', grid)) b.addEventListener('click', () => dialog(b.dataset.fork === 'Custom machine' ? 'custom' : 'fork', b.dataset.fork));
}
$('#machine-search').addEventListener('input', renderMachines);
for (const b of $$('[data-filter]')) b.addEventListener('click', () => { st.filter = b.dataset.filter; for (const x of $$('[data-filter]')) x.classList.toggle('selected', x === b); renderMachines(); });
drawMachine($('#my-machine-art'), 'xcarve');

// ---------- Projects ----------
function renderProjects() {
  const list = $('#op-list'); list.replaceChildren();
  for (const op of operations) list.append(h('div', { class: 'op-row' }, h('span', { class: 'num', text: op.number }), h('div', {}, h('strong', { text: op.name }), h('small', { text: `${op.gcode.length} lines · ${op.coolant === 'none' ? 'no coolant' : op.coolant}` })), toolSelect(op.id), h('span', { class: 'time', text: fmtTime(op.seconds) }), h('button', { class: 'small', 'data-operation': op.id, text: 'Inspect' })));
  for (const b of $$('[data-operation]', list)) b.addEventListener('click', () => { st.advOp = b.dataset.operation; loadFile(); view('run'); });
}
$('[data-operation="open"]').addEventListener('click', () => { loadFile(); view('run'); });

$('#open-update').addEventListener('click', () => openUpdate());

// ---------- Dialogs ----------
let returnFocus;
const P = (text) => h('p', { text });
const explanations = {
  safety: ['Safety stays with the machine', 'The warning line and the machine strip stay visible in every view. In the app, Pause and Stop job stay usable whenever a port is open: idle, read only, signed out, or with any panel open.', 'Escape pauses even inside a panel. A request sent is not proof that the controller stopped. Your hardwired E-stop is the emergency control.'],
  settings: ['Workspace settings', 'Theme, units and display preferences live here. They never change the controller’s settings.'],
  connection: ['Connecting your machine', 'In the app: sign in, read the safety advisory, confirm, then choose the port. This design preview opens no port.'],
  board: ['Choose the exact board', 'This study follows the public TinyG v8 drawing. Connector positions still need revision-specific verification before it becomes wiring guidance.', 'Other TinyG revisions and g2core boards use their own reviewed definitions. No private hardware files or images are included.'],
  account: ['Account and devices', 'Signed in with GitHub as @jdoe. Projects, machine profiles, tools and settings backups sync to your Synthetos account once the account service exists. This preview saves nothing.', 'Homing, local safety facts, confirmations and permission to resume never come from the cloud. Sign-out is disabled while a job runs.'],
  optimization: ['Compare, then choose', 'Original file, candidate version, side-by-side comparison, sanitiser and preflight, then your review. Arc fitting and segment merging always make a new version and never change an armed job.'],
  recovery: ['Recovery stays visible', 'Use the physical E-stop if motion is uncertain. A disconnected interface cannot stop a machine.', 'No automatic reconnect or resume. Reset stays subject to the existing safety rules and confirmations.'],
  'add-tool': ['Add a tool', 'Choose the type, then enter the diameter, flutes, lengths, material and coating. Tools sync to your account and live on the host: the controller has no tool table.'],
  open: ['Open a G-code file', 'In the app: choose a file from this computer or a project. It is checked by the sanitiser and pre-scanned for tool changes before anything else. This preview uses the sample file.'],
};
function closeDialog() { clearInterval(flashTimer); $('#dialog-wrap').hidden = true; $('.dialog').classList.remove('wide'); $('#dialog-action').disabled = false; returnFocus?.focus?.(); }
function createCopyForm(kind, value, content, action) {
  const project = kind === 'new-project';
  const title = project ? 'Create a project' : kind === 'fork' ? `Make ${value} your own` : 'Describe your machine';
  $('#dialog-title').textContent = title;
  content.append(P(project ? 'An example project in this session. No account storage is connected.' : 'This template is an example, not a validated preset. Its source, revision and controller compatibility need review before a usable template ships.'));
  const input = h('input', { maxlength: '60' }); input.value = project ? 'New workshop project' : kind === 'fork' ? `My ${value}` : 'My custom router';
  content.append(h('label', { class: 'field' }, h('span', { text: project ? 'Project name' : 'Your machine name' }), input));
  content.append(P('No settings, homing or safety confirmations are copied.'));
  action.hidden = false; action.textContent = project ? 'Create example project' : 'Create example copy';
  action.onclick = () => {
    const name = input.value.trim(); if (!name) { input.focus(); return; }
    if (project) $('.project-name').textContent = name; else { $('#my-machine-name').textContent = name; $('#editing-context').textContent = `Editing ${name}, connected to Workshop router. Drafts never retarget the connection.`; }
    closeDialog(); notify('Example created. No controller or cloud data changed.');
  };
}

function dialog(kind, value) {
  returnFocus = document.activeElement; closeMenu(); clearInterval(flashTimer);
  $('.dialog').classList.remove('wide');
  const content = $('#dialog-content'); const action = $('#dialog-action');
  content.replaceChildren(); action.hidden = true; action.disabled = false; action.onclick = null; $('#dialog-cancel').textContent = 'Close';
  if (kind === 'fork' || kind === 'custom' || kind === 'new-project') {
    createCopyForm(kind, value, content, action);
  } else if (kind === 'changes') {
    $('#dialog-title').textContent = 'Review draft changes';
    content.append(P('One reviewable changeset, in this preview’s memory only. There is no Apply in Phase 1.'));
    if (!drafts.size) content.append(P('No saved draft entries. Select an input or motor and save its proposed settings.'));
    for (const [id, v] of drafts) {
      const card = h('section', { class: 'change-card' }, h('h3', { text: id === 'xmin' ? 'X-min and the shared switch contact' : `Motor ${id.slice(-1)} · ${v.axis}` }));
      if (id === 'xmin') card.append(P(`On controller: not read. Proposed: ${v.function} · ${v.contact}`), P('Affected inputs: X-min, X-max, Y-min, Y-max, Z-min, Z-max, A-min, A-max. All eight need wiring review.'));
      else card.append(P(`Example controller snapshot: 40 mm/rev. Draft: ${v.travel} mm/rev · ${v.angle}° · ${v.microsteps} microsteps.`), P(`${v.frame} · nameplate current ${v.current ? `${v.current} A` : 'not recorded'}.`));
      content.append(card);
    }
    if (drafts.size) { action.hidden = false; action.textContent = 'Clear example draft'; action.onclick = () => { clearDrafts(); closeDialog(); notify('Example draft cleared. Controller data is unchanged.'); }; }
  } else {
    const texts = explanations[kind] ?? ['Coming in a later increment', 'This is a static interaction study.'];
    $('#dialog-title').textContent = texts[0]; content.append(...texts.slice(1).map(P));
  }
  $('#dialog-wrap').hidden = false; $('#close-dialog').focus();
}

const icon = () => { const e = s('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'aria-hidden': 'true' }); e.append(s('path', { d: 'm12 3 10 18H2Z M12 9v5m0 3v1' })); return e; };
const callout = (strong, rest, danger = false) => h('div', { class: `callout${danger ? ' danger' : ''}` }, icon(), h('div', {}, h('strong', { text: strong }), ` ${rest}`));
const facts = (a, b, c, { left = 'On the board', right = 'Installing' } = {}) => h('div', { class: 'update-facts' }, h('div', {}, h('span', { text: left }), h('strong', { text: a })), h('div', {}, h('span', { text: right }), h('strong', { text: b })), h('div', {}, h('span', { text: 'Hardware' }), h('strong', { text: c })));

// Firmware update: a guided, simulated flow. Flashing is its own reviewed
// phase (a confined AVR109 flasher beside the serial transport).
const updateSteps = ['Back up', 'Update mode', 'Write', 'Verify', 'Reconnect', 'Compare', 'Restore'];
const postUpdateDiff = [['Switch type', 'st', 'NC', 'NO', true], ['Z-min switch', 'zsn', 'Homing + limit', 'Disabled', true], ['X maximum speed', 'xvm', '12000', '16000', false]];
let flashTimer = null;
function showBootloaderCountdown(body, action) {
  // Recovery: the firmware is not running. The bootloader listens for about
  // 4.8 s after a reset, so Run keeps calling it while the user presses.
  const count = h('strong', { class: 'countdown', text: '30' });
  body.append(callout('Unplug the USB cable and plug it back in now.', 'Pressing the board’s reset button works too. Run is already calling the bootloader, which listens for only a few seconds after power-up while its LED blinks.'),
    h('p', {}, 'Waiting for the bootloader: ', count, ' s'),
    P('The bootloader survives a failed update, so trying again always works. When it answers, Run writes the same signed build.'));
  let n = 30; flashTimer = setInterval(() => { n -= 1; count.textContent = String(n); if (n <= 0) { clearInterval(flashTimer); count.textContent = '0'; action.textContent = 'Try again'; } }, 1000);
  action.textContent = 'Bootloader answered'; action.onclick = () => openUpdate(2);
}

function offerRecovery(body, action) {
  body.append(callout('The update did not finish.', 'The board may not start normally. Your settings are safe in your account.', true),
    P('Start recovery: Run waits for the bootloader while you unplug the USB cable and plug it back in, then writes the same signed build again. Your backup from today is offered after a successful update.'));
  action.textContent = 'Start recovery'; action.onclick = () => openUpdate(1, 'reset');
}

function setUpdateTitle() {
  $('#dialog-title').textContent = st.fwOld || st.switchCheck || st.scenario === 'outdated' ? 'Update this board’s firmware' : 'Firmware update steps';
}

function offerBackup(body, action) {
  body.append(facts(st.fwOld ? '440.20' : '450.01', '450.01', 'v8 · TG-8-0412'),
    P(st.fwOld ? 'Run needs firmware 450.01 or newer to run jobs, jog and change settings, because older versions do not report the planner queue that Run uses to stream safely. Your board can still connect, be viewed and backed up.' : 'This board already runs 450.01. These are the steps an update follows.'),
    P('First, Run reads every setting from the board and saves it to your account as “Before update to 450.01”. Reading changes nothing on the board.'));
  action.textContent = 'Back up and continue'; action.onclick = () => openUpdate(1);
}

function openUpdate(step = 0, mode = '') {
  if ($('#dialog-wrap').hidden) returnFocus = document.activeElement;
  clearInterval(flashTimer); closeMenu();
  $('.dialog').classList.add('wide');
  setUpdateTitle();
  const content = $('#dialog-content'); content.replaceChildren();
  const steps = h('ol', { class: 'update-steps', 'aria-label': 'Update steps' }, ...updateSteps.map((n, i) => h('li', { class: i < step ? 'done' : i === step ? 'now' : '', text: `${i + 1}  ${n}`, 'aria-current': i === step ? 'step' : null })));
  const progress = (label, ms, next, nextLabel) => {
    const bar = h('span', { style: 'width:0%' }); const text = P(`${label} · 0 %`);
    action.textContent = 'Working…'; action.disabled = true;
    let p = 0; flashTimer = setInterval(() => { p = Math.min(100, p + 4); bar.style.width = `${p}%`; text.textContent = `${label} · ${p} %`; if (p >= 100) { clearInterval(flashTimer); action.disabled = false; action.textContent = nextLabel; action.onclick = next; } }, ms);
    return [h('div', { class: 'flash-bar' }, bar), text];
  };
  const body = h('div', { class: 'update-body' });
  const action = $('#dialog-action'); action.hidden = false; action.disabled = false; $('#dialog-cancel').textContent = step === 0 ? 'Not now' : 'Close';
  if (mode === 'reset') {
    showBootloaderCountdown(body, action);
  } else if (mode === 'failed') {
    offerRecovery(body, action);
  } else if (step === 0) {
    offerBackup(body, action);
  } else if (step === 1) {
    body.append(P('Backed up 112 settings to your account: “Before update to 450.01”, today 09:41. A raw copy of the board’s settings memory is stored with it as a second recovery copy.'),
      callout('Keep the USB cable connected and the power on until the update finishes.', 'Unplugging while it writes can leave the board unable to start. If that happens, the recovery path brings it back.'),
      P('Next, Run asks the running firmware to restart into update mode. No button press is needed. Make sure the machine is idle and the spindle is off.'),
      h('button', { class: 'link', id: 'no-answer', text: 'The board is not running its firmware or does not answer' }));
    action.textContent = 'Restart into update mode'; action.onclick = () => openUpdate(2);
    setTimeout(() => $('#no-answer')?.addEventListener('click', () => openUpdate(1, 'reset')));
  } else if (step === 2) {
    body.append(P('In update mode. Checking the build: it is listed in the signed release manifest and its SHA-256 matches. Run writes the firmware page by page and never erases the whole chip, so the board keeps its settings memory.'),
      ...progress('Writing 450.01 for hardware v8', 110, () => openUpdate(3), 'Continue'),
      callout('Do not unplug the board.', 'Writing takes about a minute.'),
      h('button', { class: 'link', id: 'sim-fail', text: 'Preview what happens if writing fails' }));
    setTimeout(() => $('#sim-fail')?.addEventListener('click', () => openUpdate(2, 'failed')));
  } else if (step === 3) {
    body.append(P('Reading the firmware back and comparing it with the signed build.'), ...progress('Verifying', 50, () => openUpdate(4), 'Continue'));
  } else if (step === 4) {
    body.append(P('The board restarted. Run reconnects to the same board and identifies it again before anything else. No job, jog or setting is restored automatically.'));
    action.textContent = 'Reconnect'; action.onclick = () => { st.fwOld = false; st.switchCheck = true; $('.app').dataset.fw = 'ok'; renderAll(); openUpdate(5); };
  } else if (step === 5) {
    // After the reconnect: compare the live board with the pre-update backup.
    const table = h('table', { class: 'diff-table' }, h('thead', {}, h('tr', {}, h('th', { text: 'Setting' }), h('th', { text: 'Your backup' }), h('th', { text: 'Board now' }))),
      h('tbody', {}, ...postUpdateDiff.map(([name, key, a, b2, hot]) => h('tr', { class: hot ? 'hot' : '' }, h('td', {}, h('strong', { text: name }), h('small', { text: key })), h('td', { class: 'new', text: a }), h('td', { class: 'old', text: b2 })))));
    body.append(facts('450.01', 'Matches', 'v8 · TG-8-0412', { left: 'Board reports', right: 'Signed build' }),
      callout('Check your limit switches. The update changed the switch settings.', 'The new firmware started with default settings. A switch set to the wrong contact type can leave limits or homing not working, so jobs and jogging stay locked until your settings are restored and checked.', true),
      table);
    action.textContent = 'Continue to restore'; action.onclick = () => openUpdate(6);
    $('#dialog-cancel').textContent = 'Close, keep locked';
  } else if (step === 6 && mode !== 'restoring') {
    body.append(P(`Run restores your backup by setting name, one setting at a time, waiting for the board after each. ${postUpdateDiff.length} settings differ; the switch settings are among them. This step is required before the update is done.`),
      P('Restoring is a settings write. In the app it ships with settings writes, after Phase 1; this preview only simulates it.'));
    action.textContent = 'Restore and check'; action.onclick = () => openUpdate(6, 'restoring');
    $('#dialog-cancel').textContent = 'Close, keep locked';
  } else {
    body.append(P('Writing your settings back, then reading every setting again to confirm it matches the backup.'),
      ...progress('Restoring and reading back', 60, () => { closeDialog(); setScenario('identified'); notify('Restored and checked: all 112 settings match your backup. Jobs and jogging are no longer locked by the update.'); }, 'Done: all settings match'));
  }
  content.append(steps, body);
  $('#dialog-wrap').hidden = false; $('#close-dialog').focus();
}
for (const b of $$('[data-dialog]')) b.addEventListener('click', () => dialog(b.dataset.dialog));
for (const b of $$('[data-view]')) b.addEventListener('click', () => view(b.dataset.view));
$('#close-dialog').addEventListener('click', closeDialog);
$('#dialog-cancel').addEventListener('click', closeDialog);
$('#load-file').addEventListener('click', () => dialog('open'));
$('#empty-open').addEventListener('click', () => loadFile());
$('#scenario-action').addEventListener('click', () => {
  const sc = st.scenario;
  if (sc === 'idle') { view('configure'); selectCtab('wiring'); dialog('changes'); }
  else if (sc === 'identified') view('configure');
  else if (sc === 'disconnected') dialog('connection');
  else if (st.switchCheck) openUpdate(6);
  else if (sc === 'outdated') openUpdate();
  else dialog('recovery');
});

// ---------- Account menu ----------
function closeMenu() { $('#account-menu').hidden = true; $('#account-button').setAttribute('aria-expanded', 'false'); }
$('#account-button').addEventListener('click', (e) => { e.stopPropagation(); const open = $('#account-menu').hidden; $('#account-menu').hidden = !open; $('#account-button').setAttribute('aria-expanded', String(open)); if (open) $('#account-menu .menu-item').focus(); });
document.addEventListener('click', (e) => { if (!$('#account-menu').contains(e.target)) closeMenu(); });
$('#sign-out').addEventListener('click', () => { closeMenu(); notify('Example only: signing out keeps local preparation working. Pause and Stop job are never affected.'); });

// ---------- Pause / Stop / Escape ----------
function pauseFeedback() {
  notify({
    disconnected: 'Not connected: Pause was not delivered.', identified: 'Paused: the machine was idle, nothing changed. (Demo)', idle: 'Paused: the machine was idle, nothing changed. (Demo)', outdated: 'Paused: the machine was idle, nothing changed. (Demo)',
    running: 'Pause sent. Waiting for the controller to report the hold. (Demo: nothing moved)', toolchange: 'Pause sent. The job is already waiting for a tool change.', held: 'Already paused, and the spindle is still on. Use Stop job to end with the spindle off.',
    lost: 'Pause NOT DELIVERED: the connection is lost. Use your E-stop if the machine may be moving.', orphaned: 'Pause sent. Motion is still unconfirmed; use your E-stop if needed.',
  }[st.scenario]);
}
$('#pause').addEventListener('click', pauseFeedback);
$('#stop').addEventListener('click', () => notify(st.scenario === 'lost' || st.scenario === 'disconnected' ? 'Stop job NOT DELIVERED. Use your E-stop if needed.' : 'Stop job sent. A request is not proof that the machine or spindle stopped. (Demo)'));
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') { pauseFeedback(); if (!$('#dialog-wrap').hidden) closeDialog(); closeMenu(); } }, true);

// ---------- Theme ----------
$('#theme').addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme !== 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('#theme').setAttribute('aria-label', `Switch to ${dark ? 'light' : 'dark'} theme`);
});
new MutationObserver(() => refreshScenes()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

// ---------- Boot ----------
function renderAll() {
  renderStrip(); renderPosition(); renderJob(); renderSpindle(); renderTimeline(); renderGcode(); renderLive();
  renderSetup(); renderTools(); renderAnalyze(); renderFirmware(); renderBackups(); renderProjects();
  $('#sec-toolchange').hidden = st.scenario !== 'toolchange';
  refreshScenes(true);
}
$('#scenario').addEventListener('change', (e) => { setScenario(e.target.value); view('run', false); history.pushState(null, '', `#${st.scenario}`); });
window.addEventListener('popstate', () => view(location.hash.slice(1), false));
seedDraft();
renderMachines();
setScenario('idle');
view(location.hash.slice(1) || 'run', false);
// Review hooks for the capture harness only.
window.reviewApi = { setScenario, view, selectCtab, selectTab, setDock, openUpdate, importFixture, features, state: st };
