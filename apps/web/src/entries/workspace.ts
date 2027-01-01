import {stripMachine} from '../workspace/run/reviewedRun.ts';
import { serveFirmwareCatalog } from '../live/firmwareCatalog.ts';
/**
 * Entry point for https://run.synthetos.com/ (the workspace page).
 *
 * Claims the two Trusted Types policy names as its first statement
 * (security/tt.ts; imported modules evaluate earlier, see there), then
 * starts the build channel (channel/channel.ts: nothing in a release build;
 * the bench build refuses any host but localhost and marks the page, P1-00),
 * hydrates the workspace shell that the build prerendered into index.html
 * (Stage 1: workspace/AppShell.ts, one page that never reloads), wires the
 * theme toggle, loads the local libraries, starts `machine.worker` (P0-14)
 * and mounts LIVE entry (P1-05, live/mount.ts), the session owner that
 * publishes into the workspace model. The stop controls (P1-06: the W2 button,
 * Escape, the cross-tab requests and the observer panel) start before
 * hydration, and hydration runs guarded, so a rendering failure cannot
 * remove them (live/stopBoot.ts). The G-code preview (TB-03)
 * starts `gcode.worker` on its first file; that worker has no transport. Entries must never import @synthetos/testkit
 * (RUN_PLAN §5.3, enforced from P0-02).
 */
import { installTrustedTypes } from '../security/tt.ts';
import { h, hydrate } from 'preact';
import { signal } from '@preact/signals';
import { checkBuildInfo } from '../build-info/buildInfo.ts';
import { watchBuildFreshness } from '../build-info/freshness.ts';
import { startBuildChannel } from '../channel/channel.ts';
import { fetchIndexHtml, postConsole } from '../cloud/benchIndex.ts';
import { watchConsoleFeed } from '../channel/consoleFeed.ts';
import { gcodeWorkerSpawner } from '../gcode-worker/spawn.ts';
import { carveWorkerSpawner } from '../carve-worker/spawn.ts';
import { callMachineWorker, startMachineWorker } from '../machine-worker/client.ts';
import { RPC_VERSION } from '../machine-worker/rpc.ts';
import { browserLocks, openStopChannel } from '../machine-worker/stopChannel.ts';
import { mountLiveEntry } from '../live/mount.ts';
import { readBenchConsoleText } from '../live/transcriptDownload.ts';
import { renderGuarded, startStopPaths } from '../live/stopBoot.ts';
import type { Timers } from '../live/tabStop.ts';
import type { LiveMarkerView } from '../preview/PreviewPanel.tsx';
import { startTheme } from '../theme/theme.ts';
import { AppShell } from '../workspace/AppShell.ts';
import { pairingSpawner } from '../pendant-worker/spawn.ts';
import { mountPendant } from '../live/pendantOwner.ts';
import { createWorkspaceModel } from '../workspace/model.ts';
import { watchReviewReads } from '../workspace/settings/reviewReads.ts';
import { watchBoardChange } from '../workspace/settings/boardChange.ts';
import { mountLibrarySync } from '../workspace/cloud/mount.ts';
import { loadStoredLibraries } from '../workspace/storage.ts';
import { documentBoundary, storageReady } from '../memberScope.ts';
import { liveNow } from '../workspace/liveNow.ts';
import { watchAccount } from '../live/account.ts';
import '../styles/base.css';
import '../styles/workspace.css';
import '../styles/readout-field.css';
import '../styles/strip-fit.css';
import '../pendant/pairing.css';
import '../styles/job-status.css';
import '../styles/gcode-list.css';
import '../styles/features.css';
import '../styles/project-zip.css';
import '../styles/project-tabs.css';
import '../styles/gate.css';
import '../styles/wizard.css';
import '../styles/analyze.css';
import '../styles/job-steps.css';
import '../styles/job-layout.css';
import '../styles/position.css';
import '../styles/jog-rotary.css';
import '../styles/jog-no-z.css';
import '../styles/run-panel.css';
import '../styles/job-panel.css';
import '../styles/stock-panel.css';
import '../styles/zero-panel.css';
import '../styles/overrides.css';
import '../styles/timeline.css';
import '../styles/live-job.css';
import '../styles/done-mark.css';
import '../styles/zebra.css';
import '../styles/viewer-bar.css';
import '../styles/insight.css';
import { installTipPlacement } from '../workspace/tipPlacement.ts';

const trustedTypes = installTrustedTypes();

const root = document.getElementById('app');
if (root === null) {
  throw new Error('run: #app root element is missing from the page');
}
const build = checkBuildInfo(__RUN_BUILD__);
const previousSession = signal(false);
// P1-07: the live position marker (machine position from the board's reports), drawn by the preview, set by LIVE entry.
const marker = signal<LiveMarkerView | null>(null);
// The document-lifetime session model the views read (workspace/model.ts).
const model = createWorkspaceModel();
// Pending settings changes belong to one board: discarded when another connects (Board settings spec §5.2).
watchBoardChange(model.live);
watchReviewReads(model);

