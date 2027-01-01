import type { Wcs } from '@synthetos/safety';

import type { CutSystems } from './cutSystems.ts';

type Return = 'G28' | 'G30';
type Zero = { kind: 'zero'; code: 'G92' | 'G92.2' | 'G92.3' | 'G43.1' | 'G10'; line: number };
type Tool = { kind: 'tool'; tool: number; line: number };
type Saved = { kind: 'saved'; system: Wcs; line: number };
export type FileNote = Tool | Zero | Saved | {
  kind: 'machine'; code: Return | 'G53'; line: number; target: number | null; down: boolean;
};

export interface NoteBoard {
  homed: boolean;
  z: number | null;
  zero: number | null;
  /** Portion of the active Z offset outside the saved work system. */
  extra?: number | null;
  G28: number | null;
  G30: number | null;
  system: string | null;
  zeros?: Partial<Record<Wcs, number>>;
}

// A program loaded before Connect has no board coordinates. Keep only the
// expressions at machine returns, so these can use the current connection.
type Height = { base: 'machine' | 'z' | 'zero' | 'extra' | 'unknown' | Wcs | Return; mm: number };
type Traverse = { code: Return | 'G53'; line: number; from: Height; to: Height };
type Write = { saved: Saved; used: boolean; board: boolean };
export interface FileFacts {
  notes: (Tool | Zero)[];
  returns: Traverse[];
  writes: Write[];
}

export class NoteRecorder {
  readonly facts: FileFacts = { notes: [], returns: [], writes: [] };
  system: Wcs | 'zero' = 'zero';
  #last?: number;
  #pending: Tool | null = null;
  #tool = false;

  #height: Height = { base: 'z', mm: 0 };
  #stored: Partial<Record<Return, Height>> = {};
  readonly #writtenZ = new Set<Wcs>();
  #unresolved = false;
  #latest = new Map<Wcs, Write>();

  select(line: number, tool: number | undefined, manual: boolean) {
    if (tool !== undefined && tool !== this.#last) {
      this.#pending = tool > 0 && this.#last !== undefined ? { kind: 'tool', line, tool } : null;
      this.#last = tool;
    }
    if (manual) this.stop();
  }
  stop() { this.#pending = null; }

  cut(work: boolean) {
    if (this.#pending && !this.#tool) {
      this.facts.notes.push(this.#pending);
      this.#tool = true;
    }
    if (!work || !this.#latest.size) return;
    if (this.system === 'zero') {
      for (const write of this.#latest.values()) write.board = true;
    } else {
      const write = this.#latest.get(this.system);
      if (write) write.used = true;
    }
  }

  finish({ shift }: CutSystems): FileFacts {
    if (shift && shift.code !== 'G92.1') this.facts.notes.push({ kind: 'zero', code: shift.code, line: shift.line });
    return this.facts;
  }

  // An absolute work move after a shift can only use a reference we still know.
  shiftedZ() { this.#unresolved = true; }

  write(system: Wcs, line: number, z: boolean, absolute: boolean) {
    if (z) {
      this.#writtenZ.add(system);
      if (!absolute) this.shiftedZ();
    }
    const write: Write = { saved: { kind: 'saved', line, system }, used: false, board: false };
    this.#latest.set(system, write);
    this.facts.writes.push(write);
  }

  store(code: Return) { this.#stored[code] = this.#height; }

  returnTo(code: Return, line: number) {
    const to = this.#stored[code] ?? { base: code, mm: 0 };
    this.facts.returns.push({ line, code, from: this.#height, to });
    this.#height = to;
  }

  #reference(): Height['base'] {
    if (this.#unresolved) return 'unknown';
    if (this.system === 'zero') return this.#writtenZ.size ? 'unknown' : 'zero';
    // The interpreter already included the new G10 L2 number in the endpoint.
    return this.#writtenZ.has(this.system) ? 'extra' : this.system;
  }

  move(line: number, z: number, delta: number, { g53, relative }: { g53: boolean; relative: boolean }) {
    const from = this.#height;
    if (relative) this.#height = { base: from.base, mm: from.mm + delta };
    else this.#height = { base: g53 ? 'machine' : this.#reference(), mm: z };
    if (g53) this.facts.returns.push({ line, code: 'G53', from, to: this.#height });
  }
}

function height(h: Height, b: NoteBoard) {
  if (h.base === 'unknown') return null;
  const base = h.base === 'machine' ? 0 : h.base === 'G28' || h.base === 'G30' || h.base === 'z' || h.base === 'zero' || h.base === 'extra'
    ? b[h.base] : h.base === b.system ? b.zero : b.zeros?.[h.base];
  return base == null ? null : base + h.mm;
}

function firstReturn(records: Traverse[], board: NoteBoard): FileNote | undefined {
  for (const { code, line, from, to } of records) {
    const start = height(from, board), target = height(to, board);
    const known = board.homed && start !== null && target !== null;
    if (known && target >= start) continue;
    return { kind: 'machine', line, code, target, down: known };
  }
  return undefined;
}

/** Display only. No effect on the verdict, barriers or bytes sent. */
export function fileNotes(facts: FileFacts, board?: NoteBoard): FileNote[] {
  const all: FileNote[] = [...facts.notes];
  for (const { saved, board: current, used } of facts.writes) {
    if (used || (current && (!board?.system || board.system === saved.system))) all.push({ kind: 'zero', code: 'G10', line: saved.line });
    else all.push(saved);
  }
  const machine = board && firstReturn(facts.returns, board);
  if (machine) all.push(machine);
  const first = new Map<FileNote['kind'], FileNote>();
  for (const note of all) {
    const prior = first.get(note.kind);
    if (!prior || note.line < prior.line) first.set(note.kind, note);
  }
  return [...first.values()].sort((a, b) => a.line - b.line);
}
