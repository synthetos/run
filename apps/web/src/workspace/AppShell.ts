import { currentBlock, blockAction } from './ControlBlockCard.tsx';
import { ProjectSetupChoice } from '../projects/ProjectSetupChoice.tsx';
import { DialogWrap } from './dialogs/DialogWrap.tsx';
/**
 * The workspace shell (Stage 1; WORKSPACE_TENETS 1, WORKSPACE_SPEC): one
 * page that never reloads or scrolls.
 *
 * - Top: the top bar (brand,
 *   breadcrumb, theme toggle, account menu with its sync badge), and the
 *   machine strip (state, readouts, Pause and Stop job in a fixed place).
 * - Left rail: Job, Library, Board, Projects,
 *   Analyze, Settings, Safety. Switching views only toggles `hidden`: every
 *   view stays mounted, so the worker, the connection, the preview and the
 *   reads are never torn down, and nothing navigates.
 * - The LOST and STALE banners (W3, W4), the observer panel (another tab
 *   controls a machine) and the advisory banner sit above every view.
 *
 * Prerendered into index.html (no model, no worker: Pause and Stop job are
 * disabled and say why) and hydrated by the workspace entry.
 */
import { BrandLockup } from '../brand/BrandLockup.tsx';
import { SignInGate, pageGate } from '../gate/SignInGate.tsx';
import { retired, storageReady } from '../memberScope.ts';
import { useShellLock } from '../gate/useShellLock.ts';
import { SetupWizard, wizardShowing } from '../wizard/SetupWizard.tsx';
import { LibrarySyncNotice } from './cloud/SyncNotice.tsx';
import { DrawingWorker } from '../gcode-worker/drawingClient.ts';
import { h, type ComponentChild } from 'preact';
import { useMemo } from 'preact/hooks';
import { computed, type ReadonlySignal } from '@preact/signals';
import { useRotaryProfile } from './rotaryProfile.ts';
import { screenLock } from '../machine-worker/wakeLock.ts';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { STOP_TEXT, w29 } from '@synthetos/safety';
import { type BuildInfo, versionLabel } from '../build-info/buildInfo.ts';
import type { WorkerLike } from '../gcode-worker/client.ts';
import type { CarveWorkerLike } from '@synthetos/gcode-view';
import { OverlayBanners } from '../machine-ui/OverlayBanners.tsx';
import type { LiveMarkerView } from '../preview/PreviewPanel.tsx';
import { machineLabel, type StopBarView } from '../shell/SafetyBar.tsx';
import { signalText } from '../shell/signal.tsx';
import { THEME_TOGGLE_ATTR } from '../shell/SiteHeader.tsx';
import type { TabRole } from '../live/tabStop.ts';
import { Icon, type IconName } from './icons.ts';
import { AccountMenu, accountMenuProps } from './AccountMenu.tsx';
import { stripMachine } from './run/reviewedRun.ts';
import { selectedMachine } from './library.ts';
import { MachineStrip } from './MachineStrip.ts';
import { accountIdentity } from '../live/account.ts';
import { PendantChip } from '../pendant/PendantChip.tsx';
import { pendantView } from '../pendant/pendantView.ts';
import { eligible } from '../pendant/sessionGuard.ts';
import { INITIAL_LIVE_VIEW, portOpen, type LiveView, type WorkspaceModel } from './model.ts';
import { stripStatus } from './status.ts';
import { resumeAction } from './resumeAction.ts';
import { FirmwareOffer } from './FirmwareOffer.ts';
import { BoardView } from './views/BoardView.tsx';
import { boardTab, viewRequest } from './boardNavigation.ts';
import { observingElsewhere } from './tabControl.ts';
import { UnknownModal } from './unknownModal.ts';
import { lazyView } from './lazyView.tsx';
import { jobStep, librarySection, uiLevel, type LibrarySection } from './jobWorkflow.ts';
import { SafetyView } from './views/OtherViews.tsx';
import { useAnalysis } from './views/useAnalysis.ts';
import { JobView } from './views/JobView.ts';
import { noticeAction } from './controlBlock.ts';
import { eventNotice, type EventNotice } from '../report/notice.ts';
import { ReportDialog } from '../report/ReportDialog.tsx';
import { openReport } from '../report/state.ts';
import { ReviewExits } from './reviewExits.ts';
import { belowStrip } from './ui.ts';
import { LevelSwitch } from './LevelSwitch.tsx';
import { readStored, writeStored } from './storage.ts';
import { ConnectNotice } from './views/RunView.tsx';
import { pressHandlers } from './pressAction.ts';

