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
  // Frame the snapped motor from the front of its base to its back edge at the lid.
  const raised = active && kind === 'motor' ? 16 : 0;
  const outline = [
    [x - r, d - r, raised],
    [x + r, d - r, raised],
    [x + r, d + r, 0],
    [x - r, d + r, 0],
  ]
    .map(([u, z, h]) => project(view, [u!, floor + h!, z!]).join(','))
    .join(' ');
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
