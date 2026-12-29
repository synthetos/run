# Run pendant v1

One PC and one phone share a watch-only link. Each binary WebSocket message holds one record up to 2048 bytes. Byte literals are hex, quoted labels are ASCII and `||` means concatenation. Use SHA-256 throughout for hashing, HMAC and HKDF.

## Admission

Generate a fresh random 32-byte K for each pairing. Transfer it as unpadded base64url only in the QR URL fragment. Strip the fragment immediately. Never log or persist K.

- J = HMAC(K, "join")
- H = SHA256(J)
- room = first 16 bytes of SHA256("run-pendant room" || H)

Upgrade at the same origin on `/api/pendant/<room>/<side>`. Use unpadded base64url for room and tokens. Offer `run-pendant.v1` followed by H for side `pc` or J for side `phone`. Require the server to select the first protocol. Wait for the relay JSON field `relay` to equal `peer-joined` on PC or `joined` on phone. The PC may also receive `join-refused` about another attempt. Relay text never authenticates a peer or extends liveness.

## Handshake

Generate independent ephemeral P-256 key pairs. P and F are the PC and phone public keys, each encoded as 04 followed by 32-byte big-endian x and y. Reject malformed or invalid points. T = 01 || P || F.

| Sender | Record | Bytes |
|---|---|---:|
| PC | 01 01 \|\| P | 67 |
| Phone | 01 02 \|\| F \|\| HMAC(K, "phone" \|\| T) | 99 |
| PC | 01 03 \|\| HMAC(K, "pc" \|\| T) | 34 |

Verify the peer MAC before accepting keys. For each sender derive a 32-byte AES key with HKDF using the 32-byte big-endian ECDH shared x as input, HMAC(K, "salt" || T) as salt and the sender label "pc" or "phone" as info. Release K and private keys after the exchange.

## Sealed records

Header = 01 04 || u32be(counter). Send header || AES-256-GCM ciphertext || 16-byte tag. Authenticate the six-byte header as additional data. IV = eight zero bytes || u32be(counter). Each sender starts at zero and advances by one. Require the exact next counter. Retire before using ffffffff. Check the version before interpreting the record layout. Wrong version, invalid record, gap, replay, authentication failure or exhaustion ends the link.

Decode UTF-8 strictly. Each payload is one JSON object with exactly the listed fields in any order. Each direction starts with a tick.

| Kind | Sender | Other required fields |
|---|---|---|
| `tick` | Both | None |
| `log` | PC | `line` string, render as text |
| `status` | PC | `state` below, `position` three finite XYZ numbers in mm or null, `progress` a number from 0 through 100 or null |

The field `kind` is the lowercase string in the first column. Allowed states are `initializing`, `idle`, `programStop`, `end`, `running`, `held`, `probing`, `homing`, `jogging`, `softAlarm`, `alarm`, `shutdown`, `panic`, `interlock`, `unknown`, `disconnected` and `stale`.

## Timing and load

Allow 120 seconds for admission and 10 seconds from join for key confirmation. The phone sends the first tick after verifying the PC finish, then every 500 ms once ready. The PC answers each authenticated tick immediately. Each side requires a peer tick before readiness. Only a verified tick restarts the four-second silence deadline. This allows several missed one-second timer checks. [Chrome documents one-second background batching and intensive throttling up to minute intervals](https://developer.chrome.com/blog/timer-throttling-in-chrome-88). Longer suspensions can still disconnect. On close discard queued data and pair again with a fresh K.

The PC budgets 20 watch records/s with an eight-record burst. Up to 12 logs wait FIFO. A new log beyond capacity or an invalid or oversized send returns false. New status replaces pending status in its existing slot, so at most 12 queued logs precede it. This takes at most 13 tokens (650 ms at steady refill, excluding scheduling, encryption and transport delays). The PC separately limits replies to eight/s with a burst of 16 and closes on excess. Both allowances fit below the relay's 50/s and burst of 100.

Ticks detect silence only. Before any controls, bound freshness with challenge and echo, require a PC-confirmed matching code and use a different K for each additional viewer.

## Interoperability

[JSON fixture](../../apps/web/test/fixtures/pendant-v1.json) uses public test scalars 1 and 2. Compare the three handshake records, both first ticks and the PC status at counter 1. Use the exact plaintext strings for byte comparison. Each entry in `rejectPcFirstHex` starts a fresh negative test at counter zero, respectively changing the tag, counter and version.