export type ViewId = 'job' | 'library' | 'board' | 'projects' | 'analyze' | 'settings' | 'safety';

export const VIEWS: readonly { readonly id: ViewId; readonly label: string; readonly icon: IconName; readonly bottom?: boolean }[] = [
  { id: 'job', label: 'Job', icon: 'setup' },
  { id: 'library', label: 'Library', icon: 'materials' },
  { id: 'board', label: 'Board', icon: 'board' },
  { id: 'projects', label: 'Projects', icon: 'projects' },
  { id: 'analyze', label: 'Analyze', icon: 'analyze' },
  { id: 'settings', label: 'Preferences', icon: 'settings', bottom: true },
  { id: 'safety', label: 'Safety', icon: 'safety' },
];

export interface AppShellProps {
  readonly build: BuildInfo;
  readonly model?: WorkspaceModel;
  readonly previousSession?: ReadonlySignal<boolean>;
  /** P1-06: the stop controls' state. Absent in the prerendered page (Pause and Stop job stay disabled). */
  readonly stop?: ReadonlySignal<StopBarView>;
  readonly onPause?: () => void;
  readonly onStopJob?: () => void;
  /** The observer role of this tab (another tab controls a machine), and its requests. */
  readonly role?: ReadonlySignal<TabRole>;
  readonly liveTab?: ReadonlySignal<boolean>;
  readonly onPauseRequest?: () => void;
  readonly onStopJobRequest?: () => void;
  /** NEEDS_REVIEW's "Review": opens the Board view's settings compare (OD-13 §5). Set by the shell itself. */
  readonly onReview?: () => void;
  readonly onDismissReleased?: () => void;
  /** Starts `gcode.worker` for the preview; null in the prerendered page. */
  readonly spawn?: (() => WorkerLike) | null;
  /** Starts the carve worker for the 3D preview's stock carving (carve-worker/spawn.ts); null or absent for none. */
  readonly spawnCarve?: (() => CarveWorkerLike) | null;
  readonly marker?: ReadonlySignal<LiveMarkerView | null>;
}

function useJobLock(view: typeof INITIAL_LIVE_VIEW): void {
  const snapshot = view.message?.snapshot;
  const phase = snapshot?.job?.phase;
  const interrupted = snapshot?.overlays.some(o => o === 'FAULT' || o === 'LOST') === true;
  useEffect(() => {
    screenLock.observe(phase, snapshot?.overlays ?? []);
  }, [phase, interrupted, snapshot?.job?.endedAt]);
  useEffect(() => {
    const visible = () => { if (!document.hidden) void screenLock.visible(); };
    document.addEventListener('visibilitychange', visible);
    return () => document.removeEventListener('visibilitychange', visible);
  }, []);
}

function pendantSlot(props: AppShellProps & { readonly stopsOnly: boolean }): ComponentChild {
  const model = props.model;
  if (!model || props.stopsOnly || retired.value || typeof location === 'undefined') return null;
  const subject = eligible(location.hostname, accountIdentity.value);
  if (!subject) return null;
  return h(PendantChip, {
    key: subject,
    subject,
    read: () => pendantView(model.live.peek(), props.stop?.peek().band ?? null, performance.now()),
    subscribe: sample => model.live.subscribe(sample),
  });
}

