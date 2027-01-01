import { isSoftwareRenderer, rendererName } from '../../../../preview/rendererKind.ts';
import { boardMesh } from './boardMesh.ts';
import { renderer } from './boardGL.ts';
import type { BoardPicture } from './types.ts';

function fit(canvas: HTMLCanvasElement) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const scale = Math.min(2, window.devicePixelRatio);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  return { width, height };
}

export type BoardScene = ReturnType<typeof renderer>;
export function startBoard(
  el: HTMLCanvasElement,
  drawing: BoardPicture,
  hooks: {
    fail: (why: 'unavailable' | 'loadFailed') => void;
    resize: (size: { width: number; height: number }) => void;
    ready: (scene: BoardScene) => void;
    controls?: (signal: AbortSignal) => void;
  },
) {
  const gl = el.getContext('webgl2', { antialias: true, alpha: true });
  const release = () => {
    if (gl && !gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
  };
  if (!gl || isSoftwareRenderer(rendererName(gl))) {
    release();
    hooks.fail('unavailable');
    return;
  }
  let scene: BoardScene | undefined;
  const request = new AbortController();
  const { signal } = request;
  const fail = () => {
    if (!signal.aborted) hooks.fail('loadFailed');
  };
  el.addEventListener('webglcontextlost', fail, { signal });
  const observer = new ResizeObserver(() => hooks.resize(fit(el)));
  observer.observe(el);
  hooks.controls?.(signal);
  void boardMesh(drawing, signal)
    .then((mesh) => {
      if (signal.aborted) return;
      scene = renderer(gl, drawing, mesh);
      hooks.ready(scene);
    })
    .catch(fail);
  return () => {
    request.abort();
    observer.disconnect();
    scene?.dispose();
    release();
  };
}
