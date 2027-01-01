import type { Point } from '../../picture/scene3d.ts';
import type { BoardPicture } from '../../picture/types.ts';
import type { Part } from '../types.ts';
import { solid, leads } from './partsMesh.ts';
import { connectorPins, floor, type Place, type Kind } from './places.ts';

export interface Drag {
  kind: Kind;
  at: Point;
  over: Place | undefined;
}

export function assemble(board: BoardPicture, parts: Part[], drag?: Drag) {
  const out: number[] = [];
  function add(kind: Kind, at: Point, item?: Place) {
    solid(out, kind, at);
    if (!item) return;
    const holes = connectorPins(board, item).map((p) => p.at[0]);
    if (!holes.length) return;
    const edge = board.outline[3] / (2 * board.model.pixelsPerMm);
    const wires = holes.length === 1 ? [holes[0]! - 0.5, holes[0]! + 0.5] : holes;
    leads(out, kind, at, { holes: wires, edge: item.spot[1] > 0 ? edge : 4 - edge });
  }
  for (const { kind, item } of parts) add(kind, [item.spot[0], floor, item.spot[1]], item);
  if (drag) {
    const spot = drag.over?.spot;
    add(drag.kind, spot ? [spot[0], floor, spot[1]] : drag.at, drag.over);
  }
  return new Float32Array(out);
}
