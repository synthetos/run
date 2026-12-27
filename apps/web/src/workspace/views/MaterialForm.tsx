import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { DialogWrap } from '../dialogs/DialogWrap.tsx';
import { toolMaterialLabel as toolMaterialName } from '../tools/labels.ts';
import { PurchaseLine, AddLink } from './PurchaseLinks.tsx';
import { Icon } from '../icons.ts';
import { focusOnMount, TabBar, TabPane } from '../ui.ts';
import { MATERIAL_FAMILIES, TOOL_MATERIALS, type BehaviourKind, type CoolantNeed, type HardnessScale, type SafetySeverity } from '@synthetos/library';
import { FAMILIES, type Material, type MaterialFields } from '../library.ts';
import { cutFormOf, fieldsFromForm, FRAMES, materialFormOf, type CutForm, type MaterialFormState } from './materialFormState.ts';

type FormTab = 'basics' | 'cutting' | 'safety' | 'stock';

const SEVERITY_LABEL: Readonly<Record<SafetySeverity, string>> = { 'do-not-machine': 'Do not machine', hazard: 'Hazard', caution: 'Caution', info: 'Note' };
const BEHAVIOUR_LABEL: Readonly<Record<BehaviourKind, string>> = { melts: 'Melts', 'work-hardens': 'Work-hardens', 'chip-evacuation': 'Chip evacuation', 'grain-direction': 'Grain direction' };

interface Pane {
  readonly f: MaterialFormState;
  readonly set: (patch: Partial<MaterialFormState>) => void;
  readonly tab: FormTab;
}

interface TextAreaOptions {
  label: string;
  value: string;
  onChange: (s: string) => void;
  max: number;
  rows: number;
}

function textArea({ label, value, onChange, max, rows }: TextAreaOptions): ComponentChild {
  return h('label', { class: 'field', key: label }, h('span', null, label), h('textarea', { class: 'text-area', rows, maxLength: max, value, onChange: (e: Event) => onChange((e.currentTarget as HTMLTextAreaElement).value.slice(0, max)) }));
}

const numIn = (label: string, value: string, onInput: (s: string) => void, unit = ''): ComponentChild =>
  h('label', { class: 'field', key: label }, h('span', null, label), h('span', { class: 'unit-input' }, h('input', { type: 'number', min: 0, step: 'any', value, onInput: (e: Event) => onInput((e.currentTarget as HTMLInputElement).value) }), unit === '' ? null : h('i', null, unit)));
const select = <T extends string>(label: string, value: T, options: readonly (readonly [T, string])[], onChange: (v: T) => void): ComponentChild =>
  h('label', { class: 'field', key: label }, h('span', null, label), h('span', { class: 'select-wrap' }, h('select', { value, onChange: (e: Event) => onChange((e.currentTarget as HTMLSelectElement).value as T) }, options.map(([v, l]) => h('option', { value: v, key: v }, l)))));

function frameEdit(values: readonly string[], index: number, value: string): string[] {
  return values.map((x, j) => j === index ? value : x);
}

function basicsPane({ f, set, tab }: Pane): ComponentChild {
  const text = (label: string, key: 'name' | 'grade' | 'coolantReason', max: number, placeholder = ''): ComponentChild =>
    h('label', { class: 'field', key }, h('span', null, label), h('span', { class: 'unit-input' }, h('input', { ...(key === 'name' ? { ref: focusOnMount } : {}), value: f[key], maxLength: max, placeholder, onInput: (e: Event) => set({ [key]: (e.currentTarget as HTMLInputElement).value } as Partial<MaterialFormState>) })));
  return h(
    TabPane,
    { prefix: 'mform', id: 'basics', current: tab, class: 'tpane form-pane' },
    h('div', { class: 'field-grid' }, text('Name', 'name', 120, 'Walnut, 6082-T6, …'), select('Family', f.family, MATERIAL_FAMILIES.map((x) => [x, FAMILIES[x]] as const), (family) => set({ family }))),
    h('div', { class: 'field-grid' }, text('Grade', 'grade', 120, 'Optional'), select<CoolantNeed>('Coolant', f.coolantNeed, [['required', 'Required'], ['recommended', 'Recommended'], ['none', 'None'], ['avoid', 'Avoid']], (coolantNeed) => set({ coolantNeed }))),
    text('Why (coolant)', 'coolantReason', 300, 'Aluminium welds to the flutes without air or mist'),
    textArea({ label: 'Description', value: f.description, onChange: (description) => set({ description }), max: 2000, rows: 2 }),
    textArea({ label: 'Notes', value: f.notes, onChange: (notes) => set({ notes }), max: 4000, rows: 2 }),
  );
}

