/** A file with several zeros has no single distance to an edge of the stock: nothing is said of one (RW-3). */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { SEED_JOB } from '../src/workspace/jobModel.ts';
import { PlacePanel } from '../src/workspace/views/PlacePanel.ts';
import { placementCut, stockWarning } from '../src/workspace/views/placementCut.ts';

const CUT = 'G0 X0 Y0\nG1 Z-1 F300\nG1 X-30 F900\nG0 Z5\n';

function open(text: string): void {
  const bytes = new TextEncoder().encode(`G21 G90 G17\n${text}M30\n`);
  currentFile.value = { name: 'a.nc', bytes, preview: analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result };
}
const card = () => renderToString(h(PlacePanel, { job: SEED_JOB, edit: () => {}, advanced: false, travel: null }));
afterEach(() => { currentFile.value = null; });

it.each(['', 'G54\n', 'G55\n'])('one zero (%j): a cut past the edge is said, with its distance', (system) => {
  open(system + CUT);
  expect(stockWarning(SEED_JOB)).toMatch(/past the left/);
  expect(card()).toContain('data-place="mismatch"');
});

it.each(['G54\n', ''])('two zeros (the first part says %j): no distance, and no wrong reason for that', (first) => {
  open(`${first}${CUT}G55\n${CUT}`);
  expect(placementCut(SEED_JOB).margins).toBeNull();
  expect(stockWarning(SEED_JOB)).toBeNull();
  const html = card();
  expect(html).not.toContain('data-place="mismatch"');
  expect(html).not.toContain('Margins need');
  expect(html).not.toContain('class="edge"');
});
