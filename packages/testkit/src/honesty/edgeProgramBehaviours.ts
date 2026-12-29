/** Edge-next program flow, configuration and probing. */
import '../marker.ts';
import type { Behaviour } from './types.ts';
import { OVERRIDE_BEHAVIOURS } from './overrideBehaviours.ts';

const EN = 'tinyg-en';

export const EDGE_PROGRAM: readonly Behaviour[] = Object.freeze([
  // ------------------------------------------------------------------ edge-next: program flow
  {
    id: 'EN-M0',
    model: EN,
    summary: 'M0/M60 run in queue order and pause: stat 3 with hold 6, the spindle stays on, ~ resumes.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'canonical_machine.c', lines: [2273, 2285], quote: 'cm.program_paused = true' },
      { src: 'EN', file: 'plan_exec.c', lines: [60, 61], quote: 'A program stop also blocks queued dwells' },
    ],
    bench: 'B-M0-1',
    issues: ['E020'],
  },
  {
    id: 'EN-M1-OS',
    model: EN,
    summary: 'M1 stops only when the session-only optional stop os=1.',
    status: 'verified-source',
    cites: [{ src: 'EN', file: 'canonical_machine.c', lines: [2287, 2290], quote: 'optional_stop_enabled' }],
  },
  {
    id: 'EN-M400',
    model: EN,
    summary: 'M400 must be alone on its line (N allowed); its reply waits until the planner and runtime are drained; control lines still run meanwhile; an alarm answers 204.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'gcode_parser.c', lines: [510, 523], quote: 'M400' },
      { src: 'EN', file: 'controller.c', lines: [587, 618], quote: '_sync_to_motion' },
    ],
    issues: ['E002'],
  },
  {
    id: 'EN-M2-CLEARS-ALARM',
    model: EN,
    summary: 'A standalone M2, M02 or M30 (optionally N<k> M30) clears ALARM before the alarmed check, so a buffered program end silently clears an alarm.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'gcode_parser.c', lines: [78, 80], quote: '_parse_clear(str)' },
      { src: 'EN', file: 'gcode_parser.c', lines: [193, 206], quote: 'Only a standalone program end clears an alarm' },
    ],
    bench: 'B-M30-1',
    issues: ['E135'],
  },
  {
    id: 'EN-PROGRAM-END',
    model: EN,
    summary: 'M2/M30 turn the spindle and coolant off at runtime, in queue order, and end the program (stat 4).',
    status: 'verified-source',
    cites: [{ src: 'EN', file: 'canonical_machine.c', lines: [2322, 2333], quote: 'spindle_reset();' }],
  },
  {
    id: 'EN-SPINDLE-QUEUED',
    model: EN,
    summary: 'M3/M4/M5 and coolant M-codes are queued and switch the outputs when the runtime reaches them; an M5 sent during a hold waits behind the held moves.',
    status: 'verified-source',
    cites: [{ src: 'EN', file: 'spindle.c', lines: [182, 186], quote: 'mp_queue_command(_exec_spindle_control' }],
  },
  {
    id: 'EN-SPINDLE-READOUTS',
    model: EN,
    summary: 'The read-only readouts spe, spc, spd and sps report the spindle output as last driven by the queued executor (spd keeps the last direction while off; sps is the clamped S in use, 0 while off), and cof and com the coolant outputs as last driven.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'spindle.c', lines: [115, 117], quote: 'spindle_out.mode != SPINDLE_OFF' },
      { src: 'EN', file: 'spindle.c', lines: [219, 223], quote: 'spindle_out.ccw = (spindle_mode == SPINDLE_CCW)' },
      { src: 'EN', file: 'canonical_machine.c', lines: [1644, 1645], quote: 'nv->value_int = coolant_out_flood' },
      { src: 'EN', file: 'config_app.c', lines: [692, 698], quote: 'spindle_get_spe, set_nul' },
    ],
  },
  // ------------------------------------------------------------------ edge-next: settings and reads
  {
    id: 'EN-SETTINGS-GATE',
    model: EN,
    summary: 'Legacy model (before 450.02): a persisted SET while a cycle runs sets the RAM value, then the EEPROM write is refused: an {"er"} 106 and the response status 106.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'persistence.c', lines: [88, 92], quote: "Can't save when moving" },
      { src: 'EN', file: 'json_parser.c', lines: [338, 342], quote: 'ritorno(nv_persist(nv))' },
    ],
  },
  {
    id: 'EN-EEPROM-STALL',
    model: EN,
    summary:
      'A persisted SET that changes EEPROM stalls the board while the bytes are written: input received meanwhile is lost and the answer goes out when the write ends. Off by default in the model (eepromWriteMs); the duration is a model value.',
    status: 'UNVERIFIED',
    cites: [{ src: 'EN', file: 'persistence.c', lines: [93, 101], quote: 'EEPROM_WriteBytes' }],
    bench: 'B-EEPROM-1 (proposed: time a persisted write and send a GET during it; firmware maintainer note 2026-11-02)',
  },
  {
    id: 'EN-E138',
    model: EN,
    summary:
      'GETs with side effects: alarm, shutd, panic perform the action; md de-energizes every motor; me energizes; er fakes an exception; clear/clr clear an alarm; adc3 starts a conversion.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'config_app.c', lines: [464, 465], quote: 'st_set_md, st_set_md' },
      { src: 'EN', file: 'config_app.c', lines: [485, 493], quote: 'cm_alrm, cm_alrm' },
      { src: 'EN', file: 'stepper.c', lines: [1609, 1621], quote: 'st_deenergize_motors()' },
    ],
    bench: 'B-MD-1',
    issues: ['E138'],
  },
  ...OVERRIDE_BEHAVIOURS,
  {
    id: 'EN-NAMED-RETURN', model: EN, status: 'verified-source',
    summary: '450.07 G28 and G30 return only named axes on the stored leg, or all axes without words.',
    cites: [{ src: 'EN45007', file: 'canonical_machine.c', lines: [344, 365], quote: '_straight_traverse(stored, named ? flags : FLAGS_ALL, true)' }],
  },
  {
    id: 'EN-NUL-LINE', model: EN, status: 'verified-source',
    summary: '450.07 refuses nonblank lines containing a NUL or its RX marker once, without executing a prefix.',
    cites: [{ src: 'EN45007', file: 'controller.c', lines: [274, 290], quote: '(*c != RX_NUL_MARK) && (*c != SPC) && (*c != TAB)' }],
  },
  {
    id: 'EN-DWELL-IDLE', model: EN,
    summary: '450.02/450.04 pre-N99: a standalone G4 keeps the stored stat and frees its planner slot before its timer ends. Persisted SETs return 117 without changing RAM or EEPROM while work is pending. N99 is not inferred within build 450.04; 450.05 has its own profile.',
    status: 'verified-source',
    cites: [
      { src: 'EN45004', file: 'planner.c', lines: [310, 317], quote: 'if (mp_free_run_buffer())' },
      { src: 'EN45004', file: 'canonical_machine.c', lines: [199, 205], quote: 'cm.machine_state <= MACHINE_PROGRAM_END' },
      { src: 'EN45004', file: 'config.c', lines: [170, 187], quote: 'STAT_SETTING_REFUSED_IN_CYCLE' },
    ],
    issues: ['N99', 'N60'],
  },
  {
    id: 'EN-HOLD-OUTPUTS', model: EN,
    summary: 'On build 450.04 only, spph/coph pause outputs at a completed external hold; resume waits spde plus one RTC tick. Internal cycle contacts are exempt. Model uses its existing commanded-speed simplification.',
    status: 'verified-source',
    cites: [
      { src: 'EN45004', file: 'canonical_machine.c', lines: [2167, 2241], quote: 'hold_outputs.delay = (uint32_t)ceilf(spindle_cfg.dwell_seconds * 1000) + 10;' },
      { src: 'EN45004', file: 'config_app.c', lines: [653, 655], quote: 'spindle_cfg.pause_on_hold' },
    ],
    issues: ['E060'], bench: '450.04 release evidence; run model still needs bench comparison',
  },
  {
    id: 'EN-ARC-REFUSAL', model: EN,
    summary: 'From build 450.04 a missing or zero G17 centre refuses with status 157 without an alarm; older builds retain their alarm behaviour.',
    status: 'verified-source',
    cites: [{ src: 'EN45004', file: 'plan_arc.c', lines: [212, 246], quote: 'STAT_ARC_OFFSETS_MISSING_FOR_SELECTED_PLANE' }],
    issues: ['N104'],
  },
  {
    id: 'EN-SPPH-STUB',
    model: EN,
    summary: 'Before build 450.04, GET spph answers status 17 (function stubbed): E060 spindle pause on hold is not present.',
    status: 'verified-source',
    cites: [{ src: 'EN', file: 'config_app.c', lines: [65, 69], quote: 'STAT_FUNCTION_IS_STUBBED' }],
    bench: 'B-PROBE-1',
    issues: ['E060'],
  },
  {
    id: 'EN-EEPROM',
    model: EN,
    summary: 'Persisted settings survive a reset (EEPROM); an image with another layout marker is replaced by the defaults; non-persisted tokens return to defaults.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'config.c', lines: [296, 311], quote: 'rpt_print_loading_configs_message' },
      { src: 'EN', file: 'persistence.c', lines: [93, 101], quote: 'EEPROM_WriteBytes' },
    ],
    issues: ['E022'],
  },
  {
    id: 'EN-TEXT-MODE',
    model: EN,
    summary: 'A first character of $ ? H h switches to text mode (replies are text, not JSON); { switches back; a stray leading ? before a line is stripped and the line runs (E053).',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'controller.c', lines: [369, 373], quote: "A stray leading '?'" },
      { src: 'EN', file: 'controller.c', lines: [393, 397], quote: '$?Hh' },
    ],
    issues: ['E053'],
  },
  {
    id: 'EN-SR',
    model: EN,
    summary: 'Filtered status reports (sv=1) of the status report list (default list, line first): a change against the values last sent requests a report, which prints si=250 ms after the first request, sampled when it prints, with only the values that changed (timing per report.c, firmware maintainer 2026-11-02; LIM-EN-SR-TIMING).',
    status: 'verified-source',
    cites: [{ src: 'EN', file: 'settings/settings_default.h', lines: [79, 84], quote: 'SR_FILTERED' }],
    bench: 'B-POLL-1',
  },

  // ------------------------------------------------------------------ edge-next: G38.2 probing (probing.ts)
  {
    id: 'EN-PROBE-SWITCH',
    model: EN,
    summary: 'G38.2 finds its input as the one X/Y/Z min or max switch in mode 4: none is 252, several 253, one on A 254 (A is tested first). Reply-only: no alarm, no motion.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'switch.c', lines: [296, 325], quote: 'multiple probe switches were found' },
      { src: 'EN', file: 'cycle_probing.c', lines: [92, 97], quote: 'STAT_PROBE_SWITCH_ON_ABC_AXIS' },
      { src: 'EN', file: 'switch.h', lines: [46, 46], quote: 'SW_MODE_PROBE           4' },
    ],
  },
  {
    id: 'EN-PROBE-INPUT',
    model: EN,
    summary:
      'in1..in8 read the switch state (1 active, 0 inactive) of X min, X max, Y min, ... A max; the probe input takes its polarity from prbp (0 normally open, the default; 1 normally closed). Model: a simulated plate (contact while machine Z is at or below its top, or while touched) and lead (off: inactive on prbp 0, active on prbp 1).',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'config_app.c', lines: [510, 517], quote: '"in5"' },
      { src: 'EN', file: 'switch.c', lines: [133, 134], quote: 'sw.s[i].type = sw.probe_type' },
      { src: 'EN', file: 'config_app.c', lines: [657, 657], quote: 'SW_ACTIVE_LO' },
      { src: 'EN', file: 'switch.h', lines: [69, 80], quote: 'SW_MIN_Z' },
    ],
  },
  {
    id: 'EN-PROBE-COMMAND',
    model: EN,
    summary:
      'cm_straight_probe: zero F is 142 (a modal F is fine), an A/B/C word 135, no X/Y/Z word 134, the switch checks, then travel under 0.254 mm (converted to mm under G20) is 251; all reply-only. A G91 target becomes here plus the distance at command time; the distance mode is saved. Accepted, the line is answered 0 at once and the cycle waits for the planner to empty.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'cycle_probing.c', lines: [75, 90], quote: 'STAT_GCODE_AXIS_IS_MISSING' },
      { src: 'EN', file: 'cycle_probing.c', lines: [102, 115], quote: 'here + target[axis]' },
      { src: 'EN', file: 'cycle_probing.c', lines: [126, 137], quote: 'STAT_PROBE_TRAVEL_TOO_SMALL' },
      { src: 'EN', file: 'cycle_probing.c', lines: [45, 45], quote: 'MINIMUM_PROBE_TRAVEL 0.254' },
    ],
  },
  {
    id: 'EN-PROBE-CYCLE',
    model: EN,
    summary:
      'cm_probe_callback runs after feedhold sequencing and returns EAGAIN while the planner is busy and after each stage, so data lines wait and control lines (GETs) are still read; a completed probe hold is not busy. An alarm ends the cycle with no report (^D 207, a limit input 203). A soft limit on the probe move is ALARM 220 from cm_straight_feed, no report, no motion. `!` holds the move and the cycle finishes from the hold (no contact: e=0 and ALARM 250); `~` has nothing to resume.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'cycle_probing.c', lines: [157, 187], quote: 'an alarm ends the probe' },
      { src: 'EN', file: 'controller.c', lines: [191, 194], quote: 'cm_probe_callback' },
      { src: 'EN', file: 'canonical_machine.c', lines: [1522, 1527], quote: 'return (cm_alarm(status, cs.saved_buf))' },
      { src: 'EN', file: 'cycle_probing.c', lines: [326, 337], quote: 'Probe move failed' },
    ],
  },
  {
    id: 'EN-PROBE-CONTACT-HOLD',
    model: EN,
    summary: 'A leading edge on the probe input during the probe cycle requests a normal feedhold (no fast stop); any edge counts, whatever caused it. The machine stays where the hold stops it, past the trip by the stop distance.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'switch.c', lines: [228, 231], quote: 'the probe contact ends the probe move' },
      { src: 'EN', file: 'cycle_probing.c', lines: [241, 245], quote: 'cm_request_feedhold' },
    ],
  },
  {
    id: 'EN-PROBE-ALREADY-TRIPPED',
    model: EN,
    summary: 'An input already active when the move would start (the tool on the plate, a short, a broken lead on a normally closed input) fails the cycle: no motion, report e=0, then ALARM 250 "Probe already tripped".',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'cycle_probing.c', lines: [232, 236], quote: 'pb.already_tripped = (read_switch(pb.probe_switch) != SW_INACTIVE)' },
      { src: 'EN', file: 'cycle_probing.c', lines: [316, 317], quote: 'Probe already tripped' },
    ],
  },
  {
    id: 'EN-PROBE-REPORT',
    model: EN,
    summary:
      'After the stop, e = input active and not already tripped (read then, not latched at the trip); one unsolicited top-level {"prb":{"e":N,"x".."c"}} line (%0.3f) with the work position in current units (450.02; the model prints machine mm for fb 450.03 and later, per the firmware maintainer). Then the planner is flushed, the saved distance mode put back, the motion mode cancelled and the cycle ended (stat 3).',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'cycle_probing.c', lines: [261, 276], quote: 'static void _probe_report()' },
      { src: 'EN', file: 'cycle_probing.c', lines: [278, 290], quote: 'cm.probe_results[axis] = cm_get_work_position(ACTIVE_MODEL, axis)' },
      { src: 'EN', file: 'cycle_probing.c', lines: [296, 313], quote: 'cm_set_motion_mode(MODEL, MOTION_MODE_CANCEL)' },
    ],
  },
  {
    id: 'EN-PROBE-MISS-ALARM',
    model: EN,
    summary: 'A probe that ends without contact (target reached, a lead off on a normally open input, a Pause) reports e=0 and then raises ALARM 250 "Probe did not trip": spindle and coolant off, input rejected until {clear}.',
    status: 'verified-source',
    cites: [{ src: 'EN', file: 'cycle_probing.c', lines: [315, 320], quote: 'Probe did not trip' }],
  },
  {
    id: 'EN-PROBE-STAT',
    model: EN,
    summary: 'stat is 7 (COMBINED_PROBE) while the machine is in a cycle and the cycle state is PROBE, the hold after contact included; cycs reads 3.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'canonical_machine.c', lines: [194, 196], quote: 'CYCLE_PROBE:   { return (COMBINED_PROBE); }' },
      { src: 'EN', file: 'canonical_machine.h', lines: [93, 93], quote: 'CYCLE_PROBE' },
    ],
  },
]);
