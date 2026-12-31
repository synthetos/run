/** @jsxImportSource preact */
import { currentFile } from '../../fileBridge.ts';
import { feedLabel, feedText } from '../jobStatusProgress.ts';
import { Wells, elapsed, type StatusFacts } from './RunningPanel.tsx';

/** A finished job counts the file's own lines, as everywhere else; what Run sent has more, and is named as commands. */
function lineCount(job: StatusFacts['job']): string {
  const sent = (n: number) => n+' of '+job.total+' commands sent';
  if (job.phase === 'stopped') return sent(job.sent);
  if (job.phase !== 'done') return job.stoppedAt ? job.stoppedAt.n+' of '+job.total : 'Unknown';
  const file = currentFile.value?.preview;
  return file && file.hash === job.hash ? file.fileLines+' of '+file.fileLines : sent(job.total);
}

export function FinishedPanel({job, ui, line, units}: StatusFacts) {
  const done = job.phase === 'done';
  const spindle = ui.snapshot?.overlays.includes('LOST') ? undefined : ui.snapshot?.live.spe;
  return <div class="run-data">
    <Wells first={['Took','elapsed',elapsed(ui)]} second={['Lines','lines',lineCount(job)]} />
    <dl class="job-facts">
      {line && <div><dt>Line</dt><dd data-job="line">{line}</dd></div>}
      {!done && <div><dt>{feedLabel(ui.snapshot)}</dt><dd data-job="feed">{feedText(ui.snapshot, units)}</dd></div>}
      <div><dt>Spindle</dt><dd>{spindle === 0 ? 'Off' : spindle === 1 ? 'On' : 'Unknown'}</dd></div>
    </dl>
  </div>;
}
