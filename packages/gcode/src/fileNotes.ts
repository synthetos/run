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
type Height = { cleared?: boolean; base: 'machine' | 'z' | 'zero' | 'extra' | 'unknown' | Wcs | Return; mm: number };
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
  #stopped = false;
  #missed: Tool | undefined;
  // Only the next M6 can explain a T word as preselection, even across intervening cuts.
  readonly #unmatched = new Map<number, Tool>();

  #height: Height = { base: 'z', mm: 0 };
  #stored: Partial<Record<Return, Height>> = {};
  readonly #writtenZ = new Set<Wcs>();
  #unresolved = false;
  #cleared = false;
  #latest = new Map<Wcs, Write>();

  select(line: number, tool: number | undefined, manual: boolean) {
    if (tool !== undefined && tool !== this.#last) {
      this.#pending = !this.#stopped && tool > 0 && this.#last !== undefined ? { kind: 'tool', line, tool } : null;
      this.#last = tool;
    }
    if (manual) {
      if (this.#last !== undefined) this.#unmatched.delete(this.#last);
      this.#missed ??= this.#unmatched.values().next().value;
      this.#unmatched.clear();
      this.stop();
    }
  }
  stop() { this.#pending = null; this.#stopped = true; }

  cut(work: boolean) {
    this.#stopped = false;
    if (this.#pending && !this.#unmatched.has(this.#pending.tool)) {
      this.#unmatched.set(this.#pending.tool, this.#pending);
    }
    this.#pending = null;
    if (!work || !this.#latest.size) return;
    if (this.system === 'zero') {
      for (const write of this.#latest.values()) write.board = true;
    } else {
      const write = this.#latest.get(this.system);
      if (write) write.used = true;
    }
  }

  finish({ shift }: CutSystems): FileFacts {
    const first = this.#missed ?? this.#unmatched.values().next().value;
    if (first) this.facts.notes.push(first);
    if (shift && shift.code !== 'G92.1') this.facts.notes.push({ kind: 'zero', code: shift.code, line: shift.line });
    return this.facts;
  }

  assumedShift(line: number) {
    this.facts.notes.push({ kind: 'zero', code: 'G92', line });
  }

  // An absolute work move after a shift can only use a reference we still know.
  // A header that removes no offset leaves the saved work zero usable.
  clearZ() { this.#cleared = true; }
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
    if (relative) this.#height = { ...from, mm: from.mm + delta };
    else if (g53) this.#height = { base: 'machine', mm: z };
    else this.#height = { base: this.#reference(), mm: z, cleared: this.#cleared };
    if (!g53) return;
    // The sender can split a slow move. The note describes the source line, including its final endpoint.
    const last = this.facts.returns.at(-1);
    if (last?.line === line && last.code === 'G53') last.to = this.#height;
    else this.facts.returns.push({ line, code: 'G53', from, to: this.#height });
  }
}

function height(h: Height, b: NoteBoard) {
  if (h.base === 'unknown' || (h.cleared && b.extra !== 0)) return null;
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
