/** @jsxImportSource preact */
import { useLayoutEffect, useRef } from 'preact/hooks';
import { SEGMENT } from '@synthetos/gcode-view';
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import type { FileUnits } from '../../../gcode-worker/fileUnits.ts';
import { useStripDialog } from '../../dialogs/useDialogDismiss.ts';
import { jobStep } from '../../jobWorkflow.ts';

export type Choose = (choice: 'mm' | 'in' | 'later') => void;

export function sizeLabel(info: FileUnits, unit: 'mm' | 'in') {
  const size = (n: number) => n > 0 && n < 0.1 ? Number(n.toPrecision(2)) : Number(n.toFixed(1));
  return size(info.width) + ' × ' + size(info.height) + ' ' + unit;
}

// Use the file's path at the same scale in both columns. The small outline
// is deliberately 25.4 times smaller, regardless of the board's live mode.
function Outline({ result, scale }: { result: PreviewResult; scale: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx || !result.segments) return;
    const { vertices, kinds, cut } = result.segments;
    ctx.clearRect(0,0,320,200);
    ctx.beginPath();
    if (cut) {
      const factor = 194 * scale / Math.max(cut.maxX-cut.minX, cut.maxY-cut.minY, 0.001);
      const x = (i: number) => 160 + (vertices[i*3]! - (cut.minX+cut.maxX)/2) * factor;
      const y = (i: number) => 100 - (vertices[i*3+1]! - (cut.minY+cut.maxY)/2) * factor;
      for (let i = 1; i < kinds.length; i++) {
        if (kinds[i] !== SEGMENT.FEED && kinds[i] !== SEGMENT.ARC) continue;
        ctx.moveTo(x(i-1), y(i-1));
        ctx.lineTo(x(i), y(i));
      }
    } else {
      const info = result.fileUnits!;
      const factor = 194 * scale / Math.max(info.width, info.height, 0.001);
      const points = info.outline;
      if (!points) return;
      for (let i = 0; i < points.length; i += 4) {
        ctx.moveTo(160 + (points[i]! - info.width/2)*factor, 100 - (points[i+1]! - info.height/2)*factor);
        ctx.lineTo(160 + (points[i+2]! - info.width/2)*factor, 100 - (points[i+3]! - info.height/2)*factor);
      }
    }
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }, [result, scale]);
  return <canvas ref={canvas} aria-hidden="true" width={320} height={200}/>;
}

interface Choices { info: FileUnits; choose: Choose; result?: PreviewResult }
export function UnitButtons({ info, choose, result }: Choices) {
  return <div class="unit-choices">
    {!result && <strong>This looks like inches</strong>}
    {(['mm','in'] as const).map(unit => <div key={unit}>
      {result && <Outline result={result} scale={unit === 'mm' ? 1/25.4 : 1}/>}
      <b>{sizeLabel(info, unit)}</b>
      <button type="button" class={unit === 'in' ? 'primary' : ''} onClick={() => choose(unit)}>
        {unit === 'in' ? 'Use inches' : 'Keep mm'}
      </button>
    </div>)}
  </div>;
}

export function UnitDialog({ result, choose }: { result: PreviewResult; choose: Choose }) {
  const close = () => choose('later');
  const { ref } = useStripDialog(close, null);
  useLayoutEffect(() => {
    jobStep.value = 'file';
    ref.current?.querySelector<HTMLElement>('[role=dialog]')?.focus();
  }, [ref]);
  return <div ref={ref} class="dialog-wrap confirm-modal unit-modal">
    <div role="dialog" aria-modal="true" aria-labelledby="unit-title" tabIndex={-1} class="dialog">
      <header><h2 id="unit-title">This looks like inches</h2>
        <button type="button" aria-label="Close" onClick={close}>×</button></header>
      <UnitButtons result={result} info={result.fileUnits!} choose={choose}/>
    </div>
  </div>;
}
