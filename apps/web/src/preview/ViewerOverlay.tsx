/**
 * What sits over the 3D drawing (owner, 2026-11-09: "the viewer shows the picture, explanations go in Notes, and
 * actions go in modals or one menu"): the compact colour legend (SceneKey.ts). The settings menu is with the view
 * buttons, the notes are in the Notes tab (PreviewNotes.tsx). Play preview's notice stays in view (OD-25).
 */
import { h, type ComponentChild } from 'preact';
import { SceneKey, type SceneKeyProps } from './SceneKey.ts';

export interface ViewerOverlayProps {
  /** The scene key's props, or null when there is no key (a lite file, nothing to show). */
  readonly sceneKey: SceneKeyProps | null;
  /** A pending reopen or a read error. An empty viewer has no prompt. */
  readonly prompt?: ComponentChild;
  /** A notice that must stay in view (Play preview's, OD-25), outside the part that scrolls. */
  readonly notice?: ComponentChild;
}

export function ViewerOverlay({ sceneKey, prompt = null, notice = null }: ViewerOverlayProps): ComponentChild {
  if (sceneKey === null && prompt === null && notice === null) return null;
  return h(
    'div',
    { class: `viewer-overlay${prompt === null ? '' : ' has-prompt'}`, 'data-preview': 'overlay' },
    prompt === null ? null : h('div', { class: 'viewer-file-prompt' }, prompt),
    h('div', { class: 'viewer-overlay-scroll' }, sceneKey === null ? null : h(SceneKey, sceneKey)),
    notice,
  );
}
