import { releasesForHardware } from '@synthetos/protocol';
import { offeredRelease } from './UpdateCard.tsx';
import { signal } from '@preact/signals';
import { h } from 'preact';
import { useLayoutEffect } from 'preact/hooks';
import type { FlashView, PostFlashView } from '../../../machine-worker/flashTypes.ts';
import type { FirmwareHubView } from '../../model.ts';
import { boardTab, boardVisible, firmwareSubTab, visitOffsets, viewRequest } from '../../boardNavigation.ts';

/** What the done card reads from the flash view. The open update page builds it from the board after a reload. */
export type DoneFlash = Pick<FlashView, 'id' | 'board' | 'boardId' | 'versionCheck' | 'result'>;

interface Props {
  flash: DoneFlash;
  post: PostFlashView | null;
  hub: FirmwareHubView | null;
  advanced: boolean;
  defaulted: boolean;
  /** The open update page (no workspace around it): the next step is a link to the workspace. */
  standalone?: boolean;
}

export function counts(flash: Pick<FlashView, 'result'>) {
  const r = flash.result;
  return r && h('p', { class: 'fine' }, `${r.written} pages written, ${r.unchanged} already right, checksum 0x${r.crc.toString(16).padStart(4, '0')}${r.resyncs > 0 ? `, ${r.resyncs} retries` : ''}.`);
}

function offsetRows(offsets: PostFlashView['offsets'], standalone: boolean) {
  if (!offsets?.changes.length) return null;
  const groups = Array.from(new Set(offsets.changes.map(c => c.offset)));
  const words = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'];
  return h('div', { class: 'fw-offsets' },
    h('p', null, words[groups.length] + (groups.length === 1 ? ' work offset changed:' : ' work offsets changed:')),
    h('ul', null, groups.map(group => h('li', { key: group }, h('b', null, group),
      offsets.changes.filter(c => c.offset === group).map(c => h('span', { key: c.axis }, c.axis + ' ' + c.before.toFixed(3) + ' → ' + c.now.toFixed(3)))))),
    h('p', null, "Run doesn't write them back. Set them again if you need them. ",
      !standalone && h('button', { type: 'button', class: 'small quiet-link', 'data-action': 'open-offsets',
        onClick: () => { visitOffsets.value = true; viewRequest.value = 'job'; } }, 'Open Offsets')));
}

function settings({ post, defaulted }: Props) {
  if (!post) return null;
  const kept = post.restoreNotes?.filter(n => n.startsWith('The board keeps'));
  if (kept?.length) return kept.map(note => h('p', { key: note }, note));
  if (!post.comparison?.compared.length) return null;
  if (defaulted) return 'Some saved settings were reset to their defaults. They match your backup.';
  if (post.offsets?.changes.length) return 'Your settings match the backup.';
  if (post.offsets?.read) return 'Your settings and work offsets match the backup.';
  return 'Checked against your backup. No differences found.';
}

function omissions(post: PostFlashView) {
  const c = post.comparison;
  if (!c) return null;
  const keys = c.excluded.filter(k => !post.offsets?.read || !/^g5[4-9][xyzabc]$/.test(k));
  return keys.length > 0 && h('div', null, `Not compared (${keys.length}): the board's identity, live readouts, and values Run doesn't restore.`,
    h('details', null, h('summary', null, 'Show the list'), keys.map(k => h('div', { key: k }, k, ' · ', c.reasons?.[k]))));
}

function backupLink({ flash, hub, standalone }: Props) {
  const id = flash.boardId;
  const fb = flash.board?.fb;
  if (!id || !fb || !hub) return null;
  const saved = hub.settings.some(r => r.boardId === id && r.fb === fb && r.trigger === 'before-update');
  if (!saved || !hub.firmware.some(r => r.boardId === id && r.fb === fb && r.imageKind === 'release')) return null;
  return h('p', null, 'Saved on this computer before the update: your settings and firmware ' + fb.toFixed(2) + '. ',
    !standalone && h('button', { type: 'button', class: 'small quiet-link', onClick: () => { firmwareSubTab.value = 'images'; } }, 'Firmware backups'));
}

function comparisonCount(post: PostFlashView | null) {
  return post?.comparison && h('p', null, post.comparison.compared.length + ' of ' +
        (post.comparison.compared.length + post.comparison.excluded.length) + ' settings compared.' +
        (post.comparison.compared.length && !post.restoreNotes?.length ? ' No differences found.' : ''));
}

function details(props: Props) {
  const { flash, post } = props;
  return h('details', { class: 'fw-options' }, h('summary', null, 'Details'),
    h('div', { class: 'fw-options-body' }, counts(flash),
      h('p', null, 'The board reports ' + flash.versionCheck?.reported?.toFixed(2) + ', as expected.'),
      comparisonCount(post),
      post?.restoreNotes?.filter(note => !note.startsWith('The board keeps')).map(note => h('p', { key: note }, note)),
      post?.offsets && !post.offsets.read && !post.offsets.changes.length && h('p', null, 'Work offsets were not compared.'),
      post?.offsets?.read && !post.offsets.changes.length && h('p', null, 'Work offsets G54 to G59 compared. No differences found.'),
      post && omissions(post), backupLink(props)));
}

const seen = signal<number | null>(null);

export function alreadySeen(id: number) { return seen.value === id; }

function next({ standalone }: Props) {
  return standalone
    ? h('a', { class: 'button-link primary', href: '/', 'data-action': 'open-workspace' }, 'Open the workspace')
    : h('button', { type: 'button', class: 'primary', 'data-action': 'firmware-go-job', onClick: () => { viewRequest.value = 'job'; } }, 'Home or set position');
}

function resultTitle({ flash, hub }: Props, installed: number) {
  const list = hub?.releases.ok ? releasesForHardware(hub.releases.list, flash.board?.hv) : null;
  const latest = list && offeredRelease(list.releases.filter(r => r.fb >= (list.minimumFb ?? 0)), null);
  return !latest || installed < Math.max(flash.board?.fb ?? 0, latest.fb) ? 'Firmware installed' : 'Your board is up to date';
}

export function UpdateDone(props: Props) {
  const { flash, advanced, post } = props;
  const visible = boardVisible.value && boardTab.value === 'firmware' && (!post || post.phase === 'clear');
  useLayoutEffect(() => {
    return visible ? () => { seen.value = flash.id; } : undefined;
  }, [visible, flash.id]);
  const old = flash.board?.fb;
  const check = flash.versionCheck;
  if (!check?.ok || check.reported === null || (post && post.phase !== 'clear')) return null;
  return h('div', { 'data-region': 'flash-done', 'data-version-check': 'ok' },
    h('section', { class: 'fw-sheet' },
      h('div', { class: 'fw-body' },
        h('div', { class: 'fw-done-title' }, h('span', { class: 'fw-dial', 'aria-hidden': true }, h('svg', { viewBox: '0 0 58 58' },
          h('circle', { cx: 29, cy: 29, r: 26, pathLength: 100, fill: 'none', stroke: 'currentColor', 'stroke-width': 5 })), h('b', null, '✓')), h('h2', null, resultTitle(props, check.reported))),
        h('div', { class: 'fw-done-version' }, h('strong', null, check.reported.toFixed(2)), old != null && ' was ' + old.toFixed(2)),
        h('div', { 'data-region': 'restore-summary' }, settings(props), offsetRows(post?.offsets, props.standalone === true))),
      h('div', { class: 'fw-foot' },
        h('span', null, 'Next: home the machine or set its position. Run asks for this after every restart.'),
        next(props))),
    advanced && details(props));
}
