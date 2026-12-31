import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { accountIdentity, CONNECT_RESTRICTED } from '../src/live/account.ts';
import { releaseRequest } from '../src/workspace/boardNavigation.ts';
import { FirmwareTab } from '../src/workspace/views/FirmwareViews.ts';
import { UpdateCard } from '../src/workspace/views/firmware/UpdateCard.tsx';
import { useFirmwareUpdate } from '../src/workspace/views/firmwareUpdate.ts';
import { boardView } from './boardViews.ts';

it('uses the strip restriction on the card and leaves Connect available to signed-out visitors and testers', () => {
  const previous = accountIdentity.value;
  const card = () => renderToString(h(FirmwareTab, { view: null }));
  try {
    const member = { subject: 'a', display: 'A', canConnect: false };
    accountIdentity.value = member;
    expect(card()).toContain(CONNECT_RESTRICTED);
    expect(card()).not.toContain('>Connect</button>');
    for (const who of [null, { ...member, canConnect: true }]) {
      accountIdentity.value = who;
      expect(card()).toContain('data-action="firmware-connect"');
      expect(card()).not.toContain(CONNECT_RESTRICTED);
      expect(card()).not.toContain('data-action="connect"');
    }
  } finally { accountIdentity.value = previous; }
});

it('keeps the requested eligible newer wizard release, never an unavailable or below-floor image', () => {
  const releases = [450.01, 450.02, 451, 452].map(fb => ({
    fb, file: String(fb), changelog: '', simulatorOnly: true, recommended: fb === 450.02, sha256: 'a'.repeat(64),
    ...(fb === 452 ? { unavailable: 'missing' } : {}),
  }));
  const list = { boards: [{ hv: 99, minimumFb: 450.02, releases }] };
  const show = (focusRelease: string | null) => renderToString(h(UpdateCard, {
    board: { on: true, shown: { kind: 'live', fb: 450, hv: 99 } },
    releases: { focusRelease, advanced: false, hub: { releases: { ok: true, list } }, enabled: true, blocked: null },
  } as unknown as Parameters<typeof UpdateCard>[0]));
  expect(show('451')).toContain('Update to 451.00');
  for (const other of [null, '452', '450.01', 'unknown']) expect(show(other)).toContain('Update to 450.02');
});

it('drops the focused file on the first render with a new board and never revives it when the first board returns', async () => {
  const host = { childNodes: [] } as unknown as HTMLElement;
  const seen: (string | null)[] = [];
  function Probe({ id }: { id: string }) {
    seen.push(useFirmwareUpdate(boardView({ id }), null).releases.focusRelease);
    return null;
  }
  const show = (id: string) => act(() => { render(h(Probe, { id }), host); });
  try {
    releaseRequest.value = 'wizard.hex';
    await show('A');
    await show('A');
    expect(seen.at(-1)).toBe('wizard.hex');
    seen.length = 0;
    await show('B');
    await show('A');
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen.every(v => v === null)).toBe(true);
  } finally {
    releaseRequest.value = null;
    await act(() => { render(null, host); });
  }
});
