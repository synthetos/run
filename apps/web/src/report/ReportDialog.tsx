/**
 * The "Report a problem" dialog (REPORT_A_PROBLEM, Phase A).
 *
 * 1. Triage: the user picks what kind of problem it is, which picks where it
 *    goes (§3): run issues, the firmware's issues (TinyG or g2core), or the
 *    forum for questions and hardware.
 * 2. Write it up and check what is included: the user's own words, then
 *    every collected item with its own checkbox and preview, redacted before
 *    the preview (§4). GitHub reports start without G-code or a transcript. The whole file
 *    needs the consent step, asked every time.
 * 3. File it: a pre-filled issue link opened in a new tab with `noopener`,
 *    "Download report files" (a zip), and "Copy report" (§5). For the forum,
 *    the link opens the new-discussion form and the report goes on the
 *    clipboard.
 *
 * Safety (§1): the dialog only reads what run already holds. It sends
 * nothing to the board, never takes the connection, and never gets in the
 * way of Pause or Stop job. It is not modal: it covers the views only, below
 * the machine strip, so Pause and Stop job stay visible and clickable, and it
 * never handles Escape (Escape pauses, from anywhere).
 */
import { h, type ComponentChild } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { type BuildInfo, shortSha } from '../build-info/buildInfo.ts';
import { Icon } from '../workspace/icons.ts';
import { currentFile } from '../workspace/fileBridge.ts';
import type { WorkspaceModel } from '../workspace/model.ts';
import { reportActions } from './ReportActions.tsx';
import { issueLink, type ReportSummary } from './compose.ts';
import { composedItems, DEFAULT_GCODE_SCOPE, defaultIncluded, GCODE_CONSENT, gcodeFacts, reportItems, type GcodeScope, type ItemId } from './items.ts';
import { closeReport, reportRequest, type ReportKind, type ReportRequest } from './state.ts';
import { reportWrite } from './ReportWrite.tsx';
import { destinationText, reportTriage, targetFor } from './ReportTriage.tsx';
import { firmwareTarget, REPORT_TARGETS } from './targets.ts';

export interface ReportDialogProps {
  readonly build: BuildInfo;
  readonly model: WorkspaceModel | null;
  /** The view the report was started from (for the environment item). */
  readonly view: string;
}

function suggestedTitle(request: ReportRequest): string {
  if (request.event !== undefined) return `${request.event.code}: ${request.event.message.split(' (')[0] ?? ''}`.slice(0, 120);
  if (request.line !== undefined) return `Problem with line ${request.line}`;
  return '';
}

/** The consent step for the whole G-code file. The excerpt button is the default and has the focus. */
function ConsentDialog({ onWhole, onExcerpt }: { readonly onWhole: () => void; readonly onExcerpt: () => void }): ComponentChild {
  const excerpt = useRef<HTMLButtonElement>(null);
  useEffect(() => excerpt.current?.focus(), []);
  return h(
    'div',
    { class: 'consent-wrap', role: 'presentation' },
    h(
      'div',
      { class: 'consent', role: 'alertdialog', 'aria-labelledby': 'consent-question', 'data-report': 'consent' },
      h('span', { class: 'consent-icon', 'aria-hidden': 'true' }, Icon('upload', 20)),
      h('p', { id: 'consent-question' }, GCODE_CONSENT.question),
      h(
        'div',
        { class: 'consent-actions' },
        h('button', { type: 'button', 'data-action': 'consent-whole', onClick: onWhole }, GCODE_CONSENT.whole),
        h('button', { type: 'button', class: 'primary', ref: excerpt, 'data-action': 'consent-excerpt', onClick: onExcerpt }, GCODE_CONSENT.excerpt),
      ),
    ),
  );
}

export function ReportDialog({ build, model, view }: ReportDialogProps): ComponentChild {
  const request = reportRequest.value;
  if (request === null) return null;
  // Remounted per request (key), so nothing (the G-code scope above all) carries over between reports.
  return h(ReportBody, { key: String(request.seq), build, model, view, request });
}

function reportContext(model: WorkspaceModel | null) {
  const live = model?.live.value ?? null;
  const snapshot = live?.message?.snapshot ?? null;
  const connectedSnap = snapshot !== null && snapshot.base !== 'NOT_CONNECTED' ? snapshot : null;
  const dialect = connectedSnap?.classification?.dialectId ?? null;
  return { live, connectedSnap, dialect };
}