function cuttingPane({ f, set, tab }: Pane): ComponentChild {
  const cut = (t: string): CutForm => f.cutting[t] ?? cutFormOf(undefined);
  const setCut = (t: string, patch: Partial<CutForm>): void => set({ cutting: { ...f.cutting, [t]: { ...cut(t), ...patch } } });
  const banned = f.safety.some((s) => s.severity === 'do-not-machine');
  return h(
    TabPane,
    { prefix: 'mform', id: 'cutting', current: tab, class: 'tpane form-pane' },
    h('h3', { class: 'tan-label' }, 'Physical'),
    h(
      'div',
      { class: 'field-grid four' },
      numIn('Hardness', f.hardness, (hardness) => set({ hardness })),
      select<HardnessScale>('Scale', f.hardnessScale, [['HB', 'HB'], ['HRB', 'HRB'], ['HRC', 'HRC'], ['HRM', 'HRM'], ['shore-D', 'Shore D'], ['janka-N', 'Janka (N)']], (hardnessScale) => set({ hardnessScale })),
      numIn('Density', f.density, (density) => set({ density }), 'g/cm³'),
      numIn('Cutting force kc', f.kc, (kc) => set({ kc }), 'N/mm²'),
    ),
    banned
      ? h('p', { class: 'fine' }, 'A material marked "Do not machine" has no cutting data.')
      : TOOL_MATERIALS.map((t) => {
          const c = cut(t);
          return h(
            'fieldset',
            { key: t, class: `cut-fields${c.on ? '' : ' off'}` },
            h('legend', null, h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: c.on, onChange: (e: Event) => setCut(t, { on: (e.currentTarget as HTMLInputElement).checked }) }), ` ${toolMaterialName(t)} tools`)),
            c.on
              ? h(
                  'div',
                  { class: 'field-grid four' },
                  numIn('Surface speed from', c.vcMin, (vcMin) => setCut(t, { vcMin }), 'm/min'),
                  numIn('to', c.vcMax, (vcMax) => setCut(t, { vcMax }), 'm/min'),
                  numIn('Chip load from', c.fzMin, (fzMin) => setCut(t, { fzMin }), '× diameter'),
                  numIn('to', c.fzMax, (fzMax) => setCut(t, { fzMax }), '× diameter'),
                  ...FRAMES.flatMap((fr, i) => [
                    numIn(`Depth, ${fr} frame`, c.ap[i] ?? '', (v) => setCut(t, { ap: frameEdit(c.ap, i, v) }), '× diameter'),
                    numIn(`Width, ${fr} frame`, c.ae[i] ?? '', (v) => setCut(t, { ae: frameEdit(c.ae, i, v) }), '× diameter'),
                  ]),
                )
              : null,
          );
        }),
  );
}

