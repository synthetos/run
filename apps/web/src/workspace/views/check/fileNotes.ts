import { fileNotes, type FileNote, type NoteBoard } from '@synthetos/gcode';
import { WCS_CODES } from '@synthetos/safety';
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import { activeCode, zeroOf } from '../../cutZero.ts';
import { boardZero, type JobUi } from '../../jobUi.ts';
import { homedHere } from '../../switchEvidence.ts';

type Snapshot = NonNullable<JobUi['snapshot']>;

function stored(s: Snapshot, key: string, scale: number | null) {
  const read = s.values[key];
  if (scale === null || read?.status !== 0) return null;
  const z = (read.value as { z?: unknown } | null)?.z;
  return typeof z === 'number' && Number.isFinite(z) ? z * scale : null;
}

function unitScale(s: Snapshot) {
  const unit = (s.values['unit']?.status === 0 ? s.values['unit'].value : null) ?? s.live.unit;
  return unit === 0 ? 25.4 : unit === 1 ? 1 : null;
}

function numbers(s: Snapshot): NoteBoard {
  const scale = unitScale(s);
  const zeros: NonNullable<NoteBoard['zeros']> = {};
  for (const code of WCS_CODES) {
    const zero = zeroOf(s, code);
    if (zero) zeros[code] = zero.z;
  }
  // Machine position is always mm, even when stored returns are in inches.
  const z = s.live.mpo?.z;
  const system = activeCode(s);
  const zero = boardZero(s)?.z ?? null;
  const saved = system && stored(s, system.toLowerCase(), scale);
  const extra = zero !== null && typeof saved === 'number' ? zero - saved : null;
  return {
    homed: homedHere(s, 'z'), z: typeof z === 'number' && Number.isFinite(z) ? z : null,
    zero, system, extra, zeros,
    G28: stored(s, 'g28', scale), G30: stored(s, 'g30', scale),
  };
}

export function checkNotes(result: PreviewResult, s?: Snapshot | null) {
  const facts = result.fileNotes;
  if (!facts) return [];
  return fileNotes(facts, s && !s.overlays.includes('LOST') ? numbers(s) : undefined);
}

export function noteText(note: FileNote): string {
  const line = 'line ' + String(note.line) + ')';
  switch (note.kind) {
    case 'tool': return 'No stop for the new tool (T' + String(note.tool) + ', ' + line;
    case 'zero': return 'Moves its zero (' + note.code + ', ' + line;
    case 'saved': return 'Changes the saved ' + note.system + ' zero (G10, ' + line;
    case 'machine': {
      const target = note.target === null ? 'a stored Z' : 'machine Z' + String(Number(note.target.toFixed(6)));
      return (note.down ? 'Goes down to ' : 'Goes to ') + target + ' (' + note.code + ', ' + line;
    }
  }
}
