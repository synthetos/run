import type { BoardPicture } from './types.ts';
import type { Point } from './scene3d.ts';

interface Parts {
  step: number;
  colors: Point[];
  shapes: [number,number,number][];
  places: [number,...number[]][];
}

function unpack(parts: Parts, bytes: ArrayBuffer) {
  let at = 0;
  return parts.shapes.map(([index,vertices,faces]) => {
    const points = new Int16Array(bytes,at,vertices*3);
    at += vertices*6;
    const triangles = new Uint16Array(bytes,at,faces*3);
    at += faces*6;
    return { points, triangles, color: parts.colors[index]! };
  });
}

function transform(points: Int16Array, i: number, matrix: number[], step: number) {
  return [0,1,2].map(k => (points[i*3]! * matrix[k]! + points[i*3+1]! * matrix[k+3]! +
    points[i*3+2]! * matrix[k+6]!) * step + matrix[9+k]!);
}

function base(board: BoardPicture, vertices: number[]) {
  const x = board.outline[2]/(2*board.model.pixelsPerMm);
  const z = board.outline[3]/(2*board.model.pixelsPerMm);
  const top: Point[] = [[-x,0,-z],[x,0,-z],[x,0,z],[-x,0,z]];
  const below = ([a,,b]: Point): Point => [a,-1.5,b];
  const quad = (corners:Point[], color:Point) => {
    for (const i of [0,1,2,0,2,3]) vertices.push(...corners[i]!,...color);
  };
  quad(top,[-1,-1,-1]);
  top.forEach((a,i) => {
    const b = top[(i+1)%4]!;
    quad([a,b,below(b),below(a)],[120,130,90]);
  });
}

export async function boardMesh(board: BoardPicture, signal: AbortSignal) {
  const {geometry,parts,shift} = board.model;
  const image = new Image();
  image.src = board.image;
  const [data,layout] = await Promise.all([fetch(geometry,{signal}),fetch(parts,{signal}),image.decode()]);
  if (!data.ok || !layout.ok) throw new Error('Board geometry unavailable');
  const model: Parts = await layout.json();
  const shapes = unpack(model,await data.arrayBuffer());
  const vertices:number[] = [];
  for (const [index,...matrix] of model.places) {
    const shape = shapes[index]!;
    for (const i of shape.triangles) {
      const p = transform(shape.points,i,matrix,model.step);
      vertices.push(shift[0]-p[2]!,p[1]!-shift[1],p[0]!-shift[2],...shape.color);
    }
  }
  base(board,vertices);
  return {image,vertices:new Float32Array(vertices)};
}
