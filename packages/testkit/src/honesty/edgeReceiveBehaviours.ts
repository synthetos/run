/** Edge-next receive path, planner and realtime bytes. */
import '../marker.ts';
import type { Behaviour } from './types.ts';

const EN = 'tinyg-en';

export const EDGE_RECEIVE: readonly Behaviour[] = Object.freeze([
  {
    id: 'EN-CONNECT-S-PRECHECK',
    model: EN,
    summary: 'A bare S word has no numeric value and returns BAD_NUMBER_FORMAT (102), without setting spindle speed or moving.',
    status: 'verified-source',
    cites: [{ src: 'EN', file: 'gcode_parser.c', lines: [215, 239], quote: 'return(STAT_BAD_NUMBER_FORMAT)' }],
    bench: 'TG Firmware bench 3, 2026-11-12: ESC then S, newline after 200 ms',
  },
  // ------------------------------------------------------------------ edge-next: receive path
  {
    id: 'EN-RX-RING',
    model: EN,
    summary: '250-byte receive ring (248 usable: slot 0 unused, head == tail is empty); a byte arriving at a full ring is tossed.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'xio/xio_usart.h', lines: [53, 54], quote: 'RX_BUFFER_SIZE (buffer_t)250' },
      { src: 'EN', file: 'xio/xio_usb.c', lines: [264, 276], quote: 'buffer-full - toss the incoming character' },
    ],
    bench: 'B-FC-1',
  },
  {
    id: 'EN-RX-XOFF',
    model: EN,
    summary: 'With ex=1 the board sends XOFF when the ring holds more than 30 % (75 bytes) and XON below 15 %.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'xio/xio_usart.h', lines: [68, 69], quote: 'RX_BUFFER_SIZE * 0.3' },
      { src: 'EN', file: 'xio/xio_usb.c', lines: [267, 269], quote: 'XOFF_RX_HI_WATER_MARK' },
    ],
    issues: ['E163'],
  },
  {
    id: 'EN-RX-LINEMODE',
    model: EN,
    summary:
      'Line mode (rxm=1, default): lines move from the ring into 12 headers of a 1000-byte pool; control lines (JSON that does not wrap G-code, $ ? ! ~ % H h) are served before data lines and run while the planner is full.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'xio.h', lines: [215, 217], quote: 'RX_HEADERS                12' },
      { src: 'EN', file: 'xio.c', lines: [735, 771], quote: 'scan the used list for the lowest ctrl header' },
      { src: 'EN', file: 'xio.c', lines: [698, 710], quote: '_classify_line' },
      { src: 'EN', file: 'controller.c', lines: [180, 180], quote: '_dispatch_control' },
    ],
  },
  {
    id: 'EN-FEED-LIMIT-PUSH',
    model: EN,
    summary:
      'Option feedLimit (a7489b79 has it): {"rt":{"fi":N}} sets the summary interval, 0 stops, above 60 is clamped, off to on only at quiescence (106 otherwise); while a cycle runs an fs line every fi seconds and one final fs after the cycle; {"rt":null} lists fi and fs. fs and fl lines have no r and no footer.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'runtime.c', lines: [296, 298], quote: 'Feed-limit push (step 2)' },
      { src: 'EN', file: 'runtime.c', lines: [504, 527], quote: 'STAT_COMMAND_NOT_ACCEPTED' },
      { src: 'EN', file: 'runtime.c', lines: [356, 368], quote: '_fl_send_fs' },
    ],
  },
  {
    id: 'EN-FEED-LIMIT-STEP3', model: EN, status: 'verified-source',
    summary: 'Option feedLimitStep3 adds job/fg leaves; fs has v2 and seven c entries even without fg opt-in. fg is opt-in, paired to fs by e/q, reset clears it. fl gap 1 means pending input and 2 no known input; n is the last line. The model keeps coarse gap time/count only, not planner cause or boundary counters (LIM-EN-FEED-LIMIT-STEP3).',
    cites: [
      { src: 'EN3', file: 'runtime.c', lines: [189, 248], quote: 'reset clears it, a new fi window does not' },
      { src: 'EN3', file: 'runtime.c', lines: [475, 515], quote: 'same e and q' },
      { src: 'EN3', file: 'runtime.c', lines: [539, 569], quote: 'no complete input' },
      { src: 'EN3', file: 'runtime.c', lines: [652, 685], quote: 'the last line run' },
      { src: 'EN3', file: 'feedlimit.h', lines: [73, 80], quote: 'FL_C_COMMAND' },
    ],
  },
  {
    id: 'EN-GC-ECHO',
    model: EN,
    summary: 'The gc echo is dropped below jv=5 on success and on error alike: the verbosity filter runs for every error response.',
    status: 'verified-source',
    cites: [{ src: 'EN', file: 'json_parser.c', lines: [916, 930], quote: 'if (!js.echo_json_gcode_block)' }],
    bench: 'B-PROBE-1',
  },
  {
    id: 'EN-REPLY-OVERFLOW',
    model: EN,
    summary: 'A reply too big for the 512-byte output buffer loses its body: {"r":{},..} with its tid and footer, OK replaced by 13. The command has already run.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'json_parser.c', lines: [973, 979], quote: '(status == STAT_OK) ? STAT_BUFFER_FULL : status' },
      { src: 'EN', file: 'controller.h', lines: [32, 32], quote: 'OUTPUT_BUFFER_LEN 512' },
    ],
    bench: 'B-PROBE-1',
  },
  {
    id: 'EN-FOOTER',
    model: EN,
    summary: 'Footer [3,status,free line headers] in line mode; [2,status,bytes read since the previous reply] in character mode (E164).',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'json_parser.c', lines: [961, 966], quote: '"3,%d,%d"' },
      { src: 'EN', file: 'controller.c', lines: [281, 288], quote: 'cs.linelen += size' },
    ],
    // The free-header count the model reports for one line at a time (10: the line PROCESSING plus a
    // FILLING buffer allocated by readline step 3) is read from xio.c, not yet seen on a board.
    bench: 'B-PROBE-1',
    issues: ['E164'],
  },
  {
    id: 'EN-BANNER',
    model: EN,
    summary: 'Boot prints bare {"sr":{fv,fb,hp,hv,id,msg}} banners with no footer, always strict JSON; the last says SYSTEM READY.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'report.c', lines: [70, 83], quote: 'nv_reset_nv_list("sr")' },
      { src: 'EN', file: 'controller.c', lines: [213, 217], quote: 'rpt_print_system_ready_message' },
    ],
    bench: 'B-PROBE-1',
  },
  {
    id: 'EN-TID',
    model: EN,
    summary: 'A top-level unsigned "tid" is echoed at the top level of the response, on errors too.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'json_parser.c', lines: [107, 157], quote: '_scan_tid' },
      { src: 'EN', file: 'json_parser.c', lines: [947, 957], quote: 'a peer of r{} and f[]' },
    ],
    issues: ['E049'],
  },
  {
    id: 'EN-JSON-PAIRS',
    model: EN,
    summary: 'Every pair of a multi-pair JSON line executes, in order, until the first error.',
    status: 'verified-source',
    cites: [{ src: 'EN', file: 'json_parser.c', lines: [305, 344], quote: 'one executable NV at a time' }],
  },
  // ------------------------------------------------------------------ edge-next: planner
  {
    id: 'EN-PLANNER',
    model: EN,
    summary: 'Planner pool of 32; a new line is read only with 12 free buffers (headroom, E088). Every block frees its buffer and ends the cycle when the planner empties.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'planner.h', lines: [83, 84], quote: 'PLANNER_BUFFER_HEADROOM 12' },
      { src: 'EN', file: 'controller.c', lines: [620, 626], quote: 'PLANNER_BUFFER_HEADROOM' },
      { src: 'EN', file: 'planner.c', lines: [252, 259], quote: 'cm_cycle_end();' },
    ],
    bench: 'B-QR-1',
    issues: ['E088'],
  },
  {
    id: 'EN-STARTUP-DELAY',
    model: EN,
    summary: 'The first move into an empty, idle planner waits 50 ms (or until a second block is queued); a ! during that delay holds at once.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'planner.c', lines: [78, 78], quote: 'PLANNER_STARTUP_MS 50' },
      { src: 'EN', file: 'planner.c', lines: [456, 472], quote: 'mp_hold_startup' },
      { src: 'EN', file: 'planner.c', lines: [497, 514], quote: 'startup_pending = true' },
    ],
  },
  {
    id: 'EN-STAT',
    model: EN,
    summary: 'stat: machine states 0..4 report as themselves; a cycle reports 5 (run, also with motion stopped) or 6 (hold); 12 SHUTDOWN, 13 PANIC.',
    status: 'verified-source',
    cites: [{ src: 'EN', file: 'canonical_machine.c', lines: [184, 220], quote: 'cm_get_combined_state' }],
  },
  // ------------------------------------------------------------------ edge-next: realtime bytes
  {
    id: 'EN-RT-TRAP',
    model: EN,
    summary: 'The RX ISR traps ^X, !, ^D and ENQ anywhere and % and ~ only at a line boundary, before the ring-full test.',
    status: 'verified-source',
    cites: [{ src: 'EN', file: 'xio/xio_usb.c', lines: [205, 234], quote: 'trap async commands' }],
    issues: ['E021', 'E146'],
  },
  {
    id: 'EN-RT-RESET',
    model: EN,
    summary: '^X calls hw_hard_reset() from the ISR: interrupts off, watchdog reset after ~15 ms; a stalled main loop cannot defer it.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'xio/xio_usb.c', lines: [206, 209], quote: 'hw_hard_reset();' },
      { src: 'EN', file: 'hardware.c', lines: [155, 162], quote: 'WDTO_15MS' },
    ],
  },
  {
    id: 'EN-RT-FEEDHOLD',
    model: EN,
    summary: '! is honoured while moving (motion_state != STOP). Before 450.02, with no motion or during a dwell that no move started, it changes nothing; from 450.02 a running dwell holds at once, its timer keeps running, and its end does not end the hold.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'canonical_machine.c', lines: [1869, 1900], quote: 'cm.motion_state != MOTION_STOP' },
      { src: 'EN', file: 'plan_exec.c', lines: [77, 81], quote: 'BLOCK_TYPE_ALINE' },
    ],
    bench: 'B-FH-1',
  },
  {
    id: 'EN-RT-FLUSH',
    model: EN,
    summary: '% is honoured only at a line boundary and only while a hold or an alarm flush exists (otherwise ignored, not latched); it then drops the host input received before it and keeps what follows.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'xio/xio_usb.c', lines: [218, 226], quote: '!rx_in_line && c == CHAR_QUEUE_FLUSH' },
      { src: 'EN', file: 'canonical_machine.c', lines: [1909, 1924], quote: "don't honor request unless you are in a feedhold" },
      { src: 'EN', file: 'xio/xio_usb.c', lines: [370, 402], quote: "drop what arrived before a host '%'" },
    ],
    bench: 'B-QR-1',
    issues: ['E146'],
  },
  {
    id: 'EN-RT-PERCENT-MIDLINE',
    model: EN,
    summary: 'A % inside a line reaches the G-code parser, which keeps it and fails the line as malformed (101); nothing on the line runs.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'gcode_parser.c', lines: [152, 158], quote: "a '%' alone on the line is the program delimiter" },
      { src: 'EN', file: 'gcode_parser.c', lines: [220, 223], quote: 'STAT_INVALID_OR_MALFORMED_COMMAND' },
    ],
    issues: ['E161'],
  },
  {
    id: 'EN-RT-KILL',
    model: EN,
    summary: '^D raises ALARM 207 from the main loop: feedhold (or immediate hold if idle), planner flush, spindle and coolant off immediately.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'xio/xio_usb.c', lines: [214, 217], quote: 'cm_request_job_kill' },
      { src: 'EN', file: 'canonical_machine.c', lines: [1995, 2005], quote: 'STAT_KILL_JOB' },
      { src: 'EN', file: 'canonical_machine.c', lines: [880, 881], quote: 'spindle_reset();' },
    ],
    bench: 'B-KILL-1',
    issues: ['E096', 'E019'],
  },
  {
    id: 'EN-RT-ENQ',
    model: EN,
    summary: 'ENQ (0x05) is trapped and answered {"ack":true} from the main loop, ahead of the planner gates.',
    status: 'verified-source',
    cites: [
      { src: 'EN', file: 'xio/xio_usb.c', lines: [231, 234], quote: 'controller_request_enquiry' },
      { src: 'EN', file: 'controller.c', lines: [542, 548], quote: 'ack' },
    ],
    bench: 'B-ENQ-1',
    issues: ['E052'],
  },
]);
