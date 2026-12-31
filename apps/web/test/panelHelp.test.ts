import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, expect, it } from 'vitest';
import { jobStep } from '../src/workspace/jobWorkflow.ts';
import { PanelShell } from '../src/workspace/views/run/PanelShell.tsx';

const initial = jobStep.value;
afterEach(() => { jobStep.value = initial; });

const help = {
  stock: 'The block you will cut. Run checks the cut fits it and draws it in the 3D view. Width runs left to right, depth front to back.',
  zero: 'Your CAM program set zero when it made the file. Run never changes the file’s coordinates.',
  file: 'Open the G-code file your CAM program saved. Run reads it and never changes it.',
  check: 'Run read every line. Feeds and speeds are checked in Analyze.',
  run: 'Run checks the machine, the file and the zero before the job starts. Each row says what it found and what to do.',
} as const;

for (const step of Object.keys(help) as (keyof typeof help)[]) {
  it(`explains the ${step} step from its panel heading`, () => {
    jobStep.value = step;
    const panel = renderToString(h(PanelShell, { active: false }));
    expect(panel).toContain('panel-help-' + step);
    expect(panel).toContain(help[step]);
  });
}