function Strip(props: AppShellProps & { readonly stopsOnly: boolean; readonly gatedStop: boolean }): ComponentChild {
  const view = props.model?.live.value ?? INITIAL_LIVE_VIEW;
  useJobLock(view);
  useRotaryProfile(props.model?.actions.value, view.message?.snapshot);
  const resume = resumeAction(props.model);
  const status = retired.value ? stripStatus(view, null) : stripStatus(view, stripMachine.value.name, stripMachine.value.coolant);
  const actions = props.model?.actions.value ?? null;
  const connection = actions !== null && portOpen(view) ? { onDisconnect: actions.disconnect, refused: view.disconnectRefused } : null;
  return h(MachineStrip, {
    pendant: pendantSlot(props),
    stopsOnly: props.stopsOnly,
    // Only the local open-port branch renders Disconnect. An observer must never unlock Connect.
    gatedDisconnect: props.gatedStop && connection !== null,
    connection,
    // While no port is open the Connect flow sits here, beside the state (owner, 2026-11-03), not in the machine pane.
    ...(connection === null ? { connect: h(ConnectNotice, { model: props.model ?? null, compact: true }) } : {}),
    status,
    ...stripControls(props, view, resume),
  });
}

// Keep dismissal independent. Explicit acknowledgement starts the same
// worker verification as the Position card, without a preliminary OK.
function faultAction(kind: EventNotice['kind'], model: AppShellProps['model'], dismiss: () => void): ComponentChild {
  const action = noticeAction(kind, currentBlock(model));
  if (!action || !model) return null;
  const actions = model.actions.value;
  if (action.id === 'ack-fault' ? !actions?.ackFault : !actions?.motion) return null;
  return h('button', { type: 'button', class: 'small', 'data-action': 'notice-' + action.id,
    ...(action.id === 'clear-alarm' ? { 'data-machine-control': 'clear-alarm' } : {}),
    onClick: () => { dismiss(); blockAction(action.id, model); } }, action.label);
}

