import { h, type ComponentChild } from 'preact';
import { downloadTranscript } from '../live/transcriptDownload.ts';
import { Icon } from '../workspace/icons.ts';
import { copyText } from './clipboard.ts';
import { reportMarkdown, type ComposeInput, type IssueLink } from './compose.ts';
import type { ItemId, ReportItem } from './items.ts';
import { closeReport, type ReportKind } from './state.ts';
import { forumUrl, REPORT_TARGETS, type ReportTargetId } from './targets.ts';
import { background, type Spawn } from './background.ts';

interface ActionProps {
  readonly spawn?: Spawn;
  readonly step: 'triage' | 'write';
  readonly setStep: (step: 'triage' | 'write') => void;
  readonly kind: ReportKind | null;
  readonly target: ReportTargetId | null;
  readonly status: string | null;
  readonly setStatus: (status: string) => void;
  readonly ready: boolean;
  readonly link: IssueLink | null;
  readonly composeInput: ComposeInput;
  readonly items: readonly ReportItem[];
  readonly included: Partial<Record<ItemId, boolean>>;
}

function reportFileName(now: Date): string {
  return `run-report-${now.toISOString().replace(/\.\d+Z$/, 'Z').replace(/:/g, '-')}.zip`;
}

function actionStatus(status: string | null, ready: boolean, link: IssueLink | null): string {
  if (status !== null) return status;
  if (!ready) return 'Add a title and what happened to file it.';
  return link?.truncated === true ? 'The diagnostics were cut to fit the link; the report files have everything.' : '';
}

export function reportActions(props: ActionProps): ComponentChild {
  const { step, setStep, kind, target, status, setStatus, ready, link, composeInput, items, included } = props;
  const download = async (): Promise<void> => {
    const md = reportMarkdown(composeInput);
    const entries = [{ name: 'report.md', data: `${md}\n` }, ...items.filter((i) => i.available && included[i.id] === true && i.file !== null).map((i) => i.file as NonNullable<ReportItem['file']>)];
    const now = new Date();
    try {
      const blob = await background(props.spawn, { job: 'zip', entries, date: now });
      downloadTranscript(document, blob, reportFileName(now), 'application/zip');
    } catch (error) {
      setStatus(String(error));
      return;
    }
    setStatus(`Saved ${reportFileName(now)}: ${entries.length} files. Drag them into the issue or post.`);
  };
  const copy = (): void => {
    setStatus(copyText(document, reportMarkdown(composeInput)) ? 'Report copied as Markdown.' : 'The browser refused to copy. Download the report files instead.');
  };

  const isForum = target !== null && REPORT_TARGETS[target].kind === 'forum';
  return step === 'triage'
      ? h(
          'div',
          { class: 'dialog-actions' },
          h('button', { type: 'button', 'data-action': 'report-cancel', onClick: closeReport }, 'Cancel'),
          h('button', { type: 'button', class: 'primary', disabled: kind === null, 'data-action': 'report-next', onClick: () => setStep('write') }, 'Next: write it up'),
        )
      : h(
          'div',
          { class: 'report-actions' },
          h('button', { type: 'button', class: 'quiet', 'data-action': 'report-back', onClick: () => setStep('triage') }, 'Back'),
          h('span', { class: 'report-status', role: 'status', 'data-report': 'status' }, link?.excerptOmitted ? 'The excerpt won’t fit. The GitHub link leaves it out. ' : '', actionStatus(status, ready, link?.excerptOmitted ? null : link)),
          h('button', { type: 'button', disabled: !ready, 'data-action': 'report-copy', onClick: copy }, Icon('lines', 15), 'Copy report'),
          h('button', { type: 'button', disabled: !ready, 'data-action': 'report-download', onClick: () => void download() }, Icon('download', 15), 'Download report files'),
          !ready || target === null
            ? h('button', { type: 'button', class: 'primary', disabled: true, 'data-action': 'report-open' }, isForum ? 'Open the forum' : 'Open the issue')
            : isForum
              ? h(
                  'a',
                  {
                    class: 'button primary',
                    href: forumUrl(),
                    target: '_blank',
                    rel: 'noopener noreferrer',
                    'data-report': 'open',
                    onClick: () => setStatus(copyText(document, reportMarkdown(composeInput)) ? 'Report copied. Paste it into the new forum post.' : 'Opened the forum. Copy the report with “Copy report”.'),
                  },
                  Icon('external', 15),
                  'Open the forum and copy',
                )
              : h('a', { class: 'button primary', href: link?.url ?? '', target: '_blank', rel: 'noopener noreferrer', 'data-report': 'open', 'data-truncated': link?.truncated === true ? 'true' : 'false' }, Icon('external', 15), `Open the issue on ${REPORT_TARGETS[target].label}`),
        );
}
