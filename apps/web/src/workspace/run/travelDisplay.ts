import { snapshotOf, type LiveView } from '../model.ts';
import type { TravelAsk } from './readyModel.ts';

type Limit = Pick<Extract<TravelAsk, { kind: 'past' }>, 'axis' | 'unit' | 'reach' | 'limit'>;

/** Display only. Never infer a stored mm setting by rounding the inch report. */
export function displayLimit(p: Limit, view: LiveView | null): number {
  if (p.unit !== 'mm' || !view || view.readout.settingsUnit !== 1 || view.apply.kind === 'writing') return p.limit;
  if (!['recorded', 'match', 'drift', 'noBoardId'].includes(view.readout.phase.kind)) return p.limit;
  const s = snapshotOf(view);
  if (!s || s.overlays.length || s.base === 'NOT_CONNECTED') return p.limit;
  const axis = p.axis.toLowerCase();
  const side = p.reach > p.limit ? 'tm' : 'tn';
  const mm = view.readout.settings[axis + side];
  return typeof mm === 'number' && sameLimit(s.values, p, side, mm) ? mm : p.limit;
}

function sameLimit(values: NonNullable<ReturnType<typeof snapshotOf>>['values'], p: Limit, side: string, mm: number): boolean {
  const unit = values['unit'];
  const group = values[p.axis.toLowerCase()];
  if (unit?.status !== 0 || unit.value !== 0 || group?.status !== 0) return false;
  const fields = group.value;
  if (typeof fields !== 'object' || !fields || Array.isArray(fields)) return false;
  const inches = (fields as Record<string, unknown>)[side];
  return typeof inches === 'number' && Math.round(inches * 25400) / 1000 === p.limit
    && Math.abs(inches - mm / 25.4) <= 0.0005;
}
