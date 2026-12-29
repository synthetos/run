import { h, type ComponentChild } from 'preact';
import { num } from '../../status.ts';
import { duration as durationText, feedShareLine, PHASE_TEXT, type FeedReport } from '../../jobUi.ts';
import { emptyQueueText, liveEventText, liveLineLabel } from '../../liveWords.ts';
import type { LiveJobState } from './liveJobState.ts';
import { jobLocation } from '../../views/jobStatusProgress.ts';

const PHASE_LABEL = (phase: string): string => PHASE_TEXT[phase] ?? phase;

const STAT_TEXT: Readonly<Record<string, string>> = {
  initializing: 'Starting up',
  idle: 'Idle',
  programStop: 'Program stopped',
  end: 'Program ended',
  running: 'Running',
  held: 'Held',
  probing: 'Probing',
  homing: 'Homing',
  jogging: 'Jogging',
  softAlarm: 'Soft alarm',
  alarm: 'Alarm',
  shutdown: 'Shutdown',
  panic: 'Panic',
  interlock: 'Interlock',
  unknown: 'Unknown',
};

function progressLine(job: NonNullable<LiveJobState['job']>): ComponentChild {
  const { stopped, at, refused } = jobLocation(job);
  if (refused) return null;
  const line = at !== null ? `File line ${num(at.line)} · ${num(at.n)} of ${num(job.total)}`
    : stopped ? 'No line reported' : `${num(job.acked)} of ${num(job.total)} lines answered`;
  return h('span', { class: 'live-sub', 'data-live': 'line' }, line);
}

export function liveProgress({ live, job, message, ui }: LiveJobState): ComponentChild {
  return h(
    'div',
    { class: 'live-progress' },
    h('span', { class: 'live-big', 'data-live': 'stat' }, live.machineClass === undefined ? 'Unknown' : (STAT_TEXT[live.machineClass] ?? live.machineClass)),
    job === null
      ? h('span', { class: 'live-sub', 'data-live': 'line' }, typeof live.line === 'number' ? `Line ${num(live.line)} reported` : 'No line reported')
      : progressLine(job),
    job === null
      ? h('p', { class: 'fine' }, message.jobs === true ? 'No job is running. Start one from the job card above.' : 'Running jobs is not enabled in this build.')
      : h(
          'p',
          { class: 'fine', 'data-live': 'job-time' },
          `${PHASE_LABEL(job.phase)} · elapsed ${ui.elapsedMs === null ? 'unknown' : durationText(ui.elapsedMs / 1000)}`,
          ui.active && job.executing && job.remainingSeconds !== null ? ` · about ${durationText(job.remainingSeconds)} left (estimate)` : null,
        ),
  );
}

function feedShares(feed: FeedReport, finished: boolean): ComponentChild {
  return finished
    ? h(
        'div',
        { class: 'feed-summary', 'data-feed': 'summary' },
        h('p', null, `Cut for ${durationText(feed.cuttingS)} over ${Math.round(feed.cuttingMm)} mm${feed.short ? ' (at least: the board says its totals are short)' : ''}.`),
        feedShareLine(feed.job) === null ? h('p', { class: 'fine' }, 'The feed was held at the programmed value.') : h('p', { class: 'fine' }, `Below the programmed feed: ${feedShareLine(feed.job) as string}.`),
        feed.notes.length === 0 ? null : h('ul', { class: 'feed-notes' }, feed.notes.map((n, i) => h('li', { key: String(i) }, n))),
      )
    : feed.recent === null && feed.job.length === 0
      ? null
      : h('p', { class: 'fine', 'data-feed': 'shares' }, `Below the programmed feed${feed.recent === null ? '' : ' (last interval)'}: ${feedShareLine(feed.recent ?? feed.job) ?? 'nothing above 2%'}.`);
}

