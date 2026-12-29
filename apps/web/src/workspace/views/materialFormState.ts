import { TOOL_MATERIALS, userValue, type BehaviourKind, type CoolantNeed, type HardnessScale, type MaterialCutting, type SafetySeverity, type Sourced } from '@synthetos/library';
import type { Material, MaterialFields, PurchaseLink } from '../library.ts';
import { toolMaterialLabel as toolMaterialName } from '../tools/labels.ts';

export interface CutForm {
  readonly on: boolean;
  readonly vcMin: string;
  readonly vcMax: string;
  readonly fzMin: string;
  readonly fzMax: string;
  readonly ap: readonly string[];
  readonly ae: readonly string[];
}

export interface MaterialFormState {
  readonly name: string;
  readonly family: Material['family'];
  readonly grade: string;
  readonly description: string;
  readonly notes: string;
  readonly coolantNeed: CoolantNeed;
  readonly coolantReason: string;
  readonly hardness: string;
  readonly hardnessScale: HardnessScale;
  readonly density: string;
  readonly kc: string;
  readonly cutting: Readonly<Record<string, CutForm>>;
  readonly safety: readonly { readonly severity: SafetySeverity; readonly text: string }[];
  readonly behaviour: readonly { readonly kind: BehaviourKind; readonly text: string }[];
  readonly sheets: string;
  readonly bars: string;
  readonly purchase: readonly PurchaseLink[];
}

export const FRAMES = ['hobby', 'medium', 'rigid'] as const;
const str = (n: number | undefined): string => (n === undefined ? '' : String(n));

export function cutFormOf(c: MaterialCutting | undefined): CutForm {
  const chip = c?.chipload.value;
  const e = c?.engagement.value;
  return {
    on: c !== undefined,
    vcMin: str(c?.vc.value.min),
    vcMax: str(c?.vc.value.max),
    fzMin: chip?.kind === 'factor' ? str(chip.min) : '',
    fzMax: chip?.kind === 'factor' ? str(chip.max) : '',
    ap: [str(e?.hobby.ap), str(e?.medium.ap), str(e?.rigid.ap)],
    ae: [str(e?.hobby.ae), str(e?.medium.ae), str(e?.rigid.ae)],
  };
}

function basicFields(m: Material | null) {
  return {
    name: m?.name ?? '',
    family: m?.family ?? 'wood',
    grade: m?.grade ?? '',
    description: m?.description ?? '',
    notes: m?.notes ?? '',
    coolantNeed: m?.coolant.need ?? 'none',
    coolantReason: m?.coolant.reason ?? '',
  };
}

function physicalFields(m: Material | null) {
  return {
    hardness: str(m?.physical.hardness?.value.value),
    hardnessScale: m?.physical.hardness?.value.scale ?? 'HB',
    density: str(m?.physical.density?.value),
    kc: str(m?.physical.kc?.value),
  };
}

function details(m: Material | null) {
  return {
    cutting: Object.fromEntries(TOOL_MATERIALS.map((t) => [t, cutFormOf(m?.cutting.find((c) => c.toolMaterial === t))])),
    safety: m?.safety ?? [],
    behaviour: m?.behaviour ?? [],
    sheets: (m?.stockForms ?? []).flatMap((s) => (s.kind === 'sheet' ? [String(s.thickness)] : [])).join(', '),
    bars: (m?.stockForms ?? []).flatMap((s) => (s.kind === 'bar' ? [String(s.diameter)] : [])).join(', '),
    purchase: m?.purchase ?? [],
  };
}

/** The form's starting state: a new material, or the fields of one of mine. */
export function materialFormOf(m: Material | null): MaterialFormState {
  return { ...basicFields(m), ...physicalFields(m), ...details(m) };
}

/** A number the user typed, kept with its original source when unchanged, or recorded as theirs. */
function keep<T>(typed: T, original: Sourced<T> | undefined): Sourced<T> {
  return original !== undefined && JSON.stringify(original.value) === JSON.stringify(typed) ? original : userValue(typed);
}

const parse = (s: string): number | null => {
  const n = Number.parseFloat(s);
  return s.trim() !== '' && Number.isFinite(n) ? n : null;
};


function physicalValues(f: MaterialFormState, original: Material | null) {
  const physical: Record<string, unknown> = {};
  const hv = parse(f.hardness);
  if (hv !== null) physical['hardness'] = keep({ value: hv, scale: f.hardnessScale }, original?.physical.hardness);
  const dv = parse(f.density);
  if (dv !== null) physical['density'] = keep(dv, original?.physical.density);
  const kv = parse(f.kc);
  if (kv !== null) physical['kc'] = keep(kv, original?.physical.kc);
  return physical;
}