function useTranscript(model: WorkspaceModel | null, setTranscript: (text: string | null) => void): void {
  // The transcript the worker already keeps in memory (never a board read).
  useEffect(() => {
    let live = true;
    void model?.actions.value
      ?.transcriptText()
      .then((t) => {
        if (live) setTranscript(t);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [model]);
}

function prepareReport(input: {
  readonly kind: ReportKind | null;
  readonly firmware: 'tinyg' | 'g2core';
  readonly build: BuildInfo;
  readonly summary: ReportSummary;
  readonly items: ReturnType<typeof reportItems>;
  readonly included: Partial<Record<ItemId, boolean>>;
}) {
  const { kind, firmware, build, summary, items, included } = input;
  const target = kind === null ? null : targetFor(kind, firmware);
  const version = `v${build.version} (${shortSha(build.sha)})`;
  const composeInput = { summary, items: composedItems(items, included), version };
  const ready = summary.title.trim() !== '' && summary.happened.trim() !== '';
  const link = target !== null && REPORT_TARGETS[target].kind === 'issues' && ready ? issueLink(target, composeInput) : null;
  return { target, composeInput, ready, link };
}

function ReportBody({ build, model, view, request }: ReportDialogProps & { readonly request: ReportRequest }): ComponentChild {
  const { live, connectedSnap, dialect } = reportContext(model);
  // Scope and consent belong to this report's file, even if another preview finishes.
  const [file] = useState(() => currentFile.peek());
  const [step, setStep] = useState<'triage' | 'write'>(request.kind === undefined ? 'triage' : 'write');
  const [kind, setKind] = useState<ReportKind | null>(request.kind ?? null);
  const [firmware, setFirmware] = useState<'tinyg' | 'g2core'>(firmwareTarget(dialect) ?? 'tinyg');
  const [summary, setSummary] = useState<ReportSummary>({ title: suggestedTitle(request), happened: '', steps: '', expected: '' });
  const [scope, setScope] = useState<GcodeScope>(DEFAULT_GCODE_SCOPE);
  const [asking, setAsking] = useState(false);
  const [transcript, setTranscript] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const first = useRef<HTMLElement>(null);

  useTranscript(model, setTranscript);
  useEffect(() => first.current?.focus(), [step]);

  const items = useMemo(
    () =>
      reportItems({
        environment: { version: build.version, sha: build.sha, channel: typeof document !== 'undefined' && document.documentElement.dataset['channel'] === 'bench' ? 'bench' : 'release', userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent, view, snapshot: connectedSnap },
        snapshot: connectedSnap,
        event: request.event ?? null,
        transcript,
        settings: live?.readout.settings ?? {},
        file,
        line: request.line ?? null,
        gcodeScope: scope,
      }),
    [build, view, connectedSnap, request, transcript, live?.readout.settings, file, scope],
  );
  // Only the user's own choices are kept; an untouched item follows its default, so an item that becomes
  // available after opening (the transcript arrives) starts with its default.
  const [chosen, setChosen] = useState<Partial<Record<ItemId, boolean>>>({});
  const github = kind === 'run' || kind === 'firmware';
  const defaults = defaultIncluded(items, github ? 'github' : 'forum');
  const included: Partial<Record<ItemId, boolean>> = { ...defaults, ...chosen };

  const { target, composeInput, ready, link } = prepareReport({ kind, firmware, build, summary, items, included });
  const facts = gcodeFacts(file, request.line ?? null, scope, [connectedSnap?.identity?.id]);

  const changeStep = (next: typeof step): void => {
    setStep(next);
    if (next !== 'triage') return;
    setChosen(({ gcode: _gcode, transcript: _transcript, ...rest }) => rest);
    setScope('excerpt');
  };
  const triage = reportTriage({ kind, setKind, firmware, setFirmware, dialect, first });
  const write = reportWrite({
    first, summary, setSummary, items, included, chosen, setChosen, facts, scope, setScope, setAsking, github,
  });
  const actions = reportActions({
    step, setStep: changeStep, kind, target, status, setStatus, ready, link, composeInput, items, included,
  });

  return h(
    'div',
    { class: 'report-wrap', role: 'presentation', 'data-region': 'report' },
    h(
      'div',
      { class: `dialog report-dialog${step === 'write' ? ' is-write' : ''}`, role: 'dialog', 'aria-labelledby': 'report-heading', 'data-report-step': step },
      h(
        'div',
        { class: 'dialog-head' },
        h('div', { class: 'report-head' }, h('span', { class: 'report-mark', 'aria-hidden': 'true' }, Icon('flag', 18)), h('div', null, h('h2', { id: 'report-heading' }, 'Report a problem'), h('p', { class: 'report-sub' }, step === 'triage' ? 'Step 1 of 2 · where it goes' : `Step 2 of 2 · ${target === null ? '' : destinationText(target)}`))),
        h('button', { type: 'button', class: 'icon-button quiet', 'aria-label': 'Close the report', 'data-action': 'report-close', onClick: closeReport }, '×'),
      ),
      h('p', { class: 'report-safe' }, 'Reporting sends nothing to the machine. Pause and Stop job work as always.'),
      step === 'triage' ? triage : write,
      actions,
      asking
        ? h(ConsentDialog, {
            onWhole: () => {
              setAsking(false);
              if (github) setChosen({ ...chosen, gcode: true });
              setScope('whole');
            },
            onExcerpt: () => {
              setAsking(false);
            },
          })
        : null,
    ),
  );
}
