import { outsideDraft } from './scaling.ts';
import { changeRisk, type SettingsFile } from '@synthetos/schema';
import { valueWordsOf } from '../../../settings/meta.ts';
import { numberWords } from '../../../settings/units.ts';
import type { SetupBoard, Values } from './types.ts';

interface Role {
  part: string;
  role: string;
  axisKey?: string;
}

function roleOf(board: SetupBoard, key: string): Role | null {
  for (const motor of board.motors) {
    const role = keyRole(motor.keys,key);
    if (role) return {part:motor.name,role,axisKey:motor.keys.axis};
  }
  for (const axis of board.axes) {
    const role = keyRole(axis.keys,key);
    if (role) return {part:axis.name+' axis',role};
  }
  const input = board.inputs.find(i => i.key === key);
  if (input) return {part:input.name,role:'input'};
  if (board.inputs.some(i => i.contact === key)) return {part:'All switches',role:'contact'};
  if (board.probeContact === key) return {part:'Probe',role:'contact'};
  if (!board.spindle) return null;
  const role = keyRole(board.spindle.keys,key);
  return role ? {part:board.spindle.name,role:role === 'direction' ? 'spindleDirection' : role} : null;
}

function keyRole(keys: object, key: string) {
  return Object.entries(keys).find(([,token]) => token === key)?.[0];
}

function shortValue({board,inches}: {board:SetupBoard; inches:boolean}, {role,axisKey}: Role, values: Values, value: number) {
  if (role === 'axis') return board.axes.find(a => a.value === value)?.name;
  if (role === 'micro' && value > 1) return '1/'+value;
  if (role === 'angle') return String(value)+'°';
  if (role === 'travel' && axisKey) {
    const axis = board.axes.find(a => a.value === values[axisKey]);
    if (!axis) return numberWords(value);
    return numberWords(value)+(axis.turns ? '°' : inches ? ' in' : ' mm');
  }
  if (['cwLow','cwHigh','ccwLow','ccwHigh'].includes(role)) return numberWords(value)+' rpm';
  return board.shortValues[role]?.[value];
}

function unchangedAngle(board:SetupBoard, read:Values, draft:Readonly<Record<string,number>>, key:string) {
  const angle=board.motors.find(m=>m.keys.micro===key)?.keys.angle;
  if (!angle || angle in draft || !outsideDraft(draft)?.has(angle)) return '';
  const value=read[angle];
  return typeof value==='number' ? ' · '+numberWords(value)+'°' : '';
}

/** Use the reviewed risk unchanged, including the full consequence and after-write warning. */
export function describeChange({board,defs,inches}: {board:SetupBoard; defs:SettingsFile; inches:boolean}, read: Values, draft: Readonly<Record<string,number>>, key: string) {
  const entry = roleOf(board,key);
  const def = defs.tokens.get(key);
  const was = read[key];
  const now = draft[key];
  if (!entry || !def || typeof was !== 'number' || now === undefined || (now === was && entry.role !== 'angle')) return null;
  const words = (v: number, values: Values) => shortValue({board,inches},entry,values,v) ?? valueWordsOf(def,v,inches);
  return {
    key, part:entry.part, what:board.shortNames[entry.role] ?? def.short,
    from:words(was,read), to:words(now,{...read,...draft})+unchangedAngle(board,read,draft,key),
    risk:changeRisk(defs.dialect,key,was,now),
  };
}
