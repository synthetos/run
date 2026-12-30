import { h, type ComponentChild } from 'preact';
import { routerDial, type AdvisorFields } from '../../advisorModel.ts';

function spread(fields: AdvisorFields, count: number) {
  const low = Number(fields['minRpm']);
  const high = Number(fields['maxRpm']);
  if (!Number.isFinite(low) || !Number.isFinite(high) || low <= 0 || high < low) return [];
  return Array.from({ length: count }, (_, i) => ({
    setting: String(i + 1),
    rpm: i === 0 ? low : i === count - 1 ? high : Math.round(low + (high - low) * i / (count - 1)),
  }));
}

/** Keep the stored setting labels (some machines use letters), even when changing a speed. */
export function DialFields({ fields, onChange }: { fields: AdvisorFields; onChange: (key: string, value: string) => void }): ComponentChild {
  const saved = routerDial(fields);
  const rows = saved.length ? saved : spread(fields, 6);
  if (!rows.length) return null;
  function save(next: typeof rows) {
    onChange('dial', next.map(({ setting, rpm }) => setting + '=' + rpm).join(','));
  }
  function resize(event: Event) {
    const count = Number((event.currentTarget as HTMLInputElement).value);
    if (!Number.isInteger(count) || count < 2 || count > 100 || count === saved.length) return;
    const next = saved.slice(0, count);
    if (next.length < count) {
      const defaults = spread(fields, count);
      if (!defaults.length) return;
      next.push(...defaults.slice(next.length));
    }
    save(next);
  }
  return h('div', { class: 'analyze-question dial-positions', 'data-advisor': 'question', 'data-question': 'dial' },
    h('label', null, 'Dial positions', h('input', { type: 'number', min: 2, max: 100, value: rows.length,
      'data-advisor-field': 'dial', onChange: resize, onBlur: resize })),
    rows.map(({ setting, rpm }, index) => {
      function edit(event: Event) {
        const value = (event.currentTarget as HTMLInputElement).value;
        if (value && (saved.length === 0 || Number(value) !== rpm)) {
          save(rows.map((row, i) => i === index ? { setting, rpm: Number(value) } : row));
        }
      }
      return h('label', { key: index }, 'Position ' + setting + ' (rpm)', h('input', {
        type: 'number', 'data-dial': setting, value: rpm, min: fields['minRpm'], max: fields['maxRpm'],
        step: 'any', onChange: edit, onBlur: edit,
      }));
    }));
}
