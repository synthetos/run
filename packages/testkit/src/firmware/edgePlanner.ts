/** Motion and probe callbacks for the edge-next model. */
import '../marker.ts';
import { AXIS_INHIBITED } from './canonical.ts';
import { AXES, Motion, distance, type Vec } from './motion.ts';
import { fixed, serialize, type OutValue } from './output.ts';
import { ProbeCycle } from './probing.ts';
import { isAlarmed, alarm, requestFeedhold } from './edgeMachine.ts';
import { cycleEnd, energizeMotors } from './edgeCycle.ts';
import { unitFactor, workOffset, testSoftLimits, moveFeed, queueMove } from './edgeMoves.ts';
import { relaxedJson, println, boardTime, recordEvent } from './edgeOutput.ts';
import { ST, PLANNER_POOL, PLANNER_STARTUP_MS, HOLD, FW_BUILD } from './edgeDefinitions.ts';
import type { EdgeState } from './edgeState.ts';

export function newProbe(board: EdgeState): ProbeCycle {
  return new ProbeCycle({
    setting: (key) => board.settings.num(key),
    machinePosition: () => board.motion.position(boardTime(board)),
    busy: (heldProbe) => !board.motion.runtimeIdle() || (!heldProbe && board.motion.queue.length > 0),
    held: () => board.hold === HOLD.HOLD,
    alarmed: () => isAlarmed(board) !== 0,
    enterCycle: () => {
      board.cycle = 'probe';
      board.gm.distance = 'abs';
    },
    feed: (target) => {
      const soft = testSoftLimits(board, target);
      if (soft !== 0) {
        alarm(board, soft, 'soft limit');
        return soft;
      }
      const from = board.gm.position;
      board.gm.motionMode = 'g1';
      queueMove(board, { kind: 'line', from, to: target, length: distance(from, target) }, moveFeed(board, from, target, false));
      return 0;
    },
    requestFeedhold: () => requestFeedhold(board),
    finalize: (incremental) => {
      const now = boardTime(board);
      board.motion.flush(now); // mp_flush_planner() (@cite EN cycle_probing.c:298)
      board.gm.position = board.motion.position(now);
      board.motionState = 'stop';
      board.gm.distance = incremental ? 'inc' : 'abs';
      board.gm.motionMode = 'cancel';
      if (isAlarmed(board) === 0) cycleEnd(board);
      board.cycle = 'off';
      board.progress++;
    },
    resultPosition: () => {
      const pos = board.motion.position(boardTime(board));
      if ((board.options.build?.fb ?? FW_BUILD) >= 450.03) return pos;
      const ofs = workOffset(board);
      return pos.map((v, i) => (v - (ofs[i] as number)) / unitFactor(board, undefined, i)) as Vec;
    },
    print: ({ e, position }) => {
      const prb: Record<string, OutValue> = { e };
      AXES.forEach((a, i) => (prb[a] = fixed(position[i] as number, 3)));
      println(board, serialize({ prb }, relaxedJson(board)));
    },
    alarm: (status, msg) => alarm(board, status, msg),
    status: (name) => ST(name),
  });
}

export function newMotion(board: EdgeState): Motion {
  // TinyG plan_exec.c:480 freezes the running block. An isolated move
  // starts with zero exit speed. Later arrivals cannot blend into it.
  // Record the boundary only, without inventing a measured ramp.
  let zeroExit = false;
  return new Motion(PLANNER_POOL, {
    earliestStart: (block, t) => {
      // A program stop also blocks queued dwells and outputs (@cite EN plan_exec.c:58-62)
      if (board.programPaused) return null;
      if (board.hold === HOLD.HOLD) return null;
      if (board.hold !== HOLD.OFF) {
        // A pending hold is planned by the line executor: dwells and commands still run, and the
        // next move holds before it starts (model of _exec_aline; LIM-HOLD-DWELL).
        if (block.kind !== 'move') return t;
        board.hold = HOLD.HOLD;
        board.motionState = 'hold';
        board.progress++;
        return null;
      }
      if (board.startupPending) {
        if (isAlarmed(board) !== 0) return null;
        return Math.max(t, board.startupStarted + PLANNER_STARTUP_MS);
      }
      return t;
    },
    onStart: (block, t) => {
      zeroExit = block.kind === 'move' && board.motion.queue.length === 1;
      board.feedGaps.line = block.line;
      if (block.kind === 'move' && board.feedGaps.job === 1 && board.fi > 0) board.feedGaps.moved = true;
      board.runtimeOffset = board.queuedOffset.get(block) ?? board.runtimeOffset;
      if (block.kind === 'move' && board.startupPending && t >= board.startupStarted + PLANNER_STARTUP_MS) board.startupPending = false;
      // Only ALINE blocks set MOTION_RUN (@cite EN plan_exec.c:77-81)
      if (block.kind === 'move' && board.motionState !== 'run' && board.motionState !== 'hold') board.motionState = 'run';
      if (block.kind === 'move') energizeMotors(board);
    },
    onFree: (_block, empty) => {
      // Every block type frees its buffer and ends the cycle when the planner is empty
      // (@cite EN planner.c:252-259, :283-290)
      if (zeroExit && board.hold === HOLD.OFF && board.motion.queue[0]?.kind === 'move') recordEvent(board, 'zero exit before queued move');
      if (empty && !board.dwellHeld) cycleEnd(board);
      board.progress++;
    },
    onHoldReached: () => {
      if (board.hold === HOLD.OFF) return; // the cycle ended with the last block
      board.hold = HOLD.HOLD;
      board.progress++;
    },
    // @behaviour EN-INHIBITED-JOINT: an inhibited axis's joint is 0 on every segment (@cite EN kinematics.c:59)
    inhibited: (axis) => board.settings.num(`${AXES[axis] as string}am`) === AXIS_INHIBITED,
  }, (board.options.build?.fb ?? FW_BUILD) >= 450.02);
}

// =====================================================================
