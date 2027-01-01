/**
 * Publishes the picture's explanations to the Notes tab (previewNotes.ts) and offers their one action: adding a tool
 * number the table lacks. Draws nothing. The action is not offered while a job owns the machine.
 */
import { useMemo } from 'preact/hooks';
import { useNoteAction } from '../workspace/notes/noteActions.ts';
import { usePublishNotes } from '../workspace/notes/usePublishNotes.ts';
import { ADD_TOOL_ACTION, previewNotes } from './previewNotes.ts';
import type { SceneKeyProps } from './SceneKey.ts';

export function PreviewNotes({ sceneKey }: { readonly sceneKey: SceneKeyProps | null }): null {
  usePublishNotes('preview', previewNotes(sceneKey));
  const missing = sceneKey?.tool?.missing ?? null;
  const onAddTool = sceneKey?.onAddTool;
  const offered = missing !== null && onAddTool !== undefined;
  useNoteAction(ADD_TOOL_ACTION, useMemo(() => (offered ? () => onAddTool(missing) : null), [offered, missing]));
  return null;
}
