/**
 * Row 35 / BENCH-P100-5: the axes that read inhibited on this link, reset per link epoch. Moved
 * unchanged from live/mount.ts.
 */
import { EMPTY_AXIS_MODE_SESSION, type AxisModeSession } from '@synthetos/safety';
import { axisModeView } from '../machine-ui/AxisModes.ts';
import type { SnapshotMessage } from '../machine-worker/rpc.ts';

/** What the tracker needs from the settings readout. */
export interface AxisReadout {
  readonly reading: boolean;
  readonly settings: Parameters<typeof axisModeView>[0]['settings'];
}

export class AxisModeTracker {
  #epoch = -1;
  #session: AxisModeSession = EMPTY_AXIS_MODE_SESSION;

  view(message: SnapshotMessage, readout: AxisReadout): ReturnType<typeof axisModeView> {
    if (message.snapshot.epoch !== this.#epoch) {
      this.#epoch = message.snapshot.epoch;
      this.#session = EMPTY_AXIS_MODE_SESSION;
    }
    const view = axisModeView({
      dialectId: message.snapshot.classification?.dialectId ?? null,
      reading: readout.reading,
      settings: readout.settings,
      machine: message.dro.axes,
      session: this.#session,
    });
    if (view.kind === 'facts') this.#session = view.session;
    return view;
  }
}
