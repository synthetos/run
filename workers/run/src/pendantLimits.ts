/**
 * The phone pendant relay's limits (design study slice 1a). The relay carries sealed frames it cannot read, so it can
 * bound only their size, the time a room waits for its phone, and how often one edge address opens sockets.
 */

/** The largest frame the relay passes on, in bytes. A larger one ends the room. */
export const MAX_FRAME_BYTES = 2048;

/** How long a room waits for its one phone after the PC opened it: the QR code's lifetime. */
export const JOIN_WINDOW_MS = 120_000;

/** Socket openings per edge address and side (PC or phone) per window, before 429. */
export const PENDANT_OPEN_LIMIT = 30;
export const PENDANT_WINDOW_SECONDS = 600;
