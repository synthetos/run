import { h } from 'preact';
import type { FirmwareDownload } from '../../model.ts';

const WORDS: Readonly<Record<FirmwareDownload['phase'], string>> = { fetching: 'Downloading', checking: 'Checking the SHA-256', ready: 'Downloaded and checked', failed: 'Not downloaded' };

/** The release image on its way from this site, then its check against the signed entry: one line under the offer. */
export function downloadLine(download: FirmwareDownload, retry: (() => void) | null) {
  const total = download.total === null ? '' : ' of ' + Math.round(download.total / 1024) + ' KB';
  return h('div', { class: 'fw-download', role: 'status', 'data-region': 'firmware-download', 'data-download-phase': download.phase },
    WORDS[download.phase], download.phase !== 'failed' && ' · ' + Math.round(download.received / 1024) + ' KB' + total,
    retry && h('button', { type: 'button', class: 'small', 'data-machine-control': 'flash', onClick: retry }, 'Try again'));
}
