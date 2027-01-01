/** Workspace-only extensions to the connection/read/restore reducer. */
import { onWorkspaceRuntimeAnswer } from './overrides/answers.ts';
import type { WorkspaceReducerFeatures } from './reducerCore.ts';
import { onAlarmRestoreAnswered } from './alarmRestore.ts';
import { onPressDropped } from './pressDropped.ts';
import { onTypedReadsIn, startTypedMove } from './typedMove.ts';
import { POLL_TOKENS, abandonMotion, checkAlarm, idleBase, motionCapable, onFollowUp,onMotionAnswer, onMotionIntent, onMotionReport, onMotionStop, onMotionTimer, onPollDone } from './motion.ts';
import {
  abandonLoad,
  maybeRestoreLineMode,
  onFeedLimit,
  onJobAnswer,
  onJobBreakpoints,
  onJobFault,
  onJobLinkLost,
  onJobMotionAnswer,
  onJobPause,
  onJobPoll,
  onJobPrepAnswer,
  onJobReset,
  onJobResume,
  onJobStop,
  onJobTimer,
  onLineModeAnswer,
  onLineModeMemory,
  onLoadJob,
  onStartJob,
  pumpJob,
  rxmLine,
} from './job.ts';
import { patchReportedJob } from './jobCommanded.ts';
import { jobActive } from './jobState.ts';
import { completedPoll } from './motion.ts';
import { maybeRereadOffsets } from './jobOffsets.ts';
import { onProbeIntent, probeRefusal } from './probe/intents.ts';
import { onProbeAlarm, onProbeAnswer, onProbePoll, onProbeReport, onProbeTimer } from './probe/run.ts';
import { abandonProbe, onProbeGarbled, onProbeLineDropped, onProbeMissed, onProbeStop } from './probe/stops.ts';
import { probeCarried, probeSeedReads, syncProbe } from './probe/sync.ts';
import { onMotionTimeout } from './reducers/lostTravel.ts';
export const workspaceReducerFeatures: WorkspaceReducerFeatures = Object.freeze({ onAlarmRestoreAnswered, onPressDropped, onTypedReadsIn, startTypedMove, POLL_TOKENS, abandonMotion, checkAlarm, idleBase, motionCapable, onFollowUp, onMotionAnswer, onMotionIntent, onMotionReport, onMotionStop, onMotionTimer, onPollDone, abandonLoad, maybeRestoreLineMode, onFeedLimit, onJobAnswer, onJobBreakpoints, onJobFault, onJobLinkLost, onJobMotionAnswer, onMotionTimeout, onJobPause, onJobPoll, onJobPrepAnswer, onJobReset, onJobResume, onJobRuntimeAnswer: onWorkspaceRuntimeAnswer, onJobStop, onJobTimer, onLineModeAnswer, onLineModeMemory, onLoadJob, onStartJob, pumpJob, rxmLine, jobActive, patchJob: patchReportedJob, completedPoll, maybeRereadOffsets, onProbeIntent, probeRefusal, onProbeAlarm, onProbeAnswer, onProbePoll, onProbeReport, onProbeTimer, abandonProbe, onProbeGarbled, onProbeLineDropped, onProbeMissed, onProbeStop, probeCarried, probeSeedReads, syncProbe  });
