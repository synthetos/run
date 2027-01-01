/** @jsxImportSource preact */
/**
 * The Run job card when the whole file ran (owner 2026-12-31): the done mark and the time taken in large type, then
 * what a person checks: the lines and the spindle. Live job keeps the job's own sentence; the card repeats it only when
 * the file leaves the spindle or the coolant commanded on.
 */
import { DoneMark } from '../../DoneMark.tsx';
import { PHASE_TEXT, type JobSnapshot, type JobUi } from '../../jobUi.ts';
import { lineCount, spindleWord } from './FinishedPanel.tsx';
import { elapsed } from './RunningPanel.tsx';

function leavesOutputOn(job: JobSnapshot): boolean {
  const end = job.report?.endState;
  return end === undefined || end.spindle !== 'off' || end.mist || end.flood;
}

export function DoneCard({ job, ui }: { readonly job: JobSnapshot; readonly ui: JobUi }) {
  return <section class="job-status phase-done" data-job="status" data-phase="done" aria-label="Job">
    <div class="job-status-grid">
      <div class="job-status-head">
        <DoneMark />
        <strong data-job="phase">{PHASE_TEXT['done']}</strong>
        <span class="done-took" data-job="elapsed">{elapsed(ui)}</span>
      </div>
      <div class="run-data">
        <dl class="job-facts">
          <div><dt>Lines</dt><dd data-job="lines">{lineCount(job)}</dd></div>
          <div><dt>Spindle</dt><dd>{spindleWord(ui)}</dd></div>
        </dl>
      </div>
      {job.message !== null && leavesOutputOn(job) && <p class="job-message" data-job="message" role="status">{job.message}</p>}
    </div>
  </section>;
}
