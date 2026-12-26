import { setup, machine, progressAt, operations, job, opById } from './job.mjs';
import { Scene } from './scene.mjs';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const NS = 'http://www.w3.org/2000/svg';
function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (v == null || v === false) continue; if (k === 'class') e.className = v; else if (k === 'style') e.style.cssText = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v === true ? '' : v); }
  for (const k of kids.flat()) if (k != null) e.append(typeof k === 'string' ? document.createTextNode(k) : k);
  return e;
}
function s(tag, attrs = {}) { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; }
const nf = (n, d = 0) => n.toLocaleString('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/,/g, ' ');
const mmss = (sec) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;

// ---------- State ----------
const st = {
  scenario: 'idle', loaded: true, f: 1, playing: false, coolant: 'none', advOp: 'pocket',
  opTools: Object.fromEntries(operations.map((o) => [o.id, o.tool])), toolFilter: 'all', tool: 'T1',
  filter: 'all', ctab: 'wiring', against: 'backup', fwOld: false, zero: 'front-left',
};
const LIVE = new Set(['running', 'held', 'toolchange', 'lost']);
const liveF = { running: 0.35, held: 0.35, lost: 0.35, toolchange: (job.changeSeconds * 2 + opById.drill.seconds) / job.seconds - 0.0005 };
const effectiveOp = (op) => ({ ...op, tool: st.opTools[op.id] });

// ---------- Scenes ----------
const sceneState = {
  setup, machine,
  removal: () => (st.loaded ? progressAt(st.f).map(({ op, upto }) => ({ op: effectiveOp(op), upto })) : []),
  paths: () => (st.loaded ? progressAt(st.f).map(({ op, upto }) => ({ op: effectiveOp(op), upto, emphasis: (upto > 0 && upto < 1) || (st.f >= 1 && op.id === st.advOp) })) : []),
  toolAt: () => currentTool()?.pos,
  activeTool: () => currentTool()?.tool,
};
function currentTool() {
  if (!st.loaded || (st.f >= 1 && !LIVE.has(st.scenario))) return null;
  let prev = null;
  for (const { op, upto } of progressAt(st.f)) {
    if (upto > 0 && upto < 1) return { pos: op.moves[Math.floor(upto * (op.moves.length - 1))], tool: st.opTools[op.id] };
    if (upto === 0) { if (!prev) return null; const m = prev.moves.at(-1); return { pos: [m[0], m[1], 5], tool: st.opTools[prev.id] }; }
    prev = op;
  }
  return null;
}
const runScene = new Scene($('#run-canvas'), sceneState); runScene.fitTarget = 'stock';
const setupScene = new Scene($('#setup-canvas'), { ...sceneState, removal: () => [], paths: () => [], toolAt: () => null });
const projectScene = new Scene($('#project-canvas'), { ...sceneState, setup: new Proxy(setup, { get: (t, k) => (k === 'clamps' ? false : t[k]) }), removal: () => progressAt(1).map(({ op }) => ({ op: effectiveOp(op), upto: 1 })), paths: () => [], toolAt: () => null });
projectScene.compact = true; projectScene.fitTarget = 'stock'; projectScene.layers = { bed: false, fixture: false, stock: true, path: false }; projectScene.mode = 'result'; projectScene.zoom = 1.15;
projectScene.drawZero = () => {};
const scenes = [runScene, setupScene, projectScene];
const refreshScenes = (geometry = false) => { for (const sc of scenes) { if (geometry) sc.heights = null; sc.render(); } };

// ---------- Toast ----------
let toastTimer;
function notify(text) { clearTimeout(toastTimer); $('#toast').textContent = text; toastTimer = setTimeout(() => { $('#toast').textContent = ''; }, 5000); }

// ---------- Scenarios ----------
const scenarios = {
  disconnected: { state: 'Not connected', pill: ['Offline', ''], text: 'Projects, setup and the preview work offline', head: 'Your machine is not connected.', copy: 'Projects, setup and the preview work offline. Connecting is a separate, signed-in step.', action: 'How connecting works' },
  identified: { state: 'Connected · read only', pill: ['Read only', 'live'], text: 'Phase 1: positions and settings are read, nothing is written', head: 'TinyG identified. Inspect before you operate.', copy: 'Phase 1 is read-only: positions and settings are read and nothing is written.', action: 'Open the board' },
  idle: { state: 'Machine idle', pill: ['Needs review', 'warn'], text: '1 setting differs from your profile', head: 'Your machine profile differs from the board.', copy: 'Motor 1 travel: your profile says 20 mm per revolution, the board reads 40. Nothing has been applied.', action: 'Review difference' },
  outdated: { state: 'Firmware out of date', pill: ['Update needed', 'warn'], text: 'Firmware 440.20 · jobs, jogging and settings changes are locked', head: 'This board runs firmware older than Run supports.', copy: 'Firmware 440.20 can connect, be viewed and backed up. Jobs, jogging and settings changes unlock after the update to 450.01.', action: 'Review the update' },
  running: { state: 'Job running', pill: ['Later phase', ''], text: '', head: '', copy: '', action: '' },
  toolchange: { state: 'Waiting for a tool change', pill: ['Job waiting', 'warn'], text: 'Stopped before line 71 · T5 to T1', head: '', copy: '', action: '' },
  held: { state: 'Paused · spindle still on', pill: ['Later phase', ''], text: '', head: '', copy: '', action: '' },
  lost: { state: 'Connection lost', pill: ['Not delivered', 'danger'], text: 'Last report 8 s ago · positions are not live', head: 'Machine state is unknown. Use the physical E-stop if needed.', copy: 'Pause and Stop stay reachable, but delivery cannot be confirmed. The positions shown are from the last report.', action: 'Recovery details' },
  orphaned: { state: 'Motion unconfirmed', pill: ['Orphaned motion', 'danger'], text: 'Position not trusted · use your E-stop if needed', head: 'A connection is not proof of a safe machine.', copy: 'Something may still be running from an earlier session. No job may start; Pause and Stop stay available.', action: 'Recovery details' },
};

export { $, $$, h, s, nf, mmss, st, LIVE, liveF, effectiveOp, currentTool, runScene, setupScene, refreshScenes, notify, toastTimer, scenarios };