function Banners(props: AppShellProps & { readonly view: ViewId }): ComponentChild {
  const view = props.model?.live.value ?? null;
  const snapshot = view?.message?.snapshot ?? null;
  const role = props.role?.value ?? null;
  const live = props.liveTab?.value === true && !view?.message?.observer;
  const notice = eventNotice(snapshot);
  const [seen, setSeen] = useState<string | null>(null);
  // "Don't show this again" for an informational notice, per kind, in this browser (owner, 2026-11-04).
  const [hidden, setHidden] = useState<readonly string[]>([]);
  const loaded = storageReady.value;
  useLayoutEffect(() => {
    if (loaded) setHidden(readStored('notice-hidden', (v): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')) ?? []);
  }, [loaded]);
  const hide = (kind: string): void => {
    const next = [...new Set([...hidden, kind])];
    setHidden(next);
    writeStored('notice-hidden', next);
  };
  const noticeKey = notice === null ? null : `${notice.kind}:${notice.title}:${notice.detail}`;
  // Owner, 2026-11-04 (OD-16): messages that ask for action are one modal below the strip, not full-width bars.
  // The strip and Pause and Stop job stay uncovered; the modal hides itself when it has nothing to say.
  const modal = () => h(
    DialogWrap,
    { class: 'dialog-wrap confirm-modal banner-modal', role: 'presentation', setup: belowStrip },
    h(
      'div',
      { class: 'dialog banner-stack', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': 'Machine message' },
      h(OverlayBanners, { snapshot, staleElapsedMs: view?.staleSince === null || view?.staleSince === undefined ? 0 : Date.now() - view.staleSince }),
      // Never a trap (amendment 2026-11-02): UNKNOWN comes with its ways out; so does NEEDS_REVIEW (OD-13 §5).
      h(ReviewExits, { model: props.model ?? null, onReview: props.onReview ?? (() => undefined) }),
      // After a reconnect: one question, in the Job view where motion happens (unknownModal.ts). Elsewhere (a firmware
      // update's reconnect in Board → Firmware) the strip says "Position not verified" and the question waits for Job.
      props.view === 'job' ? h(UnknownModal, { model: props.model ?? null }) : null,
      notice === null || noticeKey === seen || hidden.includes(notice.kind)
        ? null
        : h(
            'div',
            { class: 'event-notice', role: 'status', 'data-event-notice': notice.kind },
            h('span', { class: 'event-icon', 'aria-hidden': 'true' }, Icon('hazard', 16)),
            h('p', null, h('strong', null, notice.title), ' ', notice.detail),
            h('div', { class: 'notice-actions' }, h('button', { type: 'button', class: 'small', 'data-action': 'report-event', onClick: () => openReport({ origin: 'notice', event: notice.event }) }, Icon('flag', 14), 'Report this'), h('label', { class: 'check notice-hide' }, h('input', { type: 'checkbox', 'data-action': 'hide-notice', onChange: (e: Event) => { if ((e.currentTarget as HTMLInputElement).checked) hide(notice.kind); } }), ' Don’t show this again'),
              faultAction(notice.kind, props.model, () => setSeen(noticeKey)), h('button', { type: 'button', class: 'small primary', 'data-action': 'dismiss-notice', onClick: () => setSeen(noticeKey) }, 'OK')),
          ),
      releasedBanner(role, live, props),
    ),
  );
  return h(
    'div',
    { class: 'banners', 'data-region': 'overlay-banners' },
    modal(),
    observerBanner(role, live, props),
  );
}

/** The top bar: brand, breadcrumb, level switch, theme toggle and the account menu. */
function TopBar(p: { readonly locked: boolean; readonly model: WorkspaceModel | undefined; readonly label: string; readonly onView: (v: string) => void }): ComponentChild {
  const machineName = selectedMachine.value?.name ?? 'Workshop';
  return h(
    'header',
    { class: 'topbar', inert: p.locked },
    h(BrandLockup, null),
    h(
      'nav',
      { class: 'context', 'aria-label': 'Breadcrumb' },
      h('button', { type: 'button', class: 'crumb', onClick: () => p.onView('machines') }, machineName),
      h('span', { class: 'sep', 'aria-hidden': 'true' }, '/'),
      h('span', { class: 'crumb current', 'aria-current': 'page' }, p.label),
    ),
    h(
      'div',
      { class: 'top-actions' },
      h(LevelSwitch, null),
      h('button', { type: 'button', class: 'icon-button quiet theme-toggle', [THEME_TOGGLE_ATTR]: '', 'aria-label': 'Toggle day/night mode', title: 'Toggle day/night mode' }, h('span', { class: 'theme-sun' }, Icon('sun', 18)), h('span', { class: 'theme-moon' }, Icon('moon', 18))),
      h(AccountMenu, accountMenuProps(p.model)),
    ),
  );
}

const LibraryView = lazyView('Library', () => import('./views/LibraryView.tsx').then(m => m.LibraryView));
const ProjectsView = lazyView('Projects', () => import('../projects/ProjectsView.tsx').then(m => m.ProjectsView));
const AnalyzeView = lazyView('Analyze', () => import('./views/AnalyzeView.tsx').then(m => m.AnalyzeView));
const PreferencesView = lazyView('Preferences', () => import('./views/PreferencesView.tsx').then(m => m.PreferencesView));

function AnalysisPane({ active, model, onView, onReady }: { active: boolean; onReady: () => void; model: WorkspaceModel | null; onView: (view: string) => void }) {
  const analysis = useAnalysis(model);
  return h(OnFirstVisit, { active }, h(AnalyzeView, { analysis, onView, onReady }));
}

/** Keep the view mounted after first use so switching tabs preserves unsaved edits. */
function OnFirstVisit({ active, children }: { readonly active: boolean; readonly children?: ComponentChild }): ComponentChild {
  const visited = useRef(false);
  if (active) visited.current = true;
  return visited.current ? children : null;
}

function useShortcutFocus(current: ViewId) {
  const destination = useRef<string | null>(null);
  // The first Analyze shortcut can arrive before the chunk. Keep its
  // destination until mount, unless the user navigates or moves focus.
  const focus = (): void => {
    const selector = destination.current;
    if (!selector) return;
    const target = document.querySelector<HTMLElement>(selector);
    if (!target) return;
    destination.current = null;
    if (document.activeElement === document.body || document.activeElement?.closest('[hidden]')) target.focus();
  };
  useLayoutEffect(focus, [current]);
  const request = (v: string): void => {
    destination.current = null;
    // Only explicit cross-view shortcuts should move focus. The rail keeps its own focus.
    if (current === 'projects' && v === 'job') destination.current = '.job-panel-scroll';
    if (current === 'job' && v === 'analyze' && document.activeElement?.matches('[data-action="advisor-open"]')) {
      destination.current = '.analyze-scroll';
    }
  };
  return { request, focus };
}

// A sign-out can finish after a port opens. Keep the workspace locked but leave the stop path accessible.
function useWorkspaceLock(stop: AppShellProps['stop'], model: WorkspaceModel | null) {
  const setup = wizardShowing.value;
  const available = useMemo(() => computed(() => stop?.value.available === true), [stop]);
  const gate = storageReady.value ? pageGate() : 'checking';
  const port = useMemo(() => computed(() => model !== null && portOpen(model.live.value)), [model]);
  const gatedStop = gate !== 'open' && (available.value || port.value);
  const stopsOnly = gatedStop || (setup && available.value);
  const { ref, lock } = useShellLock(stopsOnly ? 'open' : setup ? 'checking' : gate);
  return { ref, lock, stopsOnly, gatedStop };
}

export function AppShell(props: AppShellProps): ComponentChild {
  const [current, setCurrent] = useState<ViewId>('job');
  const focusShortcut = useShortcutFocus(current);
  const onView = (v: string): void => {
    focusShortcut.request(v);
    if (v === 'run' || v === 'setup') { jobStep.value = v === 'setup' ? 'stock' : 'run'; setCurrent('job'); }
    else if (v === 'machines' || v === 'tools' || v === 'materials') { librarySection.value = v as LibrarySection; setCurrent('library'); }
    else if (VIEWS.some((x) => x.id === v)) setCurrent(v as ViewId);
  };
  useEffect(() => {
    document.documentElement.dataset['view'] = current;
  }, [current]);
  // The Position panel says when another tab of this browser controls the machine (controlBlock.ts).
  const observing = props.role?.value.observing === true && props.liveTab?.value !== true;
  useEffect(() => {
    observingElsewhere.value = observing;
  }, [observing]);
  // A view asked for from elsewhere in the page (C17's "Set up homing").
  const requested = viewRequest.value;
  useEffect(() => {
    if (requested === null) return;
    viewRequest.value = null;
    onView(requested);
  }, [requested]);
  const model = props.model ?? null;
  const label = VIEWS.find((v) => v.id === current)?.label ?? 'Job';
  const rail = (v: (typeof VIEWS)[number]): ComponentChild =>
    h(
      'button',
      { type: 'button', key: v.id, class: v.bottom === true ? 'rail-bottom' : undefined, 'data-view': v.id, 'aria-current': current === v.id ? 'page' : undefined, onClick: () => { focusShortcut.request(''); setCurrent(v.id); } },
      Icon(v.icon, 21),
      h('span', null, v.label),
    );
  const pane = (id: ViewId, child: ComponentChild): ComponentChild => h('section', { class: 'view', 'data-screen': id, hidden: current !== id, 'aria-label': VIEWS.find((v) => v.id === id)?.label, key: id }, child);
  const { ref: appRoot, lock, stopsOnly, gatedStop } = useWorkspaceLock(props.stop, model);
  return h(
    DrawingWorker.Provider,
    { value: props.spawn ?? null },
    h(
    'div',
    { class: 'app', 'data-shell': 'workspace', 'data-level': uiLevel.value.value, ref: appRoot, ...lock },
    retired.value ? h('header', { class: 'topbar', inert: true }) : h(TopBar, { locked: stopsOnly, model: props.model, label, onView }),
    h(Strip, { ...props, stopsOnly, gatedStop }),
    retired.value ? h('div', { class: 'body', inert: true }) : h(
      'div',
      { class: 'body', inert: stopsOnly },
      h('nav', { class: 'rail', 'data-region': 'rail', 'aria-label': 'Workspace' }, VIEWS.map(rail)),
      h(
        'div',
        { class: 'content-frame' },
        h(
          'main',
          { class: 'view-area', id: 'main', 'data-region': 'centre' },
          h(Banners, { ...props, view: current, onReview: () => { boardTab.value = 'settings'; onView('board'); } }),
          // After a connect: a newer signed release for this board (firmware/updateOffer.ts decides when).
          h(FirmwareOffer, { model, role: props.role?.value ?? null, live: props.liveTab?.value === true }),
          pane('job', jobPane(props, model, onView)),
          pane('library', h(OnFirstVisit, { active: current === 'library' }, h(LibraryView, { model, onView }))),
          pane('board', h(BoardView, { model })),
          pane('projects', h(OnFirstVisit, { active: current === 'projects' }, h(ProjectsView, { onView }))),
          pane('analyze', h(AnalysisPane, { active: current === 'analyze', model, onView, onReady: focusShortcut.focus })),
          pane('settings', h(OnFirstVisit, { active: current === 'settings' }, h(PreferencesView, { backupActive: current === 'settings', build: props.build, model }))),
          pane('safety', h(SafetyView, { model })),
          h(LibrarySyncNotice, null),
        ),
      ),
      h(ProjectSetupChoice, null),
      h(ReportDialog, { build: props.build, model, view: current, spawn: props.spawn }),
    ),
    h(
      'footer',
      { class: 'footer', inert: stopsOnly },
      h('span', { class: 'mono', 'data-version': '', title: `Version ${props.build.version}, commit ${props.build.sha}` }, versionLabel(props.build)),
    ),
    ),
    h(SignInGate, { model, gatedStop }),
    retired.value ? null : h(SetupWizard, { model, onView, stopsOnly }),
  );
}

function stripControls(props: AppShellProps, view: LiveView, resume: ReturnType<typeof resumeAction>) {
  return {
    stop: props.stop?.value ?? null,
    previousSession: props.previousSession?.value === true,
    ...(props.onPause === undefined ? {} : { onPause: props.onPause }),
    ...(props.onStopJob === undefined ? {} : { onStopJob: props.onStopJob }),
    // Resume (`~`): a hold of this session's motion (SAFETY §4.5b) or a paused job (§4.4a); the terminal's `~` uses the same.
    ...(resume === null ? {} : { onResume: resume }),
    motion: (view.message?.outputStops ?? view.message?.motion) === true,
    holdOutputs: view.message?.snapshot.classification?.dialectId === 'tinyg-en' && (view.message.snapshot.identity?.fb ?? 0) >= 450.04,
  };
}

function observerBanner(role: TabRole | null, live: boolean, props: AppShellProps): ComponentChild {
  return role === null || live || (!role.observing && role.released.length === 0)
    ? null
    : h(
        'div',
        { class: 'observer', 'data-region': 'observer' },
        role.observing
          ? h(
              'div',
              { class: 'observer-controls', 'data-observer': 'controlled' },
              h('p', { role: 'status' }, `${STOP_TEXT.controlledElsewhere}: ${role.held.map(machineLabel).join(', ')}`),
              h('button', { type: 'button', class: 'small', 'data-action': 'pause-request', ...(props.onPauseRequest === undefined ? {} : pressHandlers('pause-request', props.onPauseRequest)) }, 'Pause request'),
              h('button', { type: 'button', class: 'small', 'data-action': 'stop-job-request', ...(props.onStopJobRequest === undefined ? {} : pressHandlers('stop-job-request', props.onStopJobRequest)) }, 'Stop job request'),
            )
          : null,
      );
}

function releasedBanner(role: TabRole | null, live: boolean, props: AppShellProps): ComponentChild {
  return role !== null && !live && role.released.length > 0
    ? h(
        'div',
        role.quietRelease ? { class: 'overlay-banner', role: 'status' } : { class: 'overlay-banner overlay-banner-warn', 'data-safety': 'W29', role: 'alert' },
        role.quietRelease ? h('p', null, STOP_TEXT.noController) : h('p', null, ...signalText(w29())),
        h('p', { 'data-machines': '' }, role.released.map(machineLabel).join(', ')),
        h('button', { type: 'button', class: 'small primary', 'data-action': 'dismiss-w29', onClick: props.onDismissReleased }, 'OK'),
      )
    : null;
}

function jobPane(props: AppShellProps, model: WorkspaceModel | null, onView: (v: string) => void): ComponentChild {
  return h(JobView, { model, spawn: props.spawn ?? null, spawnCarve: props.spawnCarve ?? null, ...(props.marker === undefined ? {} : { marker: props.marker }), onView, ...(props.onPause === undefined ? {} : { onPause: props.onPause }), ...(props.onStopJob === undefined ? {} : { onStopJob: props.onStopJob }) });
}
