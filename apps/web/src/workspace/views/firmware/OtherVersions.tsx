import { h } from 'preact';
import { supportsFirmware, type FirmwareRelease } from '@synthetos/protocol';
import { releaseTitle, releaseText } from '../../../firmware/releaseTitle.ts';
import { checkedImage, pickedFirmware } from '../../../firmware/imageVerification.ts';
import type { useFirmwareUpdate } from '../firmwareUpdate.ts';

const DOWNGRADE_NOTE = 'An older build starts with every setting at its default. Run backs your settings up first and puts them back afterwards; check them before you cut.';

export type Choices = ReturnType<typeof useFirmwareUpdate>['releases'];
type Props = { releases: Choices; rows: readonly FirmwareRelease[]; minimum: number | null; current: number | null; featured: FirmwareRelease | null };

export async function selectFile(file: File, { releases, rows }: Props) {
  const { hub, shown, pickLocal } = releases;
  if (!hub?.releases.ok || !rows.length) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const target = await pickedFirmware(file.name, bytes, hub.releases.list, shown.hv);
  // The release-only picker must never fall through to custom firmware.
  if (target.kind === 'release' && rows.includes(target.image.release)) {
    pickLocal(target.image.release, target.image.hex);
  } else {
    const named = rows.find(r => r.file === file.name);
    const check = named && await checkedImage(named, bytes, 'local');
    releases.rejectLocal(check && !check.ok ? check.message : undefined);
  }
}

function details(r: FirmwareRelease) {
  const sha = r.sha256.slice(0, 4) + '…' + r.sha256.slice(-4);
  return h('div', { class: 'fine installed' }, [r.prerelease && 'Pre-release', r.file, 'sha256 ' + sha,
    r.repo ? 'GitHub Releases: ' + r.repo + ' ' + r.tag : 'Simulator', r.date].filter(Boolean).join(' · '));
}

export function OtherVersions(props: Props) {
  const { rows, minimum, current, releases } = props;
  const disabled = releases.fetching || releases.running || releases.blocked !== null || !releases.enabled;
  return h('details', { class: 'fw-options' },
    h('summary', null, 'Other versions', minimum === null ? null : h('small', null, minimum.toFixed(2) + ' and newer, from GitHub')),
    !props.featured && releases.blocked && h('p', { class: 'fine fw-install-reason' }, releases.blocked),
    h('div', { class: 'fw-options-body' }, rows.map(r => {
      const featured = r === props.featured;
      const older = current !== null && r.fb < current;
      const label = r.fb === current ? 'Install again' : 'Install ' + r.fb.toFixed(2);
      return h('div', { key: r.file, class: 'fw-option', 'data-release': featured ? undefined : r.file, 'data-release-source': r.repo ? 'github' : 'site',
        'data-release-age': older ? 'older' : r.fb === current ? 'installed' : 'newer' },
        h('div', null, h('strong', { 'data-release-title': '', title: releaseText(r.changelog) }, releaseTitle(r)),
          details(r), h('details', null, h('summary', null, 'Release notes'), releaseText(r.changelog)),
          older ? h('p', { class: 'fine', 'data-release-note': 'downgrade' }, DOWNGRADE_NOTE) : null,
          !r.simulatorOnly && !supportsFirmware(r.dialect, r.fb) && h('p', null, 'Run will connect read-only to this version until Run is updated.'),
          r.unavailable && h('p', null, r.unavailable)),
        !featured && h('button', { type: 'button', class: 'small', disabled: disabled || !!r.unavailable, 'data-action': 'update-release',
          'data-machine-control': 'flash', title: r.unavailable ?? releases.blocked ?? undefined, onClick: () => releases.pick(r) }, label));
    })),
    h('label', { class: 'small file-pick' }, 'Use a file from this computer…',
      h('input', { type: 'file', class: 'sr-only', accept: '.hex', disabled, 'data-action': 'release-local', 'data-machine-control': 'flash',
        onChange: (e: Event) => {
          const input = e.currentTarget as HTMLInputElement;
          const file = input.files?.[0];
          input.value = '';
          if (file) void selectFile(file, props).catch(() => releases.rejectLocal());
        } })));
}
