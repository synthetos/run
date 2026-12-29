import { connected, type LiveView } from '../workspace/model.ts';

/** LOST retains the last identity until Disconnect. Setup may only bind or update a live board. */
export function connectionLost(view: LiveView | null): boolean {
  return view?.message?.snapshot.overlays.includes('LOST') === true;
}

export function wizardConnected(view: LiveView | null): view is LiveView {
  return view !== null && connected(view) && !connectionLost(view);
}
