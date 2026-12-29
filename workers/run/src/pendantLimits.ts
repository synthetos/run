/**
 * The phone pendant relay's limits (design study slice 1a). The relay carries sealed frames it cannot read, so it can
 * bound only their size, how long a room lives, and how often one edge address opens sockets.
 *
 * Limits, and what each one does not bound:
 * - Liveness is the two ends' business, not the relay's. design.md put a 1.5 s tick watchdog in 1a; it stays at the
 *   ends instead (owner spec: the PC machine worker owns the watchdog), because a relay timer cannot stop a machine
 *   and the relay cannot read the ticks. The relay ends a room only when a side leaves, on a protocol fault, at the
 *   join deadline (JOIN_WINDOW_MS) or at the paired lifetime (PAIRED_LIFETIME_MS).
 * - Rooms per edge address: openings are counted per keyed hash of the IPv4 address or IPv6 /64 and per side,
 *   PENDANT_OPEN_LIMIT per PENDANT_WINDOW_SECONDS, and for IPv6 also per /48 at PENDANT_NETWORK_FACTOR (4) times that
 *   (rateAddress.ts); past any limit nothing is written. An unjoined room lives 120 s, so one address holds at most
 *   30 unjoined rooms at once (one /48: 120); a paired room lives up to 12 h, so at most 30 × 72 = 2160 paired rooms
 *   (one /48: 8640), and only with three or more run.connect accounts (below). Addresses behind one NAT share a count.
 * - Rooms per PC account: PENDANT_ACCOUNT_OPEN_LIMIT PC openings per window, keyed by a keyed hash of the account
 *   id, counted after the session check: at most 10 unjoined and 10 × 72 = 720 paired rooms per account.
 * - Traffic: frames are at most MAX_FRAME_BYTES, and each socket sends at most FRAMES_PER_SECOND (burst FRAME_BURST):
 *   a paired room carries at most 100 frames, 200 KB, a second.
 * - Worst-case spending per run.connect account, every room flooding at the ceiling for its whole 12 h (Cloudflare
 *   prices of 2026-12: $0.15 per million requests, incoming WebSocket messages billed 20:1; $12.50 per million
 *   GB-s, 128 MB per object, and a busy room never hibernates): 720 rooms × 5 billed requests a second × 43,200 s
 *   = 156 M requests, about $23; 720 × 0.128 GB × 43,200 s = 4.0 M GB-s, about $50; about $73 per account per
 *   12 h. One address with three or more accounts: about three times that. The accounts are owner-granted; the
 *   numbers are a ceiling, not a budget, and a spending alert on the account is the backstop.
 * - Phone openings need no account. One whose join value does not belong to the room id is refused by the Worker
 *   and reaches no room (pendantRoute.ts). An invented pair (a value and the room id it computes to) does reach a
 *   fresh, empty room: one Durable Object request, no storage read, refused 403. Those are bounded only by the
 *   per-address counts: 30 per /64 (120 per /48) per side per 10 min, each a short request, never a held room.
 * - A room id opens once (the `used` mark, pendantRoom.ts): one storage write per PC opening, kept for good.
 * - When the counter store fails (countRate throws), the route throws before forwarding; the Worker entry answers
 *   500 `internal_error` with no detail (index.ts). Nothing reaches a room.
 * - Not bounded here, and left to the PC-page slice: a shared address's count (F7) and a session that ends while
 *   paired (F8). pendantRoute.ts says what that slice must do.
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

/**
 * Frames each socket may send: FRAMES_PER_SECOND sustained, FRAME_BURST at once. A 100 ms heartbeat (10 a second)
 * plus steady console and progress lines fit with room to spare. More ends the room (CLOSE.tooFast). The allowance
 * lives in memory, so a room evicted while idle starts again with a full burst.
 */
export const FRAMES_PER_SECOND = 50;
export const FRAME_BURST = 100;

/** Socket openings per edge address (IPv4, or IPv6 /64) and side per window, before 429. */
export const PENDANT_OPEN_LIMIT = 30;
/**
 * An IPv6 /48 allows this many times PENDANT_OPEN_LIMIT openings per side per window (rateAddress.ts). Smaller than
 * sign-in's factor (16): each opening can hold a Durable Object, so rotation across /64s is held tighter here.
 */
export const PENDANT_NETWORK_FACTOR = 4;
/** PC openings per account per window, before 429; counted after the session check. */
export const PENDANT_ACCOUNT_OPEN_LIMIT = 10;
export const PENDANT_WINDOW_SECONDS = 600;
