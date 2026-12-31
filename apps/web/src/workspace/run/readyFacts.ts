import type { FileFacts } from '../../gcode-worker/fileFacts.ts';
import { ZERO_TOLERANCE_MM, type ZeroCheck } from '../jobUi.ts';
import type { SpindleRanges } from '../spindleReadout.ts';
import { speedList } from './boardSpeed.ts';

export function zeroComparison(zero: ZeroCheck, advanced: boolean) {
  if (zero.state !== 'differs' || !zero.plan) return [];
  const { board, plan } = zero;
  const keys = (['x','y','z'] as const).filter(k => advanced || Math.abs(board[k]-plan[k]) > ZERO_TOLERANCE_MM);
  if (!keys.length) return [];
  const line = (p: typeof board) => keys.map(k => k.toUpperCase()+' '+p[k].toFixed(2).replace('-', '−')).join(' · ');
  return advanced ? ['Board '+line(board), 'Plan '+line(plan)] : ['Board '+line(board)+' · plan '+line(plan)];
}

interface Dial { readonly setting: string; readonly rpm: number }
export function spindleSpeeds(speeds: readonly number[], runs: FileFacts['toolRuns'], dial: readonly Dial[], ranges: SpindleRanges | null = null) {
  if (!speeds.length) return 'speed set by the machine';
  const positions = runs.map(({tool, speeds: rpm}) => {
    if (tool === null || rpm.length !== 1 || !speeds.includes(rpm[0]!)) return null;
    const match = dial.filter(d => d.rpm === rpm[0] && d.setting.trim());
    return match.length === 1 ? match[0]!.setting+' for T'+tool : null;
  });
  if (positions.length && !positions.includes(null) && speeds.every(s => runs.some(r => r.speeds.includes(s)))) {
    return 'Dial '+positions.join(', ');
  }
  return speedList(speeds, ranges, ', then ');
}
