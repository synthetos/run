/**
 * The phone pendant relay's limits (design study slice 1a). The relay carries sealed frames it cannot read, so it can
 * bound only their size, how long a room lives, and how often one edge address opens sockets.
 *
 * Limits, and what each one does not bound:
 * - Liveness is the two ends' business, not the relay's. design.md put a 1.5 s tick watchdog in 1a; it stays at the
 *   ends instead (owner spec: the PC machine worker owns the watchdog), because a relay timer cannot stop a machine
 *   and the relay cannot read the ticks. The relay ends a room only when a side leaves, on a protocol fault, at the
 *   join deadline (JOIN_WINDOW_MS) or at the paired lifetime (PAIRED_LIFETIME_MS).
 * - Rooms per edge address: openings are counted per keyed hash of the address and per side, PENDANT_OPEN_LIMIT per
 *   PENDANT_WINDOW_SECONDS. An unjoined room lives 120 s, so one address holds at most 30 unjoined rooms at once;
 *   a paired room lives up to 12 h, so at most 30 × 72 = 2160 paired rooms. Addresses behind one NAT share a count.
 * - Rooms per PC account: nothing beyond the address count and the PC side needing a run.connect session. A cap per
 *   account needs a counter keyed on the account; that belongs with the slice that adds the PC page.
 * - Traffic: frames are bounded in size (MAX_FRAME_BYTES), not in rate. Spending has no ceiling in code: Cloudflare
 *   bills each request and, at 20:1, each incoming WebSocket message; an idle hibernated room is not billed for
 *   duration. A rate or spending cap is not part of 1a.
 * - When the counter store fails (countLogin throws), the route throws before forwarding; the Worker entry answers
 *   500 `internal_error` with no detail (index.ts). Nothing reaches a room.
 */

/**
 * The largest frame the relay passes on, in bytes. A larger one ends the room. Status, progress and console lines are
 * steady small frames; anything bigger (a G-code file for the phone's toolpath view) is the sender's to chunk.
 */
export const MAX_FRAME_BYTES = 2048;

/**
 * How many phones may ever join one room: the join rule, in this one place. One for now. More watchers later (the
 * owner's spec, one of them holding manual control) also need per-phone addressing of the PC's frames and a room that
 * outlives a watcher leaving (pendantRoom.ts says where).
 */
export const MAX_PHONE_JOINS = 1;

/** How long a room waits for its one phone after the PC opened it: the QR code's lifetime. */
export const JOIN_WINDOW_MS = 120_000;

/** The longest a paired room lives, counted from the join, whatever its traffic. Then both sides are closed. */
export const PAIRED_LIFETIME_MS = 12 * 60 * 60 * 1000;

/** Socket openings per edge address and side (PC or phone) per window, before 429. */
export const PENDANT_OPEN_LIMIT = 30;
export const PENDANT_WINDOW_SECONDS = 600;
