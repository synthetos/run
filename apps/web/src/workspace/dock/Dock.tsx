import { dockRevealHeight } from './dockRequest.ts';
/**
 * The dock under the Job view's preview: a tab strip (from registry.ts) with the open file's summary, and one pane
 * per tab. Only offered tabs get a button; every registered pane stays mounted and is hidden unless shown.
 */
import { h, type ComponentChild, type RefObject } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { PreviewParts } from '../../preview/PreviewPanel.tsx';
import type { WorkspaceModel } from '../model.ts';
import { uiLevel } from '../jobWorkflow.ts';
import { fileSummary } from '../lineWords.ts';
import type { DockContext, DockTab } from './dockTab.ts';
import type { StopHooks } from '../views/JobStatusCard.ts';
import { dockTabRequest, dockTabs } from './registry.ts';
import { CARD_MIN_PX, DOCK_MIN_PX, clampDock, dockMax, loadDockHeight, saveDockHeight, terminalHeight } from './dockSize.ts';
import { DockResizer } from './DockResizer.tsx';

function TabButton({ tab, ctx, selected, onSelect }: { readonly tab: DockTab; readonly ctx: DockContext; readonly selected: boolean; readonly onSelect: () => void }): ComponentChild {
  const badge = tab.badge?.(ctx) ?? null;
  const { id } = tab;
  return h(
    'button',
    { type: 'button', role: 'tab', id: `dock-tab-${id}`, 'aria-selected': selected ? 'true' : 'false', 'aria-controls': `dock-pane-${id}`, 'data-tab': id, onClick: onSelect },
    tab.label,
    badge === null ? null : h('span', { class: 'dock-badge', 'data-dock-badge': id }, ` (${badge})`),
    tab.dot === undefined ? null : h('span', { class: `live-dot${tab.dot(ctx) ? ' on' : ''}`, 'aria-hidden': 'true' }),
  );
}

function roomForPanel(grid: Element, chrome: number, card: number): number {
  const style = getComputedStyle(grid);
  const available = grid.clientHeight - parseFloat(style.paddingBottom) - parseFloat(style.rowGap);
  return Math.max(DOCK_MIN_PX, Math.floor(available - chrome - card));
}

function desiredHeight(view: number, saved: number | null, tab: string, css: number) {
  if (!view) return null;
  if (saved !== null) return saved;
  return tab === 'terminal' ? Math.max(terminalHeight(view), css) : null;
}

function useDockBounds(dock: RefObject<HTMLDivElement | null>, panel: RefObject<HTMLDivElement | null>, card: number) {
  const [viewPx, setViewPx] = useState(0);
  const [cssPx, setCssPx] = useState(0);
  // Keep the card usable when the dock below it is enlarged.
  const [fitPx, setFitPx] = useState(Number.POSITIVE_INFINITY);
  useLayoutEffect(() => {
    const view = dock.current?.closest('.job-view') ?? null;
    const measure = (): void => {
      const wide = (globalThis.innerWidth ?? 0) > 650;
      // On a phone the page scrolls: the share is of the window, not of the scrolling Job view.
      setViewPx(wide ? (view?.clientHeight ?? globalThis.innerHeight ?? 0) : (globalThis.innerHeight ?? 0));
      const p = panel.current;
      const d = dock.current;
      if (p === null || d === null) return;
      const ph = p.getBoundingClientRect().height;
      if (p.style.height === '' && ph > 0) setCssPx(ph);
      const column = d.closest('.job-grid');
      if (!wide || column === null || !ph) {
        setFitPx(Number.POSITIVE_INFINITY);
        return;
      }
      const chrome = d.getBoundingClientRect().height - ph;
      setFitPx(roomForPanel(column, Math.max(0, chrome), card));
    };
    measure();
    if (typeof ResizeObserver === 'undefined' || view === null) return;
    const watch = new ResizeObserver(measure);
    watch.observe(view);
    if (panel.current) watch.observe(panel.current);
    return () => watch.disconnect();
  }, [card, dock, panel]);
  const max = Math.min(dockMax(viewPx), fitPx);
  return { viewPx, cssPx, max };
}

