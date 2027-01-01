import {
  placesBefore,
  type Axis,
  type SentLine
} from '@synthetos/safety';
import { LINE_FLAG } from '../types.ts';
import { applyActions } from './actions.ts';
import { addFinding } from './findings.ts';
import { feedAndWords, offsetsAndModes, unitsAndPlane } from './modal.ts';
import { outputsAndDwell, recordEnd, recordPause } from './outputs.ts';
import { ruleBlocks } from './rules.ts';
import { type InterpreterContext } from './state.ts';

export function executeStep(ctx: InterpreterContext, { i, has, params, src, n, axisWords, codes, letters, line, last }: ExecuteStepInput): void {


  if (ctx.uncertain) ctx.flags[i] = (ctx.flags[i] as number) | LINE_FLAG.UNCERTAIN;
  outputsAndDwell(ctx, { has, params });
  // Both streaming dialects set F before G20/G21, as in the safety model (deriveFeed).
  feedAndWords(ctx, { params, codes });
  unitsAndPlane(ctx, { has, src, n });
  offsetsAndModes(ctx, { has, axisWords, src });

  // The dialect's block rules, with this line's modes (TG: G28/G30 under G20 or G91).
  const rules = ruleBlocks(ctx, codes, letters);
  for (const r of rules) addFinding(ctx, src, n, 'block', r.id, r.reason);
  if (rules.length > 0) {
    ctx.flags[i] = (ctx.flags[i] as number) | LINE_FLAG.NOT_DRAWN;
    return;
  }
  recordOffsets(ctx, has, axisWords);
  ctx.notes.select(src, params.get('T'), has('M6') && ctx.job.manualToolChange);
  ctx.places = placesBefore(ctx.places, codes);
  applyActions(ctx, { has, params, axisWords, src, n, i, letters });
  if (line.barrier) ctx.notes.stop();
  recordPause(ctx, { codes, line, src, n, i });
  recordEnd(ctx, { codes, last, src, n });
  if (ctx.uncertain) ctx.flags[i] = (ctx.flags[i] as number) | LINE_FLAG.UNCERTAIN;
}

interface ExecuteStepInput {
  i: number;
  has: (c: string) => boolean;
  params: Map<string, number>;
  src: number;
  n: number;
  axisWords: Map<Axis, number>;
  codes: string[];
  letters: Set<string>;
  line: SentLine;
  last: boolean
}

function recordOffsets(ctx: InterpreterContext, has: ExecuteStepInput['has'], words: ExecuteStepInput['axisWords']) {
  if (has('G92.1') || has('G92.2') || has('G49')) ctx.notes.clearZ();
  if (has('G92.3') || (words.has('Z') && (has('G92') || has('G43.1')))) ctx.notes.shiftedZ();
}
