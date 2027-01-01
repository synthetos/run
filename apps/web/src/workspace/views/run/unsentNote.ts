/**
 * "Not sent" for a zero, an offset, a coordinate system or Home, in the tab that is open: those buttons can be pressed
 * from every tab, and only Home and Offsets show their results. A move or an output that was not sent is in the status
 * strip, so no tab repeats it.
 */
import type { ComponentChild } from 'preact';
import type { LiveView, WorkspaceModel } from '../../model.ts';
import { motionNote } from './motionHooks.tsx';

export function unsentNote(view: LiveView | null | undefined): string | null {
  const change = view?.message?.snapshot.notices.change;
  return change?.unsent ? change.text : null;
}

/** The same, as the last line of a tab that has no place for results (Spindle, Status). */
export function UnsentLine({ model }: { readonly model: WorkspaceModel | null }): ComponentChild {
  return motionNote(unsentNote(model?.live.value));
}

/** The Jog panel's one line. Not sent comes before the wait for the position, which the same lost answer caused. */
export function jogLine({ unsent, wait, said }: { readonly unsent: string | null; readonly wait: string | null; readonly said: string | null }): string | null {
  return said === null ? unsent ?? wait : wait ?? said;
}
