import { DIALECTS } from '@synthetos/protocol';
import { feedDiagnosis, feedReport, jobUi, starving } from '../../jobUi.ts';
import type { LiveView } from '../../model.ts';

/** Both traces use the same time origin and vertical scale, even when samples are missing. */
function feedPoints(view: LiveView) {
  const samples = view.samples;
  const maxFeed = Math.max(1, ...samples.map((x) => Math.max(x.feed ?? 0, x.vel ?? 0)));
  const tEnd = view.now;
  const pts = samples.filter((x) => x.vel !== null).map((x) => `${(300 - ((tEnd - x.t) / 60_000) * 300).toFixed(1)},${(68 - ((x.vel as number) / maxFeed) * 64).toFixed(1)}`);
  const feedPts = samples.filter((x) => x.feed !== null).map((x) => `${(300 - ((tEnd - x.t) / 60_000) * 300).toFixed(1)},${(68 - ((x.feed as number) / maxFeed) * 64).toFixed(1)}`);
  return { pts, feedPts };
}

export function liveJobState(view: LiveView, message: NonNullable<LiveView['message']>) {
  const s = message.snapshot;
  const live = s.live;
  const dialect = DIALECTS.find((d) => d.id === s.classification?.dialectId);
  const blocks = dialect?.limits.plannerBlocks ?? null;
  const { pts, feedPts } = feedPoints(view);
  const qr = typeof live.qr === 'number' ? live.qr : null;
  const ui = jobUi(view);
  const job = ui.job !== null && ui.job.startedAt !== null ? ui.job : null;
  const starve = starving(s, blocks);
  const diagnosis = job?.phase === 'running' ? feedDiagnosis(job.feedLimit) : null;
  const feed = feedReport(job?.feedLimit ?? null);
  const finished = job !== null && !ui.active;
  return { message, live, blocks, pts, feedPts, qr, ui, job, starve, diagnosis, feed, finished };
}

export type LiveJobState = ReturnType<typeof liveJobState>;