function safetyPane({ f, set, tab }: Pane): ComponentChild {
  return h(
    TabPane,
    { prefix: 'mform', id: 'safety', current: tab, class: 'tpane form-pane' },
    h('h3', { class: 'tan-label' }, 'Safety notes'),
    h('p', { class: 'fine' }, 'Shown wherever this material is chosen, never hidden.'),
    h(
      'ul',
      { class: 'row-editor' },
      f.safety.map((s, i) =>
        h(
          'li',
          { key: String(i) },
          h('span', { class: 'select-wrap' }, h('select', { value: s.severity, 'aria-label': `Safety note ${i + 1} severity`, onChange: (e: Event) => set({ safety: f.safety.map((x, j) => (j === i ? { ...x, severity: (e.currentTarget as HTMLSelectElement).value as SafetySeverity } : x)) }) }, (Object.keys(SEVERITY_LABEL) as SafetySeverity[]).map((k) => h('option', { value: k, key: k }, SEVERITY_LABEL[k])))),
          h('input', { value: s.text, maxLength: 300, 'aria-label': `Safety note ${i + 1}`, onInput: (e: Event) => set({ safety: f.safety.map((x, j) => (j === i ? { ...x, text: (e.currentTarget as HTMLInputElement).value } : x)) }) }),
          h('button', { type: 'button', class: 'icon-button quiet', 'data-action': 'remove-row', 'aria-label': `Remove safety note ${i + 1}`, onClick: () => set({ safety: f.safety.filter((_, j) => j !== i) }) }, Icon('trash', 14)),
        ),
      ),
    ),
    h('button', { type: 'button', class: 'small', 'data-action': 'add-safety', onClick: () => set({ safety: [...f.safety, { severity: 'caution', text: '' }] }) }, Icon('plus', 14), 'Add a safety note'),
    h('h3', { class: 'tan-label spaced' }, 'Behaviour'),
    h(
      'ul',
      { class: 'row-editor' },
      f.behaviour.map((b, i) =>
        h(
          'li',
          { key: String(i) },
          h('span', { class: 'select-wrap' }, h('select', { value: b.kind, 'aria-label': `Behaviour note ${i + 1} kind`, onChange: (e: Event) => set({ behaviour: f.behaviour.map((x, j) => (j === i ? { ...x, kind: (e.currentTarget as HTMLSelectElement).value as BehaviourKind } : x)) }) }, (Object.keys(BEHAVIOUR_LABEL) as BehaviourKind[]).map((k) => h('option', { value: k, key: k }, BEHAVIOUR_LABEL[k])))),
          h('input', { value: b.text, maxLength: 300, 'aria-label': `Behaviour note ${i + 1}`, onInput: (e: Event) => set({ behaviour: f.behaviour.map((x, j) => (j === i ? { ...x, text: (e.currentTarget as HTMLInputElement).value } : x)) }) }),
          h('button', { type: 'button', class: 'icon-button quiet', 'data-action': 'remove-row', 'aria-label': `Remove behaviour note ${i + 1}`, onClick: () => set({ behaviour: f.behaviour.filter((_, j) => j !== i) }) }, Icon('trash', 14)),
        ),
      ),
    ),
    h('button', { type: 'button', class: 'small', 'data-action': 'add-behaviour', onClick: () => set({ behaviour: [...f.behaviour, { kind: 'chip-evacuation', text: '' }] }) }, Icon('plus', 14), 'Add a behaviour note'),
  );
}

function stockPane({ f, set, tab }: Pane): ComponentChild {
  return h(
    TabPane,
    { prefix: 'mform', id: 'stock', current: tab, class: 'tpane form-pane' },
    h('h3', { class: 'tan-label' }, 'Stock sizes'),
    h(
      'div',
      { class: 'field-grid' },
      h('label', { class: 'field' }, h('span', null, 'Sheet thicknesses, mm'), h('span', { class: 'unit-input' }, h('input', { value: f.sheets, placeholder: '3, 6, 12', onInput: (e: Event) => set({ sheets: (e.currentTarget as HTMLInputElement).value }) }))),
      h('label', { class: 'field' }, h('span', null, 'Bar diameters, mm'), h('span', { class: 'unit-input' }, h('input', { value: f.bars, placeholder: '10, 20', onInput: (e: Event) => set({ bars: (e.currentTarget as HTMLInputElement).value }) }))),
    ),
    h('h3', { class: 'tan-label spaced' }, 'Where to buy'),
    f.purchase.length === 0 ? null : h('ul', { class: 'purchases' }, f.purchase.map((p, i) => h(PurchaseLine, { p, key: String(i), onRemove: () => set({ purchase: f.purchase.filter((_, j) => j !== i) }) }))),
    h(AddLink, {
      onAdd: (p) => {
        if (f.purchase.length >= 20) return 'Twenty links at most.';
        set({ purchase: [...f.purchase, p] });
        return null;
      },
    }),
  );
}

