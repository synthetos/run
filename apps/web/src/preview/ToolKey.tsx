/**
 * The tool part of the scene's key (docs/design/tool-sim.md, slice 1): which tool the 3D marker shows. A placeholder
 * tool is explained in the Notes tab (previewNotes.ts). `data-active-tool` and `data-tool-shape` say what is drawn,
 * for tests.
 */
import { h, type ComponentChild } from 'preact';
import type { ActiveTool } from './activeTool.ts';

/**
 * The marker's tool on the key line, by its library name at every level (first-time walk C4: one name per tool,
 * the one the library and Advanced show): "T1 · 3.175 mm 2-flute up-cut", or "Tool unknown".
 */
export function ToolLabel({ tool }: { readonly tool: ActiveTool; readonly simple?: boolean }): ComponentChild {
  const name = tool.name;
  const text = tool.number === null ? 'Tool unknown' : name === null ? `T${String(tool.number)}` : `T${String(tool.number)} · ${name}`;
  return h('span', { 'data-scene': 'tool', 'data-active-tool': tool.number === null ? 'unknown' : `T${String(tool.number)}`, 'data-tool-shape': tool.shape?.tip ?? 'generic' }, text);
}
