import { visitOffsets } from '../../boardNavigation.ts';
import { h, type ComponentChild } from 'preact';
import { useNoteAction } from '../../notes/noteActions.ts';
import { useCallback, useRef } from 'preact/hooks';
import type { MotionAxis } from '../../../machine-worker/rpc.ts';
import { outputsOff } from '../../controlBlock.ts';
import { currentBlock } from '../../ControlBlockCard.tsx';
import { HomeQuick, HomeSection } from '../../homing.ts';
import { MachineInsight } from '../../insight/MachineInsight.ts';
import { uiLevel, jobStep } from '../../jobWorkflow.ts';
import { type WorkspaceModel } from '../../model.ts';
import { TabBar, TabPane } from '../../ui.ts';
import { JobStopCard, type StopHooks } from '../JobViews.ts';
import { JogSection } from './jog.tsx';
import { ZeroSection } from './offsets.tsx';
import { PositionPanel } from './position.tsx';
import { SpindleSection } from './spindle.tsx';
import { UnsentLine } from './unsentNote.ts';

export type InspTab = 'jog' | 'home' | 'zero' | 'spindle' | 'live';

function simpleControls() {
  return !visitOffsets.value && uiLevel.value.value !== 'advanced';
}

/** The Run inspector: position always on top, the rest as tabs so nothing needs a long scroll. */
export function RunInspector({ model, stops, fileTool = null, tab, setTab }: { tab: InspTab; setTab: (tab: InspTab) => void; readonly model: WorkspaceModel | null; readonly stops: StopHooks; readonly fileTool?: number | null }): ComponentChild {
  const go = useRef<((axes: readonly MotionAxis[]) => void) | null>(null);
  const visiting = visitOffsets.value;
  const simple = simpleControls();
  if (visiting) tab = 'zero';
  const blocked = currentBlock(model) !== null;
  const showHome = useCallback(() => {
    if (!simple) setTab('home');
    queueMicrotask(() => {
      const target = simple ? document.querySelector('.run-inspector .home-quick') : document.getElementById('insp-pane-home');
      target?.scrollIntoView({ block: 'nearest' });
    });
  }, [simple]);
  useNoteAction('show-home', blocked ? null : showHome);
  // While a block holds, the Position panel's card says why and nothing that cannot work is drawn (owner, 2026-11-09):
  // no jog, home or offsets. The spindle shows only while it or the coolant may be on, for its Off (never gated).
  const zero = !blocked && !simple ? () => setTab('zero') : undefined;
  const stop = jobStep.value === 'run' ? null : h(JobStopCard, { compact: true, onZeroZ: zero, model, ...stops });
  if (blocked) {
    return h(
      'aside',
      { class: `inspector run-inspector blocked${simple ? ' simple' : ''}`, 'aria-label': 'Machine', 'data-ui-level': simple ? 'simple' : 'advanced', 'data-blocked': 'true' },
      stop,
      h(PositionPanel, { model }),
      outputsOff(model?.live.value ?? null) ? null : h('div', { class: simple ? 'simple-pane' : 'insp-pane' }, h(SpindleSection, { model, compact: simple })),
    );
  }
  if (simple) {
    // Simple (OD-13): one screen, no tabs. Position with Zero/Go, the jog pad, Home all / Set machine zero here, the spindle row.
    return h(
      'aside',
      { class: 'inspector run-inspector simple', 'aria-label': 'Machine', 'data-ui-level': 'simple' },
      stop,
      h(PositionPanel, { model }),
      h('div', { class: 'simple-pane' }, h(JogSection, { model, onGoToZero: (axes) => go.current?.(axes) }), h(HomeQuick, { model }), h(SpindleSection, { model, compact: true })),
      h(ZeroSection, { model, go, goOnly: true }),
    );
  }
  return h(
    'aside',
    { class: 'inspector run-inspector', 'aria-label': 'Machine', 'data-ui-level': 'advanced' },
    stop,
    h(PositionPanel, { model }),
    h(
      'div',
      { class: 'insp-tabs' },
      h(TabBar<InspTab>, {
        label: 'Machine controls',
        prefix: 'insp',
        variant: 'underline',
        current: tab,
        onSelect: id => {
          visitOffsets.value = false;
          setTab(id);
          // On stacked screens the tab can be visible while its Off button is below the fold.
          if (id === 'spindle') queueMicrotask(() => document.getElementById('insp-pane-spindle')?.scrollIntoView({ block: 'nearest' }));
        },
        tabs: [
          { id: 'jog', label: 'Jog' },
          { id: 'home', label: 'Home' },
          { id: 'zero', label: 'Offsets' },
          { id: 'spindle', label: 'Spindle' },
          { id: 'live', label: 'Status' },
        ],
      }),
    ),
    h(TabPane, { prefix: 'insp', id: 'spindle', current: tab, class: 'tpane insp-pane' }, h(SpindleSection, { model }), h(UnsentLine, { model })),
    h(
      TabPane,
      { prefix: 'insp', id: 'jog', current: tab, class: 'tpane insp-pane' },
      h(JogSection, {
        model,
        inTab: true,
        onGoToZero: (axes) => {
          go.current?.(axes);
          setTab('zero');
        },
      }),
    ),
    h(TabPane, { prefix: 'insp', id: 'home', current: tab, class: 'tpane insp-pane' }, h(HomeSection, { model })),
    h(TabPane, { prefix: 'insp', id: 'zero', current: tab, class: 'tpane insp-pane' }, h(ZeroSection, { model, go })),
    h(TabPane, { prefix: 'insp', id: 'live', current: tab, class: 'tpane insp-pane' }, h(MachineInsight, { model, fileTool }), h(UnsentLine, { model })),
  );
}