// Stop controls (P1-06), before anything that could fail, hydration included: Pause, Escape and the
// cross-tab requests are never gated, and a rendering failure cannot remove them (SAFETY §4.3).
const timers: Timers = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) };
let worker: Worker | null = null;
// This page load's token: its machine worker carries it in its name and in an owner lock (ownerLock.ts).
const tabToken = crypto.randomUUID();
const { stopControls, watcher } = startStopPaths({
  target: { addEventListener: (type, listener, options) => addEventListener(type, listener, options) },
  channel: openStopChannel(),
  locks: browserLocks(),
  owner: tabToken,
  timers,
  newId: () => crypto.randomUUID(),
  pauseOwnWorker: () => {
    if (worker !== null) void callMachineWorker(worker, { v: RPC_VERSION, kind: 'intent', intent: 'feedhold' });
  },
  stopJobOwnWorker: (press) => {
    if (worker !== null) void callMachineWorker(worker, { v: RPC_VERSION, kind: 'intent', intent: 'stopJob', ...(press === undefined ? {} : { press }) });
  },
});
storageReady.value = false;
renderGuarded(
  () =>
    hydrate(
      h(AppShell, {
        build,
        model,
        previousSession,
        stop: stopControls.view,
        onPause: () => stopControls.pause(),
        onStopJob: () => stopControls.stopJob(),
        role: stopControls.role,
        liveTab: stopControls.liveState,
        onPauseRequest: () => stopControls.pause(),
        onStopJobRequest: () => stopControls.stopJob(),
        onDismissReleased: () => watcher.dismissReleased(),
        spawn: gcodeWorkerSpawner(trustedTypes),
        spawnCarve: carveWorkerSpawner(trustedTypes),
        pairTicket: mountPendant(stopControls.liveState, pairingSpawner(trustedTypes),
          {view:model.live,locks:stopControls.role,machine:stripMachine,worker:()=>worker}),
        marker,
      }),
      root,
    ),
  (error) => console.error('run: the workspace shell failed to render; Escape and the cross-tab stop still work', error),
);
// After hydration, so the bench marking of the version chip is not reconciled away; before the worker starts.
const channel = startBuildChannel(document);
installTipPlacement(document);

// A macOS Control-click can arrive as button zero before the native menu opens.
// Keep stop-class buttons live and leave ordinary input editing alone.
const motionControl = [
  'button[data-machine-control]:not([data-output-off],[data-machine-control="stop"],[data-machine-control="job-pause"],[data-machine-control="job-stop"])',
  'button[data-action^="probe-"]:not([data-action="probe-cancel"],[data-action="probe-close"])',
  'button[data-action="motion-confirm"]',
].join(',');
// Pause and Stop already act on pointerdown. Click-only output and cancellation
// controls also need the browser's separate event for non-left buttons.
const stopClick = 'button[data-output-off],button[data-action="probe-cancel"],button[data-action="probe-close"],button[data-action="motion-cancel"],button[data-action="flash-cancel"],button[data-action="banner-cancel"]';
document.addEventListener('auxclick', e => {
  const control = e.target instanceof Element ? e.target.closest(stopClick) : null;
  if (!(control instanceof HTMLButtonElement) || control.disabled) return;
  e.preventDefault();
  control.click();
}, true);
document.addEventListener('contextmenu', e => {
  if (!(e.target instanceof Element)) return;
  const control = e.target.closest(stopClick);
  if (control || e.target.closest(motionControl)) e.preventDefault();
  // On macOS Control + primary button produces a menu instead of click/auxclick.
  if (control instanceof HTMLButtonElement && e.ctrlKey && e.button === 0) control.click();
}, true);
document.addEventListener('click', e => {
  if (e.ctrlKey && e.detail && e.target instanceof Element && e.target.closest(motionControl)) {
    e.preventDefault();
    e.stopPropagation();
  }
}, true);
// Bench only: the owner rebuilds often, so an open tab learns when the server has a newer build (it never reloads itself).
if (channel.kind === 'bench') {
  watchBuildFreshness(document.querySelector('[data-version]'), build, { fetchHtml: fetchIndexHtml, setInterval: (fn, ms) => window.setInterval(fn, ms), clearInterval: (h) => window.clearInterval(h as number) });
  // Bench only: the wire transcript goes to the bench server's /console route, readable on this computer without the browser.
  watchConsoleFeed({
    read: () => readBenchConsoleText(worker, callMachineWorker),
    post: postConsole,
    setInterval: (fn, ms) => window.setInterval(fn, ms),
    clearInterval: (h) => window.clearInterval(h as number),
  });
}
worker = startMachineWorker(trustedTypes, tabToken);
if (worker !== null) serveFirmwareCatalog(worker);

// LIVE entry (P1-05): the D1 sign-in gate, the signed advisory, C1, W6. UI/auth layer only.
async function startWorkspace(): Promise<void> {
  const boundary = documentBoundary(() => liveNow(model), loadStoredLibraries, () => location.reload());
  await watchAccount(boundary, channel.kind === 'bench' ? 'bench' : 'site');
  mountLibrarySync(model);
  startTheme();
  await mountLiveEntry({ channel, appSha: build.sha, worker, model, previousSession, stopControls, marker });
}
void startWorkspace()
  .catch(() => undefined)
  .finally(() => {
    document.documentElement.dataset['ready'] = 'true';
  });
import '../styles/check-card.css';
