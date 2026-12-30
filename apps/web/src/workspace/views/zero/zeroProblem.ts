import { inwardSigns, placementOffset, stockFootprint, type Job } from '../../jobModel.ts';
import { pastEdgesText, type Margins } from '../../placeMargins.ts';

const size = (n: number) => Number(n.toFixed(1));
export function zeroProblem(job: Job, m: Margins) {
  const text = pastEdgesText(m);
  if (!text) return null;
  if (m.rim !== undefined) return { text };
  const { w, d } = stockFootprint(job.setup.stock);
  const width = w-m.right-m.left, depth = d-m.front-m.back;
  if (width > w + 0.05) return { text: 'The cut is '+size(width)+' mm wide. The stock is '+size(w)+'.' };
  if (depth > d + 0.05) return { text: 'The cut is '+size(depth)+' mm deep. The stock is '+size(d)+'.' };
  const o = placementOffset(job), s = inwardSigns(job.placement.datum.corner);
  const x = o.x + s.x*(m.right-m.left)/2, y = o.y + s.y*(m.back-m.front)/2;
  if (Math.max(Math.abs(x),Math.abs(y)) > 10000) return { text };
  return { text, shift: { x, y } };
}

export function actLine(job: Job) {
  const o = placementOffset(job), s = inwardSigns(job.placement.datum.corner);
  const dx = o.x*s.x, dy = o.y*s.y;
  const parts = [
    dx && Math.abs(dx).toFixed(1)+' mm '+(dx > 0 ? 'right' : 'left'),
    dy && Math.abs(dy).toFixed(1)+' mm '+(dy > 0 ? 'back' : 'forward'),
  ].filter(Boolean);
  const origin = job.placement.datum.corner === 'center' ? 'centre' : 'corner';
  const where = parts.length ? ', '+parts.join(' and ')+' of the '+origin : '';
  return 'Jog to the blue point'+where+', then press Zero.';
}
