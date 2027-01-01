/** @jsxImportSource preact */
import { project, type View } from '../../picture/scene3d.ts';
import type { BoardPicture } from '../../picture/types.ts';
import { connectorPins, floor, type Kind, type Place } from './places.ts';
import { shapes } from './shapes.ts';

export function Outline({
  view,
  picture,
  item,
  kind,
  active,
}: {
  view: View;
  picture: BoardPicture;
  item: Place;
  kind: Kind;
  active: boolean;
}) {
  const [x, d] = item.spot;
  const r = shapes[kind].halfWidth * shapes[kind].scale;
  function square([a, b]: [number, number], h: number, near: number, far: number) {
    return [
      [a, near],
      [b, near],
      [b, far],
      [a, far],
    ]
      .map(([u, z]) => project(view, [u!, h, z!]).join(','))
      .join(' ');
  }
  const outline = square([x - r, x + r], floor, d - r, d + r);
  const pins = connectorPins(picture, item);
  const first = pins[0]?.at;
  const last = pins.at(-1)?.at;
  return (
    <svg class="bs-outline" data-active={active} aria-hidden="true">
      <polygon points={outline} />
      {active && first && last && (
        <polygon points={square([first[0] - 2, last[0] + 2], first[1], first[2] - 3, first[2] + 3)} />
      )}
    </svg>
  );
}