function frameValues(c: CutForm, t: MaterialCutting['toolMaterial']) {
  const eng: Record<string, { ap: number; ae: number }> = {};
  for (let i = 0; i < 3; i++) {
    const ap = parse(c.ap[i] ?? '');
    const ae = parse(c.ae[i] ?? '');
    if (ap === null || ae === null) return `Enter the depth and width for each machine frame (${toolMaterialName(t)} tools).`;
    eng[FRAMES[i] as string] = { ap, ae };
  }
  return eng as unknown as MaterialCutting['engagement']['value'];
}

function cuttingRow(t: MaterialCutting['toolMaterial'], c: CutForm, original: Material | null): MaterialCutting | string {
  const vcMin = parse(c.vcMin);
  const vcMax = parse(c.vcMax);
  if (vcMin === null || vcMax === null) return `Enter the surface speed range for ${toolMaterialName(t)} tools.`;
  const old = original?.cutting.find((x) => x.toolMaterial === t);
  const fzMin = parse(c.fzMin);
  const fzMax = parse(c.fzMax);
  const chip = fzMin !== null && fzMax !== null
    ? keep<MaterialCutting['chipload']['value']>({ kind: 'factor', min: fzMin, max: fzMax }, old?.chipload)
    : fzMin === null && fzMax === null ? old?.chipload : undefined;
  if (chip === undefined) return `Enter the chip load range for ${toolMaterialName(t)} tools.`;
  const engagement = frameValues(c, t);
  if (typeof engagement === 'string') return engagement;
  return {
    toolMaterial: t,
    vc: keep({ min: vcMin, max: vcMax }, old?.vc),
    chipload: chip,
    engagement: keep(engagement, old?.engagement),
  };
}

function cuttingValues(f: MaterialFormState, original: Material | null): MaterialCutting[] | string {
  if (f.safety.some((s) => s.severity === 'do-not-machine')) return [];
  const cutting: MaterialCutting[] = [];
  for (const t of TOOL_MATERIALS) {
    const c = f.cutting[t];
    if (!c?.on) continue;
    const row = cuttingRow(t, c, original);
    if (typeof row === 'string') return row;
    cutting.push(row);
  }
  return cutting;
}

const sizes = (s: string, sheet = false): number[] | string => {
  const parts = s.split(/[,\s]+/).filter((x) => x !== '');
  const out: number[] = [];
  for (const part of parts) {
    const n = Number(part);
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(part) || !Number.isFinite(n) || n <= 0) {
      const message = 'Stock sizes are positive numbers in millimetres, separated by commas.';
      return sheet ? `“${part}” — ${message}` : message;
    }
    out.push(n);
  }
  return out;
};

/** The form as material fields, or the first problem in plain words. */
export function fieldsFromForm(f: MaterialFormState, original: Material | null): MaterialFields | string {
  if (f.name.trim() === '') return 'Give the material a name.';
  const emptyNote = f.safety.findIndex(note => note.text.trim() === '');
  if (emptyNote >= 0) return `Safety note ${emptyNote + 1}: enter text or remove the note.`;
  const physical = physicalValues(f, original);
  const cutting = cuttingValues(f, original);
  if (typeof cutting === 'string') return cutting;
  const sheets = sizes(f.sheets, true);
  const bars = sizes(f.bars);
  if (typeof sheets === 'string') return sheets;
  if (typeof bars === 'string') return bars;
  return {
    name: f.name.trim().slice(0, 120),
    family: f.family,
    grade: f.grade.trim().slice(0, 120),
    physical,
    cutting,
    coolant: { need: f.coolantNeed, reason: f.coolantReason.trim().slice(0, 300) },
    behaviour: f.behaviour.filter((b) => b.text.trim() !== '').map((b) => ({ kind: b.kind, text: b.text.trim().slice(0, 300) })),
    safety: f.safety.map((s) => ({ severity: s.severity, text: s.text.trim().slice(0, 300) })),
    stockForms: [...sheets.map((thickness) => ({ kind: 'sheet' as const, thickness })), ...bars.map((diameter) => ({ kind: 'bar' as const, diameter }))],
    purchase: f.purchase,
    description: f.description.slice(0, 2000),
    notes: f.notes.slice(0, 4000),
  } as MaterialFields;
}
