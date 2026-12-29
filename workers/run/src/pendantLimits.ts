/**
 * The phone pendant relay's limits (design study slice 1a). The relay carries sealed frames it cannot read, so it can
 * bound only their size, the time a room waits for its phone, and how often one edge address opens sockets.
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

/** Socket openings per edge address and side (PC or phone) per window, before 429. */
export const PENDANT_OPEN_LIMIT = 30;
export const PENDANT_WINDOW_SECONDS = 600;
