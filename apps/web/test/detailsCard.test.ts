import { expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { motionView } from '../src/workspace/analysisState.ts';
import { DetailsCard } from '../src/workspace/views/analyze/DetailsCard.tsx';
import { all, byAttr, one, root, text } from './tree.ts';

function report(source: string) {
  return analyseBytes(new TextEncoder().encode(source), { dialect: 'tinyg-en', mode: 'full' }).result.analysis;
}

function footer(source: string) {
  const preview = analyseBytes(new TextEncoder().encode(source), { dialect: 'tinyg-en', mode: 'full' }).result;
  const view = motionView(preview.analysis, { live: null, saved: null, profile: null });
  return all(root(DetailsCard({ view, motion: preview.motionCoverage })), byAttr('data-analyze', 'model')).map(text);
}

it('counts source motions, including rejected and uncertain moves, without counting commands', () => {
  expect(footer('(empty)\n\n')).toEqual([]);
  expect(footer('G21 G90\nM30')).toEqual([]);
  expect(footer('G21 G90\nG1 X10 F600\nX20\nM30')).toEqual(['2 of 2 motion lines modelled.']);
  expect(footer('G21 G90\nG1 X10 F600\nG1 X12.3.4\nX40\nM30')).toEqual(['1 of 3 motion lines modelled.']);
  expect(footer('G21 G90\nT2 M6\nG43 H2\nG1 Z-2 F60\nG1 X30 F600\nG49\nM30')).toEqual(['0 of 2 motion lines modelled.']);
});

it('claims exact arcs only for modelled arcs with none rejected', () => {
  const arc = 'G21 G90 G17\nG2 X20 Y0 I10 J0 F600\n';
  expect(footer(arc)).toEqual(['1 of 1 motion line modelled. Arcs measured exactly.']);
  expect(footer(arc + 'G3 X40 Y0 R2\n')).toEqual(['1 of 2 motion lines modelled.']);
});

it('shows an empty reading and zero-width histogram bars when no cuts are present', () => {
  const view = motionView(report('G21 G90\nM30\n'), { live: null, saved: null, profile: null });
  const card = root(DetailsCard({ view }));
  expect(text(one(card, byAttr('data-analyze', 'axis-settings')))).toBe('Speeds not read yet.');
  const bars = all(card, byAttr('class', 'analyze-bar'));
  expect(bars.length).toBeGreaterThan(0);
  for (const bar of bars) expect(bar.props['style']).toEqual({ width: '0%' });
});

it('labels known speeds, leaves missing readings blank and scales the busiest bucket to full width', () => {
  const live = { dialect: 'tinyg-en', boardId: 'sample', unit: 1, at: 42, vm: { X: 2500 }, fr: { Y: 800 }, jm: {} };
  const view = motionView(report('G21 G90\nG1 X10 F100\nG1 X20\nM30\n'), { live, saved: null, profile: null });
  const card = root(DetailsCard({ view }));
  const settings = one(card, byAttr('data-analyze', 'axis-settings'));
  expect(settings.tag).toBe('table');
  const cells = all(settings, el => el.tag === 'td').map(text);
  expect(cells).toEqual(['2,500 mm/minBoard settings', '—', '—', '800 mm/minBoard settings', '—', '—']);
  const bars = all(card, byAttr('class', 'analyze-bar'));
  expect(bars.map(bar => bar.props['style'])).toContainEqual({ width: '100%' });
  expect(footer('G21 G90\nG1 X10 F100\nG1 X20\nM30\n')).toEqual(['2 of 2 motion lines modelled.']);
});
