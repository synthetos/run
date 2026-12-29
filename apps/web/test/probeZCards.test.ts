import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { describe, expect, it } from 'vitest';
import type { ProbeSnapshot } from '@synthetos/machine';
import { createWorkspaceModel, INITIAL_LIVE_VIEW, type LiveView } from '../src/workspace/model.ts';
import { ProbeZ } from '../src/workspace/probe/ProbeZ.ts';
import { probeSnap } from './probeFixture.ts';

function withoutMotion(step: ProbeSnapshot['step']): string {
  const model = createWorkspaceModel();
  const snapshot = { base: 'IDLE_UNHOMED', live: {}, notices: {}, probeZ: probeSnap({ step, plateOut: true }) };
  model.live.value = { ...INITIAL_LIVE_VIEW, message: { snapshot, motion: false } as unknown as LiveView['message'] };
  return renderToString(h(ProbeZ, { model }));
}

describe('Probe Z when motion becomes unavailable', () => {
  it.each(['touch', 'ready'] as const)('replaces %s with a block and Cancel', (step) => {
    const html = withoutMotion(step);
    expect(html).toContain('data-probe-block="motionOff"');
    expect(html).toContain('data-action="probe-close">Cancel</button>');
    expect(html).not.toContain('probe-start');
  });

  it.each(['starting', 'probing', 'zeroing'] as const)('keeps the %s step visible with only the help button', (step) => {
    const html = withoutMotion(step);
    expect(html).toContain(`data-probe-step="${step}"`);
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain('data-action="context-help"');
  });

  it('keeps the waiting result in place until the outcome arrives', () => {
    expect(withoutMotion('result')).toMatchInlineSnapshot(`"<div class="probe-z" data-region="probe-z"><section class="probe-card" data-probe-step="result" aria-labelledby="probe-title"><header class="probe-head"><h3 id="probe-title" tabindex="-1">Probe Z</h3></header><p role="status">Waiting for the board.</p></section></div>"`);
  });

  it('keeps the plate reminder alongside the muted button once closed', () => {
    const html = withoutMotion('closed');
    expect(html).toContain('class="small probe-open muted"');
    expect(html).toContain('Touch plate still out');
    expect(html).toContain('data-action="probe-plate-off"');
  });
});
