# Computer-approved phone pairing on staging

The signed-in computer opens `/api/pendant/local/p/{room}/pc` to pair and
`/api/pendant/local/s/{room}/pc` to watch. The phone replaces the final
segment with `phone`. Offer `run-pendant.local.v2` followed by the existing
proof token. The computer still needs its session and same-origin checks.
The phone sends no Origin, Authorization or Cookie header. No fallback to
the login protocol. A stored pairing must remember its mode.

The edge binds the address to the existing join hash before opening a room.
Local room names include `local:` inside the segment used by the account
ledger, so both protocols share the computer quotas without sharing rooms.
Pairing claims and watch attempts have separate address budgets of 30 and
2,000 per ten-minute window. The budgets only apply to upgrades.

## Pairing

The phone receives `joined` and the computer receives `peer-joined` when
the first proof is accepted. The earlier of 120 seconds from opening and
60 seconds from the claim ends the room. A second valid claim sends
`scanned-twice` to the computer and ends the offer. The phone must join
only once. Neither the relay nor the computer screen receives the six
digits from the phone. The computer compares the typed number locally.
The sealed pairing transcript and both storage acknowledgments still apply.

## Watching

1. A vacant room takes one candidate. The phone receives `joined`. The
   computer receives `candidate:{id}` with a fresh opaque identifier.
2. Only three binary frames may pass before confirmation, in order. The
   phone starts the handshake, the computer responds and the phone sends
   its sealed hello. The relay cannot inspect the contents. The computer
   must verify the paired key and hello before sending `confirm:{id}`.
3. The relay charges the computer account once and sends `peer-joined`
   only to the computer. Wait for this notice before advancing the saved
   counter or sending the session acknowledgment, grants or watch data.
4. A departing or timed-out candidate frees its slot. The computer gets
   `left:{id}` and must discard that pending handshake. The ten seconds
   allowed include confirmation. A copied proof can delay a reconnect
   but cannot replace a watcher. A confirmed link keeps the original
   twelve-hour room deadline.

## Client binding

Local offers use the fragment `#L2.` plus the existing encoded 32-byte
secret. The login version uses `#2.`. Never retry one as the other.
The computer stores the pairing mode with the existing peer under its
signed-in account. Both kinds share the four places and the same lock.

Only the local second sealed pairing message can append a model after
the 40-byte payload. On Android this is Build.MODEL, 1–48 UTF-8 bytes.
An omitted or invalid name is ignored. A phone name cannot identify a
pairing or approve a connection. The computer uses the model as text
only, and keeps the expected six digits inside the worker.

A provisional viewer shares the five starts per minute and one-second
spacing with the paired phone. Bad first messages do not trigger the
five-minute login penalty here. A copied proof cannot complete the sealed
handshake or evict a watching phone, but repeated use can occupy the vacant
place or exhaust the start budget. A successful handshake advances the
counter and changes the proof. Burning it on an unconfirmed attempt would
also strand the paired phone after an interrupted connection.

Before admission the computer prefixes its binary handshake response with
the ASCII bytes of `reply:{id}:` using the identifier from `candidate:{id}`.
The relay ignores a response for a different candidate. It removes that
prefix before forwarding the response to the phone. Pairing, login rooms
and frames after admission use no prefix.
