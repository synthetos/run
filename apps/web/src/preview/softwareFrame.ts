import { browserFrameClock, type FrameClock } from './frameBudget.ts';

// A visible WebGL canvas can force synchronous readback at compositor commit.
// On software GL, present a finished bitmap instead of waiting on the GPU there.
export function drawingTarget(el: HTMLCanvasElement, software: boolean, source: () => unknown, unavailable: () => void) {
  const clock = browserFrameClock();
  if (software && typeof OffscreenCanvas === 'function') {
    const buffer = new OffscreenCanvas(1, 1);
    const gl = buffer.getContext('webgl2', { antialias: false });
    const output = gl && el.getContext('bitmaprenderer');
    if (gl && output) {
      const present = () => {
        if (el.width !== buffer.width) el.width = buffer.width;
        if (el.height !== buffer.height) el.height = buffer.height;
        output.transferFromImageBitmap(buffer.transferToImageBitmap());
      };
      const target = presentingClock(clock, gl, present, source);
      target.watchLoss(unavailable);
      return { gl, clock: target, afterDraw: target.afterDraw };
    }
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }
  function afterDraw(presented: () => void) {
    const file = source();
    clock.afterFrame(() => { if (source() === file) presented(); });
  }
  return { gl: el.getContext('webgl2', { antialias: !software }), clock, afterDraw };
}

// Hold the next draw until presentation, leaving the draw cost on the original clock.
// Never block the page waiting for completion. A resize queues a fresh draw.
export function presentingClock(clock: FrameClock, gl: WebGL2RenderingContext, present: () => void, source: () => unknown) {
  let waiting = false;
  let fence: WebGLSync | null = null;
  let pending: (() => void) | null = null;
  let disposed = false;
  let unavailable: (() => void) | undefined;
  function watchLoss(callback: () => void) {
    unavailable = callback;
    gl.canvas.addEventListener('webglcontextlost', lost);
  }
  function lost() {
    if (disposed) return;
    dispose();
    unavailable?.();
  }
  function frame(draw: () => void) {
    if (waiting) pending = draw;
    else clock.frame(draw);
  }
  function afterDraw(presented: () => void) {
    waiting = true;
    const file = source();
    const { width, height } = gl.canvas;
    fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!fence) return lost();
    gl.flush();
    function poll() {
      if (disposed || !fence) return;
      const status = gl.clientWaitSync(fence, 0, 0);
      if (status === gl.WAIT_FAILED || gl.isContextLost()) return lost();
      if (status === gl.TIMEOUT_EXPIRED) return clock.frame(poll);
      gl.deleteSync(fence);
      fence = null;
      waiting = false;
      if (source() === file && width === gl.canvas.width && height === gl.canvas.height) {
        present();
        presented();
      }
      if (pending) clock.frame(pending);
      pending = null;
    }
    clock.frame(poll);
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    if (unavailable) gl.canvas.removeEventListener('webglcontextlost', lost);
    if (fence) gl.deleteSync(fence);
    clock.dispose?.();
  }
  return { ...clock, frame, afterDraw, watchLoss, dispose };
}
