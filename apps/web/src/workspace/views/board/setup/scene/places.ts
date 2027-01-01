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

// Frame the input row on a phone so each name sits over its own drop target.
export function dragView(width:number, height:number, kind:Kind): View {
  const view = setupView(width,height);
  // Leave space below the lifted motor for the destination names.
  if (kind === 'motor') return {...view, middle:(view.middle ?? 0)+5};
  if (kind !== 'switch' && kind !== 'probe') return view;
  // On shallow stages keep a constant scale along the input row. Move the
  // camera towards the row so its labels still fit above the raised part.
  if (height < 225) return {...view, zoom:185/(height * 0.64), middle:-62, center:-25};
  if (width >= 480 && height >= 400) return view;
  return {...view, zoom:185/145, middle:-31, center:-15};
}

// Inverse projection at the table where the targets are drawn.
export function room(view: View, x: number, y: number, h = floor): Point {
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
    const distance = Math.hypot(u - x, (d - z) * 0.5);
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
