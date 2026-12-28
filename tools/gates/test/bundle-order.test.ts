import { expect, it } from 'vitest';
import { BENCH_MARKER, SCAN_TARGETS, SERIAL_ASSET_DIR, TESTKIT_MARKER, scanBundle, scanText } from '../src/bundle/scan.ts';

it('orders markup checks before serial and inline script findings, with script-local excerpts', () => {
  const file = 'index.html';
  const source = '<img srcset="x, //cdn.example/a"><script>import(name); navigator.serial</script>';
  expect(scanText(file, source, 'production')).toEqual([
    { file, rule: 'protocol-relative-url', match: 'srcset … //cdn.example/a' },
    { file, rule: 'web-serial', match: 'navigator.serial' },
    { file, rule: 'capability-lookup', match: 'navigator.serial' },
    { file, rule: 'dynamic-import', match: 'import(name); navigator.serial' },
  ]);
});

it('checks transport markers, schemes, capabilities and imports in the same order for every target', () => {
  const text = [BENCH_MARKER, TESTKIT_MARKER, 'import(name); navigator.serial; window[k]; "?transport=mock"; "x:part";'].join('\n');
  for (const target of SCAN_TARGETS) {
    const common = ['testkit-marker', ...(target === 'bench' ? [] : ['bench-marker']), 'transport-query', 'url-scheme'];
    expect(scanText('assets/app.js', text, target).map(f => f.rule)).toEqual([
      ...common, 'web-serial', 'capability-lookup', 'capability-lookup', 'dynamic-import',
    ]);
    expect(scanText(`${SERIAL_ASSET_DIR}port.js`, text, target).map(f => f.rule)).toEqual([
      ...common, 'capability-lookup', 'dynamic-import',
    ]);
  }
});

it('reports bundle-wide requirements before file findings, preserving input order', () => {
  const files = ['z.js', 'a.js'].map(path => ({ path, bytes: new TextEncoder().encode('import(name)') }));
  expect(scanBundle(files, 'bench').map(f => [f.file, f.rule])).toEqual([
    ['.', 'empty-bundle'], ['.', 'bench-marker-missing'], ['_headers', 'headers-file'],
    ['z.js', 'dynamic-import'], ['a.js', 'dynamic-import'],
  ]);
});
