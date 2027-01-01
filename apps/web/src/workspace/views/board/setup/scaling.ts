import { travelPerTurn } from './drives.ts';
import { stepsPerUnit } from '../../../boardFacts.ts';
import type { Axis, Motor, Values, SetupBoard, Driver } from './types.ts';

export function screwTravel(pick:number, inches:boolean) {
  return inches ? 1/pick : pick;
}

// settingWrite.wireNumber accepts eight decimals. TinyG stores float32 and
// prints fewer digits. Only the stored angle sets the actual step rate.
export function externalSteps(driver:Driver, physical:number, divisor:number) {
  if (!driver.outsideAngles.includes(physical) || !Number.isSafeInteger(divisor) || divisor < 1) return null;
  const ideal=physical*driver.reference/divisor;
  const angle=Number(ideal.toFixed(8));
  const stored=Math.fround(angle);
  if (!(stored > 0) || Math.abs(ideal / stored - 1) > 0.0001) return null;
  return {angle, micro:driver.reference};
}

// At fixed travel, rate is inverse to angle. A rounded reading can be
// half a unit of its last place away from the actual stored angle.
export function uncertainAngle(driver: Driver, reported: number) {
  return 0.5 / driver.angleScale > 0.0001 * reported;
}

export function speedLimit(driver:Driver, pulses:number, configured:number) {
  const rate = driver.pulsesPerSecond * 60 / pulses;
  return rate < configured && rate >= 1 ? Math.floor(rate) : null;
}

// A board reading cannot distinguish a 1.8° motor at 1/16 from 0.9° at 1/8.
// Retain only explicit choices within this draft and connection.
interface Choice {previousMicro:number; physical:number; divisor:number; epoch:number|undefined}
const choices=new WeakMap<object,Map<string,Choice>>();

export function outsideDraft(draft:object) {
  return choices.get(draft);
}

export function keepChoices(before:object, after:object, changed:string[]) {
  const current = choices.get(before);
  if (!current) return;
  const next = new Map(current);
  for (const key of changed) next.delete(key);
  choices.set(after,next);
}

export function rememberOutside(draft:object, token:string, choice:Choice) {
  const next = new Map(choices.get(draft));
  next.set(token,choice);
  choices.set(draft,next);
}

export function pulses(values:Values,{keys}:Motor) {
  const value=(key?:string)=>key && typeof values[key]==='number'?values[key]:undefined;
  return stepsPerUnit(value(keys.angle),value(keys.micro),value(keys.travel));
}

// st_refresh_move_time takes the slowest mapped motor, including duplicates.
export function axisLimit({board,values,inches}:{board:SetupBoard;values:Values;inches:boolean}, axis:Axis, build?:number) {
  const {driver}=board;
  if (!driver || !build || build<driver.limitSince || axis.turns || inches) return null;
  const speed=values[axis.keys.speed];
  if(typeof speed!=='number' || values[axis.keys.mode]!==board.axisModes.normal)return null;
  let most=0;
  for(const motor of board.motors) {
    if(values[motor.keys.axis]!==axis.value)continue;
    const steps=pulses(values,motor);
    if(!steps)return null;
    most=Math.max(most,steps);
  }
  return speedLimit(driver,most,speed);
}

// A program can switch units after settings were read. Pending lengths are
// always staged in mm. Only convert the display copy, never the write patch.
export function motorTravel(board:SetupBoard, source:Values, readUnit:number|null|undefined, inches:boolean) {
  const display={...source};
  if (readUnit==null || (readUnit===0)===inches) return source;
  for(const {keys} of board.motors) {
    const axis=board.axes.find(a=>a.value===source[keys.axis]);
    const key=keys.travel;
    if(!key || !axis || axis.turns)continue;
    const n=source[key];
    if(typeof n==='number')display[key]=Number((inches?n/25.4:n*25.4).toFixed(6));
  }
  return display;
}

// Multiply the typed decimal as whole pitch units so 20 × 6.1728 gives
// exactly the same draft value as typing 123.456 in the travel field.
export function beltTravel(teeth:number, pitch:number) {
  const raw=travelPerTurn({kind:'belt',teeth,pitch});
  if (raw===null || String(pitch).includes('e')) return raw;
  const scale=10 ** (String(pitch).split('.')[1]?.length ?? 0);
  const units=Math.round(pitch*scale);
  const total=units*teeth;
  return Number.isSafeInteger(total) && units/scale===pitch ? total/scale : raw;
}
