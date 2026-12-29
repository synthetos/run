import { EVENT, EVENT_FLAG, parseLine, type EventTape, type Finding } from '@synthetos/gcode';
import { lineText } from './lines.ts';

export interface MotionCoverage {
  readonly total: number;
  readonly modelled: number;
  readonly arcsMeasured: boolean;
}

const MOVE = 1;
const ARC = 2;
const UNKNOWN = 4;

// Rejected lines can be absent from the tape. Inspect only these for motion words.
function rejectedMotion(raw: string): number {
  const { words } = parseLine(raw);
  const hasG = (...values: number[]) => words.some(w => w.letter === 'G' && values.includes(w.value));
  if (hasG(10, 92, 43.1)) return 0;
  if (hasG(2, 3) || words.some(w => 'IJK'.includes(w.letter))) return MOVE | ARC;
  return hasG(0, 1, 28, 30) || words.some(w => 'XYZABC'.includes(w.letter)) ? MOVE : 0;
}

function markEvents(tape: EventTape, lines: Uint8Array): void {
  for (let i = 0; i < tape.count; i++) {
    const line = tape.source[i]!;
    const flags = tape.flags[i]!;
    if (flags & EVENT_FLAG.INSERTED) continue;
    const kind = tape.kinds[i];
    if (kind === EVENT.UNMODELLED) lines[line] = lines[line]! | UNKNOWN;
    if (kind !== EVENT.LINE && kind !== EVENT.ARC) continue;
    lines[line] = lines[line]! | MOVE | (kind === EVENT.ARC ? ARC : 0);
    if (flags & (EVENT_FLAG.UNCERTAIN | EVENT_FLAG.ROTARY)) lines[line] = lines[line]! | UNKNOWN;
  }
}

export function motionCoverage(tape: EventTape, findings: readonly Finding[], bytes: Uint8Array, spans: Uint32Array): MotionCoverage {
  const lines = new Uint8Array(spans.length / 2 + 1);
  markEvents(tape, lines);
  for (const f of findings) if (f.severity === 'block' && f.line > 0) lines[f.line] = lines[f.line]! | UNKNOWN;

  let total = 0, modelled = 0, arcs = 0, blockedArc = false;
  for (let line = 1; line < lines.length; line++) {
    let bits = lines[line]!;
    if (bits === UNKNOWN) bits |= rejectedMotion(lineText(bytes, spans, line - 1));
    if (!(bits & MOVE)) continue;
    total++;
    if (!(bits & UNKNOWN)) modelled++;
    if (bits & ARC) {
      arcs++;
      if (bits & UNKNOWN) blockedArc = true;
    }
  }
  return { total, modelled, arcsMeasured: arcs > 0 && !blockedArc };
}
