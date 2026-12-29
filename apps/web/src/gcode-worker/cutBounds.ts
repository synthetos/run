import { SEGMENT, type SegmentList } from '@synthetos/gcode-view';

export interface CutBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** The box of the cutting moves (feeds and arcs, not uncertain ones), in the path frame; null when nothing cuts. */
export function scanCutBounds(list: Pick<SegmentList, 'vertices' | 'kinds'>): CutBounds | null {
  const v = list.vertices;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  visitCutVertices(list, (i) => {
    const x = v[i * 3] as number;
    const y = v[i * 3 + 1] as number;
    const z = v[i * 3 + 2] as number;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  });
  return minX === Infinity ? null : { minX, minY, maxX, maxY, minZ, maxZ };
}

export function visitCutVertices({ kinds }: Pick<SegmentList, 'kinds'>, take: (i: number) => void): void {
  for (let k = 1; k < kinds.length; k++) {
    const kind = kinds[k] as number;
    if ((kind & SEGMENT.UNCERTAIN) !== 0) continue;
    if (kind !== SEGMENT.FEED && kind !== SEGMENT.ARC) continue;
    take(k - 1);
    take(k);
  }
}
