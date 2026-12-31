/**
 * The scene's key: only the colour legends, compact, in the row under the picture (RowUnderPicture.tsx). The bed, the parts' settings links and the carving detail are in the viewer's settings menu (ViewerMenu.ts); every
 * explanation is in the Notes tab (previewNotes.ts). The tool the marker shows stays for screen readers.
 */
import { h, type ComponentChild } from 'preact';
import type { ActiveTool } from './activeTool.ts';
import type { JobScene } from './sceneModel.ts';
import type { ScenePart } from './sceneSettings.ts';
import { ToolLabel } from './ToolKey.tsx';
import { PREVIEW_MARKER_NOTE } from './previewMarker.ts';
import { CarveLabel, CarveLegend } from './CarveKey.tsx';
import type { CarveInfo } from './useCarve.ts';
import { ToolLegend } from './ToolLegend.tsx';
import { PlannerLegend } from './PlannerLegend.tsx';
import type { ToolColorView } from './useToolColors.ts';

export interface SceneKeyProps {
  readonly scene: JobScene | null;
  /** Opens a part's settings; without it (a job owns the machine) there are no links. */
  readonly onOpen?: (part: ScenePart) => void;
  /** The tool the marker shows, or null before a file is open. */
  readonly tool?: ActiveTool | null;
  /** Opens the tool table for a missing T number; without it there is no link. */
  readonly onAddTool?: (number: number) => void;
  /** The marker is the planned position at the scrubbed line, not the machine: the key says so. */
  readonly markerPreview?: boolean;
  /** The stock carving (useCarve.ts), or null when nothing is carved. */
  readonly carve?: CarveInfo | null;
  /** The Simple level: the tool in plain words and the notes that matter, no bed name, carving detail or links. */
  readonly simple?: boolean;
  /** Colour by tool: the legend's entries, colours and pick (useToolColors.ts), or null. */
  readonly tools?: ToolColorView | null;
  /** A job owns the machine and its lines are drawn by planner state: the legend says what each look means. */
  readonly planner?: boolean;
}

function stockColor(scene: JobScene | null) {
  return scene?.layers.solids.find((s) => s.tag === 'stock')?.color ?? null;
}

/** With more tools than this, the row has no room left for the carved stock's colours; a cut below the stock is a note. */
const TOOLS_BESIDE_CARVE = 3;

/** The colours at idle: the tools' (two or more), then the carved stock's where there is room. */
function idleKeys(scene: JobScene | null, tools: ToolColorView | null, carve: CarveInfo | null): ComponentChild {
  const count = tools?.entries.length ?? 0;
  return [
    tools === null || count < 2 ? null : h(ToolLegend, { entries: tools.entries, palette: tools.palette, focus: tools.focus, onFocus: tools.setFocus }),
    carve === null || count > TOOLS_BESIDE_CARVE ? null : h(CarveLegend, { carve, stock: stockColor(scene) }),
  ];
}

/** For screen readers and tests, not drawn: the tool the marker shows, and that it is the planned position. */
function markerLabel(tool: ActiveTool | null, markerPreview: boolean) {
  return h('span', { class: 'sr-only' }, tool === null ? null : h(ToolLabel, { tool }), markerPreview ? h('span', { 'data-scene': 'tool-preview' }, ` ${PREVIEW_MARKER_NOTE}`) : null);
}

/** `quiet`: another line has the key's place (Play's notice); only the parts that are not drawn stay. */
export function SceneKey({ scene = null, tool = null, markerPreview = false, carve = null, tools = null, planner = false, quiet = false }: SceneKeyProps & { readonly quiet?: boolean }): ComponentChild {
  // The carve's test hooks, hidden; a stopped carve says so where nothing else has the place.
  const label = carve === null ? null : h(CarveLabel, { carve, simple: true });
  const undrawn = planner || quiet;
  return h(
    'div',
    { class: undrawn && !planner ? 'sr-only' : 'scene-key-line' },
    // While a job owns the machine, what the lines' looks mean (done, executing, in the planner, waiting, not sent).
    planner ? h(PlannerLegend, null) : null,
    undrawn ? null : idleKeys(scene, tools, carve),
    markerLabel(tool, markerPreview),
    undrawn ? h('span', { class: 'sr-only' }, label) : label,
  );
}
