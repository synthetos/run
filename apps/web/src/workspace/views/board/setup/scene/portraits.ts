import type { BoardScene } from '../../picture/startBoard.ts';
import type { Kind } from './places.ts';
import { shapes } from './shapes.ts';
import { solid } from './partsMesh.ts';

// Reuse the same context before the first full frame, never one per button.
export function portraits(canvas: HTMLCanvasElement, scene: BoardScene) {
  const { width, height } = canvas;
  const result: Partial<Record<Kind, string>> = {};
  canvas.width = 320;
  canvas.height = 240;
  for (const kind of Object.keys(shapes) as Kind[]) {
    const out: number[] = [];
    const shape = shapes[kind];
    solid(out, kind, [0, -shape.height / 2, 0], 1);
    const distance = 26 + Math.max(shape.height * 1.55, shape.halfWidth * 2.2);
    scene.draw({ width: 320, height: 240, tilt: 0.62, yaw: 0, zoom: 185 / distance }, new Float32Array(out), false);
    result[kind] = canvas.toDataURL();
  }
  canvas.width = width;
  canvas.height = height;
  return result;
}