function cycleMaterialFocus(event: KeyboardEvent): void {
  if (event.key !== 'Tab' || !(event.currentTarget instanceof HTMLFormElement)) return;
  const fields = [...event.currentTarget.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]')]
    .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length > 0);
  const first = fields[0], last = fields.at(-1);
  if (!first || !last || event.target !== (event.shiftKey ? first : last)) return;
  event.preventDefault();
  (event.shiftKey ? last : first).focus();
}

export function MaterialForm({ initial, onClose, onSave }: { readonly initial: Material | null; readonly onClose: () => void; readonly onSave: (f: MaterialFields) => string | null }): ComponentChild {
  const [f, setF] = useState<MaterialFormState>(() => materialFormOf(initial));
  const [tab, setTab] = useState<FormTab>('basics');
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<MaterialFormState>): void => setF({ ...f, ...patch });
  const pane = { f, set, tab };
  return h(
    DialogWrap,
    { class: 'dialog-wrap', role: 'presentation', onDismiss: onClose },
    h(
      'form',
      {
        class: 'dialog wide material-form',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'material-form-title',
        'data-region': 'material-form',
        // Native submission cannot focus an invalid number in a hidden tab.
        noValidate: true,
        onKeyDown: cycleMaterialFocus,
        onSubmit: (e: Event) => {
          e.preventDefault();
          const form = e.currentTarget as HTMLFormElement;
          const invalid = Array.from(form.querySelectorAll<HTMLInputElement>('input[type=number]')).find(
            input => !input.validity.valid || (input.value !== '' && input.valueAsNumber <= 0),
          );
          if (invalid) {
            setTab('cutting');
            const name = invalid.labels?.[0]?.querySelector('span')?.textContent ?? 'Value';
            setError(`${name}: enter a number greater than zero or clear the field.`);
            requestAnimationFrame(() => invalid.focus());
            return;
          }
          if (!form.reportValidity()) return;
          const fields = fieldsFromForm(f, initial);
          if (typeof fields === 'string') {
            setError(fields);
            return;
          }
          setError(onSave(fields));
        },
      },
      h('div', { class: 'dialog-head' }, h('h2', { id: 'material-form-title' }, initial === null ? 'New material' : `Edit ${initial.name}`), h('button', { type: 'button', class: 'icon-button quiet', 'data-action': 'close-material', 'aria-label': 'Close', onClick: onClose }, '×')),
      h(TabBar<FormTab>, {
        label: 'Material fields',
        prefix: 'mform',
        variant: 'underline',
        current: tab,
        onSelect: setTab,
        tabs: [
          { id: 'basics', label: 'Basics' },
          { id: 'cutting', label: 'Physical and cutting' },
          { id: 'safety', label: 'Safety and behaviour', ...(f.safety.length === 0 ? {} : { badge: String(f.safety.length) }) },
          { id: 'stock', label: 'Stock and links' },
        ],
      }),
      basicsPane(pane),
      cuttingPane(pane),
      safetyPane(pane),
      stockPane(pane),
      error === null ? null : h('p', { class: 'field-error', role: 'alert' }, error),
      h(
        'div',
        { class: 'dialog-actions' },
        h('span', { class: 'fine grow' }, 'Run marks these values as yours.'),
        h('button', { type: 'button', 'data-action': 'cancel-material', onClick: onClose }, 'Cancel'),
        h('button', { type: 'submit', class: 'primary', 'data-action': 'save-material' }, initial === null ? 'Create material' : 'Save changes'),
      ),
    ),
  );
}
