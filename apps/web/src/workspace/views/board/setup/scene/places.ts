import type { BoardPicture } from '../../picture/types.ts';
import { terminals, lens, type Point, type View } from '../../picture/scene3d.ts';
import type { Part } from '../types.ts';

export type Place = Part['item'];
export type Kind = Part['kind'];
export const floor = -1.5;

export function setupView(width: number, height: number, focus?: Place): View {
  const small = width < 480;
  const selected = small && focus;
  return {
    width,
    height,
    tilt: 0.98,
    yaw: 0,
    zoom: 185 / (selected ? 100 : small ? 232 : 214),
    center: selected ? selected.spot[0] * 0.8 : 0,
    middle: selected ? selected.spot[1] * (selected.spot[1] > 0 ? 0.92 : 0.98) : small ? 13 : 9,
  };
}

// Inverse projection at the height of the part held over the table.
export function room(view: View, x: number, y: number, h = 14): Point {
  const l = lens(view);
  const s = Math.sin(view.tilt),
    c = Math.cos(view.tilt);
  const k = (1 - (2 * y) / view.height) / l.y;
  const z = (k * l.distance - k * h * s - h * c) / (k * c - s);
  const distance = l.distance - h * s - z * c;
  return [(((2 * x) / view.width - 1) * distance) / l.x + (view.center ?? 0), h, z + (view.middle ?? 0)];
}

export function nearest<T extends Pick<Place, 'spot'>>(kind: Kind, free: readonly T[], [x, , z]: Point) {
  let best: T | undefined;
  let reach = kind === 'motor' ? 15 : 9;
  for (const place of free) {
    const [u, d] = place.spot;
    const distance = Math.hypot(u - x, (d + (d > 0 ? -8 : 6) - z) * 0.5);
    if (distance < reach) {
      reach = distance;
      best = place;
    }
  }
  return best;
}

export function connectorPins(picture: BoardPicture, item: Place) {
  return terminals(picture).filter((p) =>
    'connector' in item ? p.group === item.connector : 'pin' in item ? p.ref === item.pin : item.outputs?.includes(p.ref),
  );
}
