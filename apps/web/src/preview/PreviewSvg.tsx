/**
 * The 2D drawing (ROADMAP TB-03): a top view as SVG, for browsers without
 * WebGL2. Elements are built by Preact (createElementNS), never from markup.
 *
 * With a scene the bed, fixture, stock and clamps are drawn as their top
 * faces under the path (machine coordinates, Y flipped like the path), and
 * the path is moved to the planned work zero by a translated group.
 */
import { h, type ComponentChild } from 'preact';
import { useContext, useEffect, useMemo, useState } from 'preact/hooks';
import { DrawingWorker, drawingQueue } from '../gcode-worker/drawingClient.ts';
import { topView, type DrawingResult, type TopView } from '../gcode-worker/drawing.ts';
import { svgEnvelope, svgScene, type Box3, type SceneLayers, type SegmentList, type SvgSolid, type Vec3 } from '@synthetos/gcode-view';

export interface PreviewSvgProps {
  /** The path, or null for a scene alone. */
  readonly segments: SegmentList | null;
  readonly showRapids: boolean;
  readonly highlight: number;
  readonly envelope: Box3 | null;
  /** P1-07: the live position (work coordinates, from the reported machine position), or null. */
  readonly marker?: { readonly x: number; readonly y: number; readonly lag: string | null } | null;
  readonly scene?: SceneLayers | null;
  readonly pathOffset?: Vec3;
  readonly zero?: Vec3;
  readonly label?: string;
  /** A click on a scene solid, with its tag; without it nothing is clickable. */
  readonly onPick?: (tag: string) => void;
  /** The hover title of a tag ("Fixture: open settings"), or null for a solid that opens nothing. */
  readonly pickLabel?: (tag: string) => string | null;
}

/** Marker radius: 1.5 % of the larger view-box side. */
export function markerRadius(viewBox: string | null): number {
  const parts = (viewBox ?? '0 0 1 1').split(' ').map(Number);
  return Math.max(parts[2] ?? 1, parts[3] ?? 1) * 0.015;
}

const EMPTY: SegmentList = { vertices: new Float32Array(3), kinds: new Uint8Array(1), lineToVertex: new Uint32Array([1]) };

const fmt = (n: number): string => (Math.round(n * 1000) / 1000).toString();

function inputOf(props: PreviewSvgProps): TopView {
  const { segments, showRapids, highlight, envelope, scene, pathOffset } = props;
  const extent = svgScene(scene ?? null).bounds;
  return { list: segments ?? EMPTY, options: { showRapids, highlightLine: highlight, envelope, offset: pathOffset ?? [0, 0, 0], extent } };
}

export function PreviewSvg(props: PreviewSvgProps): ComponentChild {
  const list = props.segments;
  if (list && Math.max(list.kinds.length, list.lineToVertex.length) > 8192) return h(LargeDrawing, props);
  return figure(props, topView(inputOf(props)));
}

function LargeDrawing(props: PreviewSvgProps): ComponentChild {
  const spawn = useContext(DrawingWorker);
  const { list, options } = inputOf(props);
  // Scene bounds and offsets may be fresh tuples on every position update.
  const key = JSON.stringify(options);
  const input = useMemo(() => ({ list, options }), [list, key]);
  const queue = useMemo(() => drawingQueue(spawn), [spawn]);
  const [result, set] = useState<{ input: TopView; data: DrawingResult | null }>();
  useEffect(() => () => queue.close(), [queue]);
  useEffect(() => {
    queue.replace(input, data => set({ input, data }));
  }, [queue, input]);
  if (!result || !sameGeometry(result.input, input)) return h('figure', { class: 'preview-svg', 'aria-busy': 'true' });
  if (!result.data) return h('figure', { class: 'preview-svg', role: 'status' }, 'Drawing unavailable.');
  return figure(props, result.data, result.input !== input);
}

