import { h, type ComponentChild } from 'preact';
import type { MotionCommand } from '../../machine-worker/rpc.ts';
import { JOG_FEED, type MotionUi } from '../motion.ts';
import { BLOCK_COPY } from './probeCopy.ts';
import { ProbeBlocked } from './ProbeBlocked.tsx';
import { ProbeCard } from './ProbeCard.tsx';
import { ProbeReady } from './ProbeReady.tsx';
import { ProbeResult } from './ProbeResult.tsx';
import { ProbeRunning } from './ProbeRunning.tsx';
import { ProbeTouch, touchPassed } from './ProbeTouch.tsx';
import { LIFT_MM, type ProbeView } from './probeView.ts';

interface SessionCardProps {
  readonly setup: () => ComponentChild;
  readonly ui: MotionUi;
  readonly advanced: boolean;
  readonly system: string;
  readonly continued: boolean;
  readonly wait: string | null;
  readonly run: (command: MotionCommand) => void;
  readonly plateOff: () => void;
  readonly onContinue: () => void;
  readonly onClear: () => void;
}

/** A new block can replace the touch test or Ready. Keep showing motion and results once the probe starts. */
export function sessionCard({ probe, block, cutJob }: ProbeView, props: SessionCardProps): ComponentChild {
  if (probe === null || probe.step === 'closed') return props.setup();
  const { step, plan, input, touch, outcome } = probe;
  const { ui, advanced, system, continued, run, plateOff, onContinue, onClear } = props;
  const cancel = (): void => run({ op: 'probeCancel' });
  if (step === 'touch' || step === 'ready') {
    if (block !== null) return h(ProbeBlocked, { block, cutJob, label: 'Cancel', onClose: cancel });
    if (step === 'touch' && !(continued && touchPassed(touch))) {
      return h(ProbeTouch, {
        input, touch, advanced, onContinue,
        onRetest: () => run({ op: 'probeRetest' }), onCancel: cancel,
      });
    }
    return h(ProbeReady, {
      plan, system, input, homed: ui.homed, advanced, wait: props.wait,
      onStart: () => run({ op: 'probeStart', confirm: true }), onCancel: cancel,
    });
  }
  if (step !== 'result') return h(ProbeRunning, { step, plan, input, advanced });
  if (outcome === null) {
    return h(ProbeCard, { title: 'Probe Z', stage: null, step: 'result' }, h('p', { role: 'status' }, 'Waiting for the board.'));
  }
  return h(ProbeResult, {
    outcome, system, alarm: ui.alarm, liftBlocked: block === 'stale' ? BLOCK_COPY.stale.reason : ui.enabled ? null : ui.reason, advanced,
    onLift: () => run({ op: 'jog', axes: { z: 1 }, distanceMm: LIFT_MM, feed: JOG_FEED.default }),
    onClear, onPlateOff: plateOff,
  });
}
