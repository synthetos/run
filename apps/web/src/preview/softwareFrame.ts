import { browserFrameClock, type FrameClock } from './frameBudget.ts';

// A visible WebGL canvas can force synchronous readback at compositor commit.
// On software GL, present a finished bitmap instead of waiting on the GPU there.
export function drawingTarget(el: HTMLCanvasElement, software: boolean, source: () => unknown) {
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
      return { gl, clock: presentingClock(clock, gl, present, source) };
    }
  }
  return { gl: el.getContext('webgl2', { antialias: !software }), clock };
}

// Keep FrameBudget's one outstanding draw and measure through presentation.
// Never block the page waiting for completion. A resize queues a fresh draw.
export function presentingClock(clock: FrameClock, gl: WebGL2RenderingContext, present: () => void, source: () => unknown): FrameClock {
  let waiting = false;
  let fence: WebGLSync | null = null;
  let pending: (() => void) | null = null;
  let disposed = false;
  function frame(draw: () => void) {
    if (waiting) pending = draw;
    else clock.frame(draw);
  }
  function afterFrame(measure: () => void) {
    waiting = true;
    const file = source();
    const { width, height } = gl.canvas;
    fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    function poll() {
      if (disposed) return;
      if (fence && gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) return clock.frame(poll);
      gl.deleteSync(fence);
      fence = null;
      waiting = false;
      if (source() === file && width === gl.canvas.width && height === gl.canvas.height && !gl.isContextLost()) {
        present();
        clock.afterFrame(measure);
      }
      if (pending) clock.frame(pending);
      pending = null;
    }
    clock.frame(poll);
  }
  function dispose() {
    disposed = true;
    gl.deleteSync(fence);
    clock.dispose?.();
  }
  return { ...clock, frame, afterFrame, dispose };
}
