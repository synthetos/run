/** @jsxImportSource preact */
import { project, type View } from '../../picture/scene3d.ts';
import type { BoardPicture } from '../../picture/types.ts';
import { connectorPins, floor, type Kind, type Place } from './places.ts';
import { shapes } from './shapes.ts';

export function Outline({ view, item, kind, active }: { view: View; item: Place; kind: Kind; active: boolean }) {
  const [x, d] = item.spot;
  const r = shapes[kind].halfWidth * shapes[kind].scale;
  const points = [
    [-r, -r],
    [r, -r],
    [r, r],
    [-r, r],
  ]
    .map(([u, z]) => project(view, [x + u!, floor, d + z!]).join(','))
    .join(' ');
  return (
    <svg class="bs-outline" data-active={active} aria-hidden="true">
      <polygon points={points} />
    </svg>
  );
}

// Mark the actual pins above the board. Floor outlines stay behind the canvas.
export function Terminal({ view, picture, item }: { view: View; picture: BoardPicture; item: Place }) {
  const pins = connectorPins(picture, item).map((p) => project(view, p.at));
  if (!pins.length) return null;
  const left = Math.min(...pins.map((p) => p[0]));
  const right = Math.max(...pins.map((p) => p[0]));
  const top = Math.min(...pins.map((p) => p[1]));
  const bottom = Math.max(...pins.map((p) => p[1]));
  return (
    <span
      aria-hidden="true"
      class="bs-terminal"
      style={{
        left: left - 4 + 'px',
        top: top - 4 + 'px',
        width: right - left + 8 + 'px',
        height: bottom - top + 8 + 'px',
      }}
    />
  );
}
