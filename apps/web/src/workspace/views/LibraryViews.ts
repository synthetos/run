import { h, type ComponentChild } from 'preact';
import { ToolDrawing } from '../toolDrawing/ToolDrawing.ts';
import type { Tool } from '../library.ts';

export { MaterialsView } from './MaterialsView.ts';
export { PLACEHOLDER_NOTE, SafetyNotes } from './MaterialInspector.ts';
export { fieldsFromForm, materialFormOf, type MaterialFormState } from './materialFormState.ts';
export { PurchaseLine, AddLink } from './PurchaseLinks.ts';
export { ToolsView } from './tools/ToolsView.ts';

/** The tool's side view at icon size: the same drawing code as the editor's (toolDrawing/ToolDrawing.ts). */
export function ToolArt({ tool }: { readonly tool: Tool; readonly large?: boolean }): ComponentChild {
  return h(ToolDrawing, { tool, thumb: true });
}
