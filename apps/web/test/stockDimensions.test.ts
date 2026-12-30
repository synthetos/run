import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { activeJobStore, SEED_JOB } from '../src/workspace/jobModel.ts';
import { JobSetupPanel } from '../src/workspace/views/SetupView.tsx';
import { byAttr, one, root, text, type El } from './tree.ts';

it.each(['Width X', 'Depth Y', 'Thickness', 'Diameter'])('refuses nonpositive %s without changing the active job', label => {
  const prior = activeJobStore.value.peek();
  const stock = label === 'Diameter' ? { ...SEED_JOB.setup.stock, shape: 'round' as const, diameter: 100 } : SEED_JOB.setup.stock;
  const job = { ...SEED_JOB, setup: { ...SEED_JOB.setup, stock } };
  try {
    activeJobStore.value.value = job;
    const panels: El[] = [];
    renderToString(h(() => {
      panels.push(root(h(JobSetupPanel, { step: 'stock', locked: false })));
      return null;
    }, null));
    const section = one(panels[0]!, byAttr('data-setup-section', 'stock'));
    const field = one(section, e => e.tag === 'label' && text(e) === label + 'mm');
    const control = one(field, e => e.tag === 'input').props;
    expect(control).toMatchObject({ inputmode: 'decimal', max: 10000 });
    const change = (event: unknown) => {
      (control.onInput as (e: unknown) => void)(event);
      (control.onBlur as () => void)();
    };
    for (const value of ['-1', '0', '10001']) {
      change({ currentTarget: { value } });
      expect(activeJobStore.value.peek() === job).toBe(true);
    }
    change({ currentTarget: { value: '10' } });
    expect(activeJobStore.value.peek() === job).toBe(false);
  } finally {
    activeJobStore.value.value = prior;
  }
});