// During a job reserve the overrides, a resumable line and the footer.
function cardMinimum(running: boolean, receipt: boolean): number {
  if (running) return 325;
  return receipt ? 350 : CARD_MIN_PX;
}

export function Dock({ parts, model, stops = {}, running = false, receipt = false }: { readonly running?: boolean; readonly receipt?: boolean; readonly parts: PreviewParts; readonly model: WorkspaceModel | null; readonly stops?: StopHooks }): ComponentChild {
  const all = dockTabs();
  const [tab, setTab] = useState<string>(all[0]?.id ?? 'gcode');
  const ctx: DockContext = { parts, model, advanced: uiLevel.value.value === 'advanced', stops };
  const result = parts.state.status === 'ready' ? parts.state.result : null;
  const offered = all.filter((t) => t.available(ctx));
  // Another part of the page asked for a tab (registry.ts): show it when offered, then clear the request.
  const request = dockTabRequest.value;
  useEffect(() => {
    if (request === null) return;
    if (offered.some((t) => t.id === request)) setTab(request);
    const revealHeight = dockRevealHeight.value;
    if (revealHeight !== null) {
      setUserHeight(old => Math.max(old ?? 0, revealHeight));
      // On phones the dock is below the card. Reveal it after switching tabs and resizing.
      if (request === 'gcode' && window.matchMedia('(max-width: 650px)').matches) {
        requestAnimationFrame(() => panel.current?.scrollIntoView({ block: 'center', inline: 'nearest' }));
      }
    }
    dockRevealHeight.value = null;
    dockTabRequest.value = null;
  }, [request]);
  // The panel's height: the user's (remembered), else the Terminal's opening share of the Job view, else the stylesheet's.
  const dock = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [userHeight, setUserHeight] = useState<number | null>(null);
  // A live resize belongs only to this job. Preserve the saved working height.
  const [liveHeight, setLiveHeight] = useState<number | null>(null);
  useLayoutEffect(() => { if (!running) setLiveHeight(null); }, [running]);
  const loaded = storageReady.value;
  useLayoutEffect(() => { if (loaded) setUserHeight(loadDockHeight()); }, [loaded]);
  const { viewPx, cssPx, max } = useDockBounds(dock, panel, cardMinimum(running, receipt));
  const wanted = running ? liveHeight : desiredHeight(viewPx, userHeight, tab, cssPx);
  const height = wanted === null ? null : Math.min(clampDock(wanted, viewPx), max);
  const min = running ? Math.min(DOCK_MIN_PX, Math.round(cssPx)) : DOCK_MIN_PX;
  const resize = (px: number): void => {
    const next = Math.min(clampDock(px, viewPx === 0 ? globalThis.innerHeight : viewPx), max);
    if (running) return setLiveHeight(px <= min ? null : next);
    setUserHeight(next);
    saveDockHeight(next);
  };
  return h(
    'div',
    { class: 'dock', 'data-dock-tab': tab, ref: dock, ...(height === null ? {} : { 'data-dock-sized': '' }) },
    // End pointer capture when switching between the temporary and saved heights.
    h(DockResizer, { key: running ? 'live' : 'saved', height: height ?? cssPx, min, max, onResize: resize }),
    h(
      'div',
      { class: 'dock-tabs', role: 'tablist', 'aria-label': 'File and machine' },
      offered.map((t) => h(TabButton, { key: t.id, tab: t, ctx, selected: tab === t.id, onSelect: () => setTab(t.id) })),
      h('span', { class: 'dock-summary' }, result === null ? 'No file open' : fileSummary(result.fileLines, result.sourceLines.length)),
    ),
    h(
      'div',
      { tabindex: 0, class: 'dock-panel', ref: panel, ...(height === null ? {} : { style: { height: `${height}px`, flex: 'none' } }) },
      all.map((t) =>
        h(
          'div',
          { key: t.id, tabindex: 0, class: t.paneClass === undefined ? 'dock-pane' : `dock-pane ${t.paneClass}`, role: 'tabpanel', id: `dock-pane-${t.id}`, 'aria-labelledby': `dock-tab-${t.id}`, hidden: tab !== t.id },
          h(t.Pane, { ctx, active: tab === t.id }),
        ),
      ),
    ),
  );
}
import { storageReady } from '../../memberScope.ts';