function feedDetails(feed: FeedReport | null, finished: boolean): ComponentChild {
  if (feed === null) return null;
  return h(
    'div',
    { class: 'live-feedlimit', 'data-live': 'feed-limit', 'data-feed-state': finished ? 'summary' : 'live' },
    feed.diagnosis === null ? null : h('p', { class: 'fine', 'data-feed': 'diagnosis' }, feed.diagnosis),
    // The executing move, as the firmware last pushed it (rate-limited, coalesced: what it said, not a measurement).
    finished || feed.move === null
      ? null
      : h('p', { class: 'feed-move', 'data-feed': 'move' }, feed.move.pct === null ? 'Feed move' : h('strong', null, `${feed.move.pct}% of the programmed feed`), feed.move.causes === '' ? '' : ` · ${feed.move.causes}`),
    feedShares(feed, finished),
    feed.unsupported ? h('p', { class: 'fine' }, 'This firmware sends its feed summaries in a format this build does not read.') : null,
  );
}

function queueText({ job, starve, diagnosis }: LiveJobState): ComponentChild {
  if (!job) return null;
  const estimate = job.executing === null || job.queuedSeconds === null ? '' :
    `Queued on the controller: about ${durationText(job.queuedSeconds)} of motion${job.queuedBoundMm === null ? '' : `, at most ${Math.round(job.queuedBoundMm)} mm`}.`;
  const note = diagnosis !== null ? `${diagnosis}.` : starve ? 'Observational: the planner ran out of motion while cutting; the cause is not reported by this firmware.' : '';
  const text = [estimate, note].filter(Boolean).join(' ');
  return text ? h('p', { class: `fine${starve ? ' warn-text' : ''}`, 'data-live': 'queued' }, text) : null;
}

export function liveFeed(state: LiveJobState): ComponentChild {
  const { live, feedPts, pts, qr, blocks, starve, feed, finished } = state;
  return h(
    'div',
    { class: 'live-feed' },
    h('div', { class: 'live-head' }, h('span', null, 'Feed: actual and programmed'), h('strong', { 'data-live': 'feed' }, `${live.vel === undefined ? 'Unknown' : num(live.vel)} / ${live.feed === undefined ? 'Unknown' : num(live.feed)}`)),
    h(
      'svg',
      { class: 'feed-chart', viewBox: '0 0 300 70', preserveAspectRatio: 'none', role: 'img', 'aria-label': 'Actual velocity over the last 60 seconds against programmed feed' },
      feedPts.length > 1 ? h('polyline', { class: 'prog', points: feedPts.join(' ') }) : null,
      pts.length > 1 ? h('polyline', { class: 'act', points: pts.join(' ') }) : null,
    ),
    h('div', { class: 'live-head' }, h('span', null, 'Queue space available'), h('strong', { 'data-live': 'qr' }, qr === null ? 'Unknown' : blocks === null ? String(qr) : `${qr} of ${blocks}`)),
    blocks === null || qr === null ? null : h('div', { class: `qr-meter${starve ? ' starving' : ''}`, 'data-live': 'planner-gauge', 'data-starving': starve ? 'true' : 'false', 'aria-hidden': 'true' }, Array.from({ length: blocks }, (_, i) => h('i', { key: String(i), class: i < blocks - qr ? 'used' : undefined }))),
    queueText(state),
    feedDetails(feed, finished),
  );
}

export function liveEvents({ job, message, live, blocks }: LiveJobState, advanced: boolean): ComponentChild {
  return h(
    'ol',
    { class: 'live-stream', 'aria-live': 'polite', 'data-live': 'events' },
    ...(job === null ? [] : [...job.events].reverse().slice(0, 30).map((e, i) => h('li', { key: `e${i}`, class: `ev-${e.kind}`, 'data-event': e.kind }, h('time', null, liveLineLabel(e.line, advanced)), h('span', null, liveEventText(e.text, advanced))))),
    h('li', null, h('time', null, 'now'), h('span', null, message.snapshot.overlays.includes('READ_ONLY') ? 'Read only: Run watches the status reports and writes nothing.' : 'Watching the status reports.')),
    typeof live.qr === 'number' && blocks !== null && live.qr === blocks ? h('li', null, h('time', null, 'now'), h('span', null, emptyQueueText(advanced))) : null,
  );
}
