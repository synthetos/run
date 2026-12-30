/** @jsxImportSource preact */
import { feedText } from '../jobStatusProgress.ts';
import { Wells, elapsed, type StatusFacts } from './RunningPanel.tsx';

export function FinishedPanel({job, ui, line, units}: StatusFacts) {
  const done = job.phase === 'done';
  const spindle = ui.snapshot?.overlays.includes('LOST') ? undefined : ui.snapshot?.live.spe;
  const count = done ? job.total : job.phase === 'stopped' ? job.sent : job.stoppedAt?.n;
  return <div class="run-data">
    <Wells first={['Took','elapsed',elapsed(ui)]} second={['Lines','lines',count === undefined ? 'Unknown' : count+' of '+job.total+(job.phase === 'stopped' ? ' commands sent' : '')]} />
    <dl class="job-facts">
      {line && <div><dt>Line</dt><dd data-job="line">{line}</dd></div>}
      {!done && <div><dt>Feed, actual / programmed</dt><dd data-job="feed">{feedText(ui.snapshot, units)}</dd></div>}
      <div><dt>Spindle</dt><dd>{spindle === 0 ? 'Off' : spindle === 1 ? 'On' : 'Unknown'}</dd></div>
    </dl>
  </div>;
}
