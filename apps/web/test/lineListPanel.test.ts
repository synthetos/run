import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { describe, expect, it, vi } from 'vitest';
import { lineSpans } from '../src/gcode-worker/lines.ts';
import { LineList } from '../src/preview/LineList.tsx';

const bytes = new TextEncoder().encode('G1 X1\r\nM30\n'.repeat(100));
const data = { bytes, spans: lineSpans(bytes), verdicts: Uint8Array.of(0, 4) };
const props = { data, highlightLine: 2, revealLine: 0, executingLine: 3, fetchFindings: async () => [] };

describe('LineList before measuring the viewport', () => {
  it('shows initial Follow and jump controls, without triggering worker or job actions', () => {
    const fetchFindings = vi.fn(props.fetchFindings);
    const onBreakpoints = vi.fn();
    const html = renderToString(h(LineList, { ...props, fetchFindings, onBreakpoints }));
    expect(html).toContain('Go to line, 1 to 200');
    expect(html).toMatch(/aria-pressed="true" data-gcode="follow"/);
    expect(html).toContain('Click the margin to add a breakpoint.');
    expect(html).not.toContain('data-gcode="jump-to-current"');
    expect(html).not.toContain('data-gcode="report"');
    expect(fetchFindings).not.toHaveBeenCalled();
    expect(onBreakpoints).not.toHaveBeenCalled();
  });

  it('keeps one-based verdicts, report actions and execution distinct in the overscan window', () => {
    const html = renderToString(h(LineList, { ...props, onReportLine: vi.fn() }));
    expect(html.match(/role="listitem"/g)).toHaveLength(35);
    expect(html.match(/data-gcode="report"/g)).toHaveLength(35);
    expect(html).toContain('Report a problem with line 35');
    expect(html).toContain('data-line="2" data-verdict="block" data-highlight="true"');
    expect(html).toContain('data-line="3" data-verdict="ok" data-odd="true" data-executing="true"');
    expect(html).toContain('>M30</code>');
  });
});

it('mounts the assumed viewport before adding overscan on the first size notification', () => {
  vi.stubGlobal('ResizeObserver', class {});
  try {
    const html = renderToString(h(LineList, { ...props, onReportLine: vi.fn() }));
    expect(html.match(/role="listitem"/g)).toHaveLength(15);
    expect(html).toContain('Report a problem with line 15');
    expect(html).toContain('data-executing="true"');
  } finally {
    vi.unstubAllGlobals();
  }
});