function sameGeometry(previous: TopView, next: TopView): boolean {
  const key = ({ options }: TopView) => JSON.stringify([options.envelope, options.offset, options.extent]);
  return previous.list === next.list && key(previous) === key(next);
}

function markerLag(lag: string | null): string { return lag ?? 'none'; }

function figure({ envelope, marker = null, scene = null, pathOffset = [0, 0, 0], zero, label, onPick, pickLabel }: PreviewSvgProps, { p, grid }: DrawingResult, busy = false): ComponentChild {
  const sc = svgScene(scene);
  const translate = `translate(${fmt(pathOffset[0])} ${fmt(-pathOffset[1])})`;
  const beds = sc.solids.filter((s) => s.tag === 'bed');
  const rest = sc.solids.filter((s) => s.tag !== 'bed');
  const r = markerRadius(p.viewBox);
  // A pickable solid: a pointer cursor, its label as the title, and a click that opens its settings (keyboard users have the key's links).
  const solid = (s: SvgSolid, key: string, cls: string): ComponentChild => {
    const text = onPick === undefined ? null : (pickLabel?.(s.tag) ?? null);
    return h('path', { key, class: `${cls}${text === null ? '' : ' pv-pickable'}`, d: s.d, 'data-preview': `scene-${s.tag}`, ...(text === null ? {} : { onClick: () => onPick?.(s.tag) }) }, text === null ? null : h('title', null, text));
  };
  return h(
    'figure',
    { class: 'preview-svg', 'data-preview': 'svg', ...(busy ? { 'aria-busy': 'true' } : {}) },
    h(
      'svg',
      { viewBox: p.viewBox ?? '0 0 1 1', role: 'img', 'aria-label': label ?? 'Toolpath preview, top view (X right, Y up)', preserveAspectRatio: 'xMidYMid meet' },
      beds.map((s, i) => solid(s, `bed${i}`, 'pv-solid pv-bed')),
      grid.minor === '' ? null : h('path', { class: 'pv-grid', d: grid.minor, 'data-preview': 'grid' }),
      grid.major === '' ? null : h('path', { class: 'pv-grid-major', d: grid.major }),
      rest.map((s, i) => solid(s, `s${i}`, `pv-solid pv-${s.tag}`)),
      sc.rings.map((c, i) => h('circle', { key: `r${i}`, class: 'pv-ring', cx: c.cx, cy: c.cy, r: c.r })),
      envelope === null ? null : h('path', { class: 'pv-envelope', d: svgEnvelope(envelope) }),
      h(
        'g',
        { transform: translate, 'data-preview': 'path-group' },
        h('path', { class: 'pv-rapid', d: p.rapid }),
        h('path', { class: 'pv-feed', d: p.feed }),
        h('path', { class: 'pv-uncertain', d: p.uncertain }),
        h('path', { class: 'pv-oob', d: p.outOfBounds }),
        h('path', { class: 'pv-highlight', d: p.highlight }),
        marker === null ? null : h('circle', { class: `pv-marker lag-${markerLag(marker.lag)}`, 'data-preview': 'marker', cx: marker.x, cy: -marker.y, r }),
      ),
      zero === undefined ? null : h('g', { class: 'pv-zero', 'data-preview': 'zero' }, h('path', { class: 'pv-axis-x', d: `M${fmt(zero[0])} ${fmt(-zero[1])}L${fmt(zero[0] + r * 4)} ${fmt(-zero[1])}` }), h('path', { class: 'pv-axis-y', d: `M${fmt(zero[0])} ${fmt(-zero[1])}L${fmt(zero[0])} ${fmt(-zero[1] - r * 4)}` })),
    ),
    h('figcaption', null, 'Top view.', p.decimated ? ' Simplified: some segments are left out at this size.' : '', ' Out-of-bounds moves are red.', scene === null ? '' : ' Bed, fixture and stock in machine coordinates; the path at the planned work zero.'),
  );
}
