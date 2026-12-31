import { h } from 'preact';
import type { FlashView } from '../../../machine-worker/flashTypes.ts';
import { counts } from './UpdateDone.tsx';
import type { Choices } from './OtherVersions.tsx';
import { releasesForHardware } from '@synthetos/protocol';

export function VersionDiffers({ flash, releases }: { flash: FlashView; releases: Choices }) {
  const check = flash.versionCheck;
  if (!check || check.ok) return null;
  const { hub, shown, advanced, blocked, running, enabled, fetching } = releases;
  const list = hub?.releases.ok ? releasesForHardware(hub.releases.list, shown.hv) : null;
  const target = list?.releases.find(r => r.fb === check.expected && r.fb >= (list.minimumFb ?? 0) &&
    !r.unavailable && r.sha256 === flash.target.sha256);
  const expected = check.expected?.toFixed(2);
  return h('section', { class: 'fw-sheet', 'data-version-check': 'differs' },
    h('div', { class: 'fw-body' },
      h('h2', null, 'The board still reports ' + (check.reported?.toFixed(2) ?? 'unknown')),
      expected && h('p', null, 'Run expected ' + expected + '. Try the update again.'),
      advanced && counts(flash)),
    target && h('div', { class: 'fw-foot' }, blocked,
      h('button', { type: 'button', class: 'primary', 'data-action': 'update-release', 'data-machine-control': 'flash',
        disabled: !!blocked || !enabled || running || fetching, onClick: () => releases.pick(target) }, 'Update to ' + expected)));
}
