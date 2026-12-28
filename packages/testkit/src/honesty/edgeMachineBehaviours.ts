/** Edge-next alarm and motion semantics. */
import '../marker.ts';
import type { Behaviour } from './types.ts';

const EN = 'tinyg-en';

export const EDGE_MACHINE: readonly Behaviour[] = Object.freeze([
  // ------------------------------------------------------------------ edge-next: alarms
  {
    id: 'EN-ALARM',
    model: EN,
    summary:
      'cm_alarm: idle (incl. a dwell) holds at once and stops the dwell; moving gets a feedhold and a planner flush; spindle and coolant off immediately; host input is kept and rejected line by line with 204.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'canonical_machine.c', lines: [842, 893], quote: 'kept and rejected line by line' },
      { src: 'EN', file: 'gcode_parser.c', lines: [78, 80], quote: 'ritorno(cm_is_alarmed())' },
    ],
    issues: ['E044', 'E019', 'E145'],
  },
  {
    id: 'EN-CYCLE-END-ALARM',
    model: EN,
    summary:
      'An alarm raised while a moving cycle runs its last non-move block (a dwell after a move) is overwritten by the cycle end when the planner empties: stat goes 2 then 3; the er report is the only lasting evidence.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'planner.c', lines: [283, 290], quote: 'cm_cycle_end();' },
      { src: 'EN', file: 'canonical_machine.c', lines: [2255, 2271], quote: '_exec_program_finalize(value, FLAGS_ONE)' },
      { src: 'EN', file: 'canonical_machine.c', lines: [2219, 2222], quote: 'cm.machine_state = (uint8_t)value[0]' },
    ],
    bench: 'B-KILL-1',
  },
  {
    id: 'EN-OUTPUTS-INHIBITED',
    model: EN,
    summary: 'In ALARM, SHUTDOWN and PANIC a queued M3/M4/M7/M8 cannot switch an output back on.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'canonical_machine.c', lines: [1676, 1681], quote: 'cm_outputs_inhibited' },
      { src: 'EN', file: 'spindle.c', lines: [192, 192], quote: 'cm_outputs_inhibited() ? SPINDLE_OFF' },
    ],
  },
  {
    id: 'EN-SET-ALARMED',
    model: EN,
    summary: 'While alarmed, SETs are rejected (204/205/206); GETs still answer.',
    status: 'verified-source',
    cites: [{ src: 'EN', file: 'json_parser.c', lines: [335, 339], quote: 'GETs remain available' }],
    issues: ['E153'],
  },
  {
    id: 'EN-LIMIT',
    model: EN,
    summary: 'A limit switch raises ALARM 203, keeps position and un-homes every axis; limits are ignored while already alarmed.',
    status: 'verified-source',
    cites: [{ src: 'EN', file: 'controller.c', lines: [493, 514], quote: 'STAT_LIMIT_SWITCH_HIT' }],
    issues: ['E031'],
  },
  {
    id: 'EN-SHUTDOWN',
    model: EN,
    summary: 'SHUTDOWN (stat 12) halts, turns outputs off, flushes and un-homes; {clear} returns it to READY.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'canonical_machine.c', lines: [912, 930], quote: 'cm.machine_state = MACHINE_SHUTDOWN' },
      { src: 'EN', file: 'canonical_machine.c', lines: [768, 770], quote: 'cm.machine_state = MACHINE_READY' },
      { src: 'EN', file: 'controller.c', lines: [473, 482], quote: 'so {clear:n} can exit SHUTDOWN' },
    ],
    issues: ['E045'],
  },
  {
    id: 'EN-PANIC',
    model: EN,
    summary: 'PANIC (stat 13) halts and turns outputs off; {clear} does not leave it, only ^X.',
    status: 'verified-source',
    cites: [{ src: 'EN', file: 'canonical_machine.c', lines: [950, 961], quote: 'Panics are not recoverable' }],
  },
  {
    id: 'EN-E162',
    model: EN,
    summary:
      'Input lost to a ring overrun is marked; every line that lost bytes or follows lost bytes is answered 13 and never runs; the first raises ALARM 13.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'xio/xio_usb.c', lines: [177, 193], quote: 'Remember where input was lost' },
      { src: 'EN', file: 'xio/xio_usart.c', lines: [328, 367], quote: 'A line that lost bytes must not run' },
      { src: 'EN', file: 'controller.c', lines: [262, 272], quote: 'input lost' },
      { src: 'EN-HIL', file: 'tests/hil/tests/bugs/test_e162_rx_overrun_splices_lines.py', lines: [1, 9], quote: 'such a line never runs' },
    ],
    bench: 'B-N-1',
    issues: ['E162'],
  },
  {
    id: 'EN-OVERLONG',
    model: EN,
    summary: 'A line of 255 or more characters is answered once with 107 and never runs; its tail is discarded; no alarm.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'controller.c', lines: [240, 254], quote: '_reject_overlong_line' },
      { src: 'EN', file: 'xio/xio_usart.c', lines: [348, 359], quote: 'discard the rest of an overlong line' },
    ],
    issues: ['E087'],
  },
  {
    id: 'EN-SOFT-LIMITS',
    model: EN,
    summary:
      'With sl=1 a straight move beyond the travel of a homed axis raises an ALARM (220) instead of moving. Every homed axis X..C is tested; an axis whose travel ends are fp_EQ (float32, |a-b| < 0.00001) is skipped; an end at or below DISABLE_SOFT_LIMIT (-1000000) is not tested.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'canonical_machine.c', lines: [580, 598], quote: 'cm_test_soft_limits' },
      { src: 'EN', file: 'canonical_machine.c', lines: [583, 583], quote: 'axis < AXES' },
      { src: 'EN', file: 'canonical_machine.c', lines: [586, 586], quote: 'fp_EQ(cm.a[axis].travel_min, cm.a[axis].travel_max)' },
      { src: 'EN', file: 'canonical_machine.c', lines: [588, 594], quote: 'travel_max > DISABLE_SOFT_LIMIT' },
      { src: 'EN', file: 'canonical_machine.h', lines: [45, 45], quote: 'DISABLE_SOFT_LIMIT (-1000000)' },
      { src: 'EN', file: 'util.h', lines: [184, 188], quote: 'fp_EQ(a,b) (fabs(a-b) < EPSILON)' },
      { src: 'EN', file: 'canonical_machine.c', lines: [1306, 1309], quote: 'cm_alarm(status, cs.saved_buf)' },
    ],
  },
  {
    id: 'EN-ARC-SOFT-LIMITS',
    model: EN,
    summary:
      'Arcs are soft-limit checked (endpoint and the plane extremes the arc sweeps); a violation is an ALARM. The extent test has the same fp_EQ skip and DISABLE_SOFT_LIMIT ends as cm_test_soft_limits().',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'plan_arc.c', lines: [277, 283], quote: 'arc soft_limits' },
      { src: 'EN', file: 'plan_arc.c', lines: [611, 624], quote: 'same skips as cm_test_soft_limits()' },
      { src: 'EN', file: 'plan_arc.c', lines: [627, 639], quote: '_test_arc_soft_limits' },
    ],
    issues: ['E041'],
  },
  {
    id: 'EN-ARC-COINCIDENT',
    model: EN,
    summary:
      'Center-format G17 arcs as cm_arc_feed()/_compute_arc(): end points fp_EQ to the start on both plane axes (float32) are a full circle in the commanded direction; otherwise the atan2 angle difference is wrapped (G2 positive, G3 negative); fp_ZERO angular travel is ALARM 159; an end radius off by more than 1 mm (or 0.005 mm and 5 %) is ALARM 154. No X/Y word is a full circle; P adds turns (a fractional P is used as given). Every block in G2/G3 mode reaches the arc code: no G2/G3 word and no I/J/K is a no-op; a G2/G3 word with no XYZ, offset or P only sets the mode.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'plan_arc.c', lines: [151, 163], quote: 'only sets the motion' },
      { src: 'EN', file: 'plan_arc.c', lines: [194, 201], quote: 'arc.full_circle = true' },
      { src: 'EN', file: 'plan_arc.c', lines: [219, 232], quote: 'floor(P_word) - (P_word) > 0' },
      { src: 'EN', file: 'plan_arc.c', lines: [329, 335], quote: 'ARC_RADIUS_ERROR_MAX' },
      { src: 'EN', file: 'plan_arc.c', lines: [345, 351], quote: 'fp_EQ(arc.gm.target[arc.plane_axis_0], arc.position[arc.plane_axis_0])' },
      { src: 'EN', file: 'plan_arc.c', lines: [368, 371], quote: 'fp_ZERO(arc.angular_travel)' },
      { src: 'EN', file: 'plan_arc.h', lines: [35, 37], quote: 'ARC_RADIUS_TOLERANCE    ((float)0.05)' },
      { src: 'EN', file: 'gcode_parser.c', lines: [701, 707], quote: 'cm_arc_feed' },
      { src: 'EN', file: 'util.h', lines: [184, 194], quote: 'fp_ZERO(a) (fabs(a) < EPSILON)' },
    ],
  },
  {
    id: 'EN-AXIS-MODES',
    model: EN,
    summary:
      'Axis modes in cm_set_model_target(): a DISABLED axis ignores its word; X/Y/Z STANDARD or INHIBITED are lengths; A/B/C STANDARD or INHIBITED are degrees; A/B/C RADIUS take a length (G20 x 25.4) and convert it to degrees on the axis radius (v*360/(2*pi*ra)), in G90 plus the offset or in G91 added. cm_set_am refuses radius mode on X/Y/Z (109). Defaults: X/Y/Z standard, A radius with ra = 1.25/(2*pi), B and C disabled. Targets are float32: the word, its unit conversion and its sum with the offset or the start each round to float, and cm_finalize_move() keeps the target as the next start, so a run of G91 moves accumulates float32 rounding (the model folds the coordinate, G92 and tool offsets into one float before the sum).',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'canonical_machine.c', lines: [515, 522], quote: '360 / (2 * M_PI * cm.a[axis].radius)' },
      { src: 'EN', file: 'canonical_machine.c', lines: [524, 563], quote: 'cm.a[axis].axis_mode == AXIS_DISABLED' },
      { src: 'EN', file: 'canonical_machine.c', lines: [524, 563], quote: 'cm.gm.target[axis] += _to_millimeters(target[axis]);' },
      { src: 'EN', file: 'canonical_machine.c', lines: [426, 427], quote: 'copy_vector(cm.gmx.position, cm.gm.target);' },
      { src: 'EN', file: 'canonical_machine.c', lines: [2756, 2770], quote: 'AXIS_MODE_MAX_LINEAR' },
      { src: 'EN', file: 'canonical_machine.h', lines: [286, 293], quote: 'AXIS_RADIUS' },
      { src: 'EN', file: 'settings/settings_default.h', lines: [201, 209], quote: 'A_AXIS_MODE 			AXIS_RADIUS' },
      { src: 'EN', file: 'settings/settings_default.h', lines: [217, 233], quote: 'C_AXIS_MODE 			AXIS_DISABLED' },
    ],
  },
  {
    id: 'EN-INHIBITED-JOINT',
    model: EN,
    summary:
      'Motor space: each executed segment sets the step target to the joint of its ABSOLUTE target and moves the motor by the difference from the previous step target; the joint of an INHIBITED axis is 0 (the live axis mode, read on every segment). So an axis inhibited while its motor is away from step 0 is driven to step 0 by the first segment of the next move of any axis, and an axis un-inhibited while its position is away from 0 is driven out to it, while the reported position shows neither. A step resync (cm_set_position, from a queue flush, and G28.3) rewrites the step targets from the position and moves nothing. The model tracks one motor per axis and resets motor space at power-up.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'kinematics.c', lines: [59, 59], quote: 'if (cm.a[axis].axis_mode == AXIS_INHIBITED) { joint[axis] = 0;}' },
      { src: 'EN', file: 'plan_exec.c', lines: [742, 751], quote: 'kn_inverse_kinematics(mr.gm.target, mr.target_steps);' },
      { src: 'EN', file: 'plan_exec.c', lines: [742, 751], quote: 'travel_steps[i] = mr.target_steps[i] - mr.position_steps[i];' },
      { src: 'EN', file: 'planner.c', lines: [188, 202], quote: 'kn_inverse_kinematics(mr.position, step_position);' },
      { src: 'EN', file: 'canonical_machine.c', lines: [1139, 1147], quote: 'mp_set_steps_to_runtime_position();' },
      { src: 'EN', file: 'canonical_machine.c', lines: [2144, 2147], quote: 'cm_set_position(axis, mp_get_runtime_absolute_position(axis));' },
    ],
  },
  {
    id: 'EN-FEED-UNITS-ORDER',
    model: EN,
    summary: 'F is set before G20/G21 in the same block and is converted with the units in force before the block: G20 then G21 G1 X1 F100 is 2540 mm/min.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'gcode_parser.c', lines: [632, 637], quote: 'cm_set_feed_rate(cm.gn.feed_rate)' },
      { src: 'EN', file: 'gcode_parser.c', lines: [656, 656], quote: 'cm_set_units_mode' },
      { src: 'EN', file: 'canonical_machine.c', lines: [1438, 1448], quote: '_to_millimeters(feed_rate)' },
      { src: 'EN', file: 'canonical_machine.h', lines: [42, 42], quote: 'cm.gm.units_mode == INCHES' },
    ],
  },
  {
    id: 'EN-T-M6',
    model: EN,
    summary: 'T only selects the tool; M6 queues the change and sets the reported tool when it runs, behind the queued moves. `tool` reads the active model and can be in the status report list.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'canonical_machine.c', lines: [1556, 1562], quote: 'cm.gm.tool_select = tool_select;' },
      { src: 'EN', file: 'canonical_machine.c', lines: [1564, 1569], quote: 'mp_queue_command(_exec_change_tool, value, FLAGS_ONE);' },
      { src: 'EN', file: 'canonical_machine.c', lines: [1571, 1574], quote: 'cm.gm.tool = (uint8_t)value[0];' },
      { src: 'EN', file: 'canonical_machine.c', lines: [2576, 2580], quote: 'nv->value_int = cm_get_tool(ACTIVE_MODEL);' },
      { src: 'EN', file: 'config_app.c', lines: [163, 163], quote: '"tool",_i0' },
    ],
  },
]);
