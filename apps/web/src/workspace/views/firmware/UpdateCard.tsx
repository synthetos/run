import { h, type ComponentChild } from 'preact';
import { releasesForHardware, supportsFirmware, type FirmwareRelease } from '@synthetos/protocol';
import { w48, w50 } from '@synthetos/safety';
import { connectPrompt } from '../../../live/ConnectPanel.tsx';
import { releasePoints } from '../../../firmware/releasePoints.ts';
import { releaseText } from '../../../firmware/releaseTitle.ts';
import { Icon } from '../../icons.ts';
import type { LiveActions, LiveView } from '../../model.ts';
import type { BoardSummary } from '../firmwareUpdate.ts';
import { OtherVersions, type Choices } from './OtherVersions.tsx';

interface Props {
  view?: LiveView | null;
  board: BoardSummary;
  releases: Choices;
  actions: Pick<LiveActions, 'connect' | 'firmware'> | null;
  /** Other versions in every mode (the open update page has no Simple and Advanced). */
  versions?: boolean;
}

const fbText = (n: number | null) => n?.toFixed(2) ?? 'unknown';

function notices({ shown, old, trusted }: BoardSummary) {
  return [
    trusted && h('span', { class: 'tag warn', 'data-safety': 'W48' }, w48()),
    shown.fb !== null && shown.fb < 450.02 && h('p', { class: 'fine', 'data-known-issue': 'n66' },
      'Known issue in this firmware: after long jobs, especially with pauses, the position may end a step or two off. Check it before a job that needs it exact. The fix is coming in a later release.'),
    old && h('p', { class: 'flash-warn', role: 'alert', 'data-safety': 'W50', 'data-old-firmware': 'true' },
      w50({ fb: fbText(old.fb), minimum: fbText(old.minimumFb) })),
  ];
}

function frame(title: string, body: ComponentChild, footer?: ComponentChild) {
  return h('section', { class: 'fw-sheet' }, h('div', { class: 'fw-body' }, h('h2', null, title), body),
    footer && h('div', { class: 'fw-foot' }, footer));
}

function offer({ board, releases }: Props, r: FirmwareRelease) {
  const { shown, old } = board;
  const { advanced, blocked, fetching, enabled, pick, focusRelease } = releases;
  const next = fbText(r.fb);
  return h('section', { class: 'fw-sheet', 'data-release': r.file, 'data-release-source': r.repo ? 'github' : 'site',
    'data-release-focus': focusRelease === r.file ? '' : undefined },
    h('div', { class: 'fw-body' },
      h('div', { class: 'fw-id' }, Icon('chip', 16), ' TinyG v' + shown.hv + (shown.id ? ' · board ' + shown.id : '')),
      !board.install && h('div', { class: 'fw-pair' },
        h('div', null, 'On your board', h('strong', null, fbText(shown.fb))),
        h('span', { 'aria-hidden': true }, '⟶'),
        h('div', null, 'New version', h('strong', null, next))),
      h('h2', { 'data-release-title': '', title: advanced ? releaseText(r.changelog) : undefined }, old ? 'Update needed' : 'Firmware ' + next + ' is ready'),
      notices(board),
      releasePoints(r.changelog).map(point => h('p', { key: point }, point)),
      advanced && h('div', { class: 'fine installed' }, [r.prerelease && 'Pre-release', r.file, r.sha256.slice(0, 4) + '…' + r.sha256.slice(-4), r.repo ?? 'Simulator'].filter(Boolean).join(' · '))),
    h('div', { class: 'fw-foot' },
      blocked ? h('span', { 'data-releases': 'blocked', 'data-flash-blocked': 'yes' }, blocked)
        : [h('span', null, 'About 2 minutes'), !board.install && h('span', null, 'Your settings are backed up first')],
      h('button', { class: 'primary', type: 'button', 'data-action': 'update-release', 'data-machine-control': 'flash',
        disabled: blocked !== null || fetching || !enabled, onClick: () => pick(r) }, 'Update to ' + next)));
}

function disconnected({ view, actions }: Props) {
  const entry = view?.entry?.step ?? 'idle';
  const prompt = connectPrompt(entry);
  const connect = actions?.connect;
  const offer = !prompt && (entry === 'idle' || entry === 'refused');
  return frame('No board connected', h('p', null, prompt ?? 'Connect your board to check its firmware.'),
    offer && h('button', { class: 'primary', type: 'button', 'data-action': 'firmware-connect', disabled: !connect, onClick: connect }, 'Connect'));
}

function content(props: Props) {
  const { board, releases, actions } = props;
  const retry = actions?.firmware?.retryCatalog;
  const { shown, on } = board;
  const { hub, advanced } = releases;
  const label = 'Firmware ' + fbText(shown.fb) + ' · TinyG v' + shown.hv;
  if (!on && !board.install) return disconnected(props);
  if (!board.install && shown.fb === null) return frame('Firmware not read', notices(board));
  if (!hub) return frame('Checking for updates…', [label, notices(board)]);
  if (!hub.releases.ok) return frame("Can't check for updates", [
    h('p', { 'data-releases': 'none' }, 'Run could not reach GitHub. Your board keeps the firmware it has.'),
    advanced && h('p', null, hub.releases.reason), notices(board)],
    h('button', { type: 'button', disabled: !retry, onClick: retry }, 'Try again'));
  return listed(props, hub.releases.list, shown.fb, label);
}

export function offeredRelease(rows: readonly FirmwareRelease[], focus: string | null) {
  const eligible = rows.filter(r => r.unavailable === undefined && (r.simulatorOnly || supportsFirmware(r.dialect, r.fb)));
  // Cancelling the wizard's checklist must leave its requested newer release in view.
  const requested = eligible.find(r => r.file === focus);
  const recommended = eligible.find(r => r.recommended) ?? eligible.sort((a, b) => b.fb - a.fb)[0];
  return requested && recommended && requested.fb > recommended.fb ? requested : recommended;
}

function listed(props: Props, catalog: Parameters<typeof releasesForHardware>[0], current: number | null, label: string) {
  const { board, releases } = props;
  const { shown } = board;
  const list = releasesForHardware(catalog, shown.hv);
  const rows = list?.releases.filter(r => r.fb >= (list.minimumFb ?? 0)) ?? [];
  const latest = offeredRelease(rows, releases.focusRelease);
  const featured = latest && (current === null || latest.fb > current) ? latest : null;
  const quiet = latest ? 'Your board is up to date' : 'No release for hardware version ' + (shown.hv ?? 'unknown') + ' yet.';
  return [
    featured ? offer(props, featured) : frame(quiet, [h('p', null, label), notices(board)]),
    (releases.advanced || props.versions === true) && rows.length > 0 && h(OtherVersions, { releases, rows, minimum: list?.minimumFb ?? null, current, featured }),
  ];
}

export function UpdateCard(props: Props) {
  const { shown } = props.board;
  return h('div', { class: 'release-list', 'data-region': 'firmware-releases', 'data-board-shown': shown.kind,
    'data-board-firmware': shown.kind === 'live' ? fbText(shown.fb) : '' }, content(props));
}
