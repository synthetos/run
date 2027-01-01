# Run pendant wire v2 records

Generated from `tools/gates/src/pendant/schema.json`. Regenerate with `node tools/gates/src/pendant/gen.ts`.

Each record starts with the version byte 2 and one unsigned ID byte. Offsets include both bytes.
Use little-endian integers. A u64 is two unsigned u32 limbs, low first. Signed values use two’s complement.
Time is in ms or s. Distances use µm (um) and feed uses µm/min (umPerMin). Progress uses basis points.
A bytes32 field contains exactly 32 octets. A tail has n bytes, counted by the preceding u16. UTF-8 must be valid
without a leading BOM. Reject C0/C1 controls except in JobInfo, where checkState blanks the name instead.
JobInfo also blanks path separators, U+200E/F, U+2028–202E and U+2066–2069. Never use it to target Stop.
The ascii-sdp alphabet permits printable ASCII, CR and LF.
Reject wrong versions, senders, lengths, unlisted IDs, unknown enum values, reserved bits and out-of-range fields.
Record validation is separate from session authorization, sequencing and motion limits. Toolpath IDs remain reserved.

## Field rules

- StopKind requires negotiated feature bit 5 (32). Send it immediately before Status in the same report.
  Match statusSeq even before the first move (Idle, jobRun 0). Kind 1 with tool 0 means a confirmed
  program stop. Kind 2 carries the tool number for a confirmed tool change (0 = no number). Missing, unknown or mismatched
  detail leaves Paused or Idle unchanged. Never reuse it for another report or infer permission to resume.
- Stop target is zero for Pause and StopMotion, a positive gesture for JogRelease, otherwise jobRun or zero.
- StopAck phase codes are identifiers. Late completion can change NotWritten (4) to Written (2).
- Disarm names the Arm command. CmdQuery refers to an existing command ID space.
- Status valid bits 0–8 cover (x, y, z, posAge, trust), feed, override, (jobRun, progress), gesture, outputs, homed, revision and probe.
- Read trust only with valid bit 0 set. Otherwise the required zero does not mean Live.
  Clear groups must contain only zeros. After unpacking, use the newest preceding MachineInfo by seq, including in this frame.
  Missing info, machine mismatch or nonzero absent coordinates mean Waiting. Ignore that Status entirely and keep the session.
- MachineInfo axes bits 3, 4, 5 are reserved for A, B, C, in that order; v1 senders set them to 0.
- MachineInfo spindleControl bits 0–2 mean on/off, direction and speed. Nonzero requires a device and bit 0.
  Coolant bits 0–2 mean flood, mist and air. Zero means none. Bit 7 alone means unknown.
- Axis bits 0–2 mean X, Y, Z. Status links bits 0–1 mean direct, relay. Output bits 0–3 mean spindle CW, spindle CCW, flood, mist.
- Grants caps bits 0–9 mean Watch, Pause, StopJob, OutputsOff, Hold, Step, Wheel, Zero, Override and Resume.
- WheelStep codes 1–3 mean 0.01, 0.1 and 1 mm. Wheel counts wrap. Step wire range exceeds the grant limit of 10,000 µm.
- Signal parts are zero based with part < parts. The PC offers and the pendant answers. End is empty.
  A candidate occupies one part of at most 512 bytes without CR or LF. Reassembly limits are 4,096 bytes per description
  and 20 candidates per direction per negotiation. The assembler checks totals across records.

## Enumerations

| Name | Code and meaning |
| --- | --- |
| SpindleKind | 0 Unknown, 1 None, 2 Spindle, 3 Laser, 4 Plasma |
| Answer | 1 Yes, 2 No |
| CloseReason | 1 Normal, 2 Removed, 3 Replaced, 4 ProtocolError, 5 Expired, 6 Lifetime, 7 PcClosing, 8 CheckFailed |
| SignalKind | 1 Offer, 2 Answer, 3 Candidate, 4 End |
| JogDir | 1 XPlus, 2 XMinus, 3 YPlus, 4 YMinus, 5 XPlusYPlus, 6 XPlusYMinus, 7 XMinusYPlus, 8 XMinusYMinus, 9 ZPlus, 10 ZMinus |
| Axis | 0 X, 1 Y, 2 Z |
| WheelStep | 1 Fine, 2 Medium, 3 Coarse |
| OverrideKind | 1 Feed |
| EventCode | 1 Disarmed, 2 PcTookControl, 3 AlarmRaised, 4 JobStarted, 5 JobPaused, 6 JobEnded, 7 StopNotConfirmed, 8 DirectUp, 9 DirectDown, 10 HoldRefused, 11 GestureEnded, 12 PcReloaded |
| Units | 1 Mm, 2 In |
| StopAction | 1 Pause, 2 StopMotion, 3 JogRelease, 4 StopJob, 5 SpindleOff, 6 CoolantOff |
| StopPhase | 1 Received, 2 Written, 3 Done, 4 NotWritten, 5 AlreadyOver, 6 Expired |
| StopApplied | 0 Pending, 1 AsAsked, 2 AsPause |
| CmdOutcome | 1 Applied, 2 Refused, 3 Expired, 4 NotReceived, 5 Pending, 6 Unknown |
| DisarmReason | 1 User, 2 Hidden, 3 Rotated, 4 Other |
| MachineState | 0 Disconnected, 1 Connecting, 2 Idle, 3 Running, 4 Held, 5 Jogging, 6 Homing, 7 Probing, 8 Stopping, 9 Alarm, 10 Fault, 11 Unknown, 12 ControlledElsewhere |
| Trust | 0 Live, 1 Lagging, 2 Stale, 3 Waiting |
| GateState | 0 Off, 1 Watch, 2 Armed, 3 Hold, 4 Move, 5 Stopping |
| Reason | 0 None, 1 NotArmed, 2 NotGranted, 3 Stale, 4 Busy, 5 WrongMachine, 6 Revision, 7 OutOfOrder, 8 PcRefused, 9 AnotherPendant, 10 LinkSlow, 11 DirectPathNeeded, 12 ClientKind, 13 PcControl, 14 Alarm, 15 Lost, 16 ControlledElsewhere, 17 JerkUnknown, 18 OverLimit, 19 NeedsPc, 20 SettingsChanged, 21 Throttled, 22 WrongJob, 23 StartTooLate, 24 Disarmed |

## Pendant to PC

### 1 · Keep · state / keep · 16 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | probe | u16 | seq | 0…65535 | — | — |
| 4 | tickSeq | u32 | seq | 0…4294967295 | — | — |
| 8 | challenge | u64 | token | 0…18446744073709551615 | — | — |

### 2 · Hold · state / gesture · 29 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | probe | u16 | seq | 0…65535 | — | — |
| 4 | tickSeq | u32 | seq | 1…4294967295 | — | — |
| 8 | challenge | u64 | token | 0…18446744073709551615 | — | — |
| 16 | machine | u32 | machine | 0…4294967295 | — | — |
| 20 | gesture | u32 | seq | 1…4294967295 | — | — |
| 24 | dir | u8 | code | 1…10 | JogDir | — |
| 25 | feed | u32 | umPerMin | 1000…5000000 | — | — |

### 3 · Wheel · state / gesture · 30 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | probe | u16 | seq | 0…65535 | — | — |
| 4 | tickSeq | u32 | seq | 1…4294967295 | — | — |
| 8 | challenge | u64 | token | 0…18446744073709551615 | — | — |
| 16 | machine | u32 | machine | 0…4294967295 | — | — |
| 20 | gesture | u32 | seq | 1…4294967295 | — | — |
| 24 | count | u32 | detents | 0…4294967295 | — | — |
| 28 | axis | u8 | code | 0…2 | Axis | — |
| 29 | step | u8 | code | 1…3 | WheelStep | — |

### 4 · Stop · stop / stop · 15 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | opId | u32 | seq | 1…4294967295 | — | — |
| 6 | action | u8 | code | 1…6 | StopAction | — |
| 7 | target | u32 | target | 0…4294967295 | — | — |
| 11 | machine | u32 | machine | 0…4294967295 | — | — |

### 5 · Override · state / override · 25 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | seq | u32 | seq | 1…4294967295 | — | — |
| 6 | tickSeq | u32 | seq | 1…4294967295 | — | — |
| 10 | challenge | u64 | token | 0…18446744073709551615 | — | — |
| 18 | machine | u32 | machine | 0…4294967295 | — | — |
| 22 | which | u8 | code | 1…1 | OverrideKind | — |
| 23 | percent | u16 | percent | 10…150 | — | — |

### 6 · CmdQuery · command / receipt · 6 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | cmdId | u32 | seq | 1…4294967295 | — | — |

### 16 · Arm · command / command · 26 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | cmdId | u32 | seq | 1…4294967295 | — | — |
| 6 | tickSeq | u32 | seq | 1…4294967295 | — | — |
| 10 | challenge | u64 | token | 0…18446744073709551615 | — | — |
| 18 | machine | u32 | machine | 0…4294967295 | — | — |
| 22 | grantGen | u32 | seq | 1…4294967295 | — | — |

### 17 · Disarm · stop / disarm · 7 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | armId | u32 | seq | 1…4294967295 | — | — |
| 6 | reason | u8 | code | 1…4 | DisarmReason | — |

### 18 · Step · command / command · 31 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | cmdId | u32 | seq | 1…4294967295 | — | — |
| 6 | tickSeq | u32 | seq | 1…4294967295 | — | — |
| 10 | challenge | u64 | token | 0…18446744073709551615 | — | — |
| 18 | machine | u32 | machine | 0…4294967295 | — | — |
| 22 | dir | u8 | code | 1…10 | JogDir | — |
| 23 | distance | u32 | um | 1…102000 | — | — |
| 27 | feed | u32 | umPerMin | 1000…5000000 | — | — |

### 19 · SetZero · command / command · 27 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | cmdId | u32 | seq | 1…4294967295 | — | — |
| 6 | tickSeq | u32 | seq | 1…4294967295 | — | — |
| 10 | challenge | u64 | token | 0…18446744073709551615 | — | — |
| 18 | machine | u32 | machine | 0…4294967295 | — | — |
| 22 | revision | u32 | seq | 0…4294967295 | — | — |
| 26 | axes | u8 | bits | 1…7 | — | 0xf8 |

### 21 · Resume · command / command · 26 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | cmdId | u32 | seq | 1…4294967295 | — | — |
| 6 | tickSeq | u32 | seq | 1…4294967295 | — | — |
| 10 | challenge | u64 | token | 0…18446744073709551615 | — | — |
| 18 | machine | u32 | machine | 0…4294967295 | — | — |
| 22 | jobRun | u32 | job | 1…4294967295 | — | — |

### 32 · SasReveal · session / session · 34 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | nonce | bytes32 | bytes | 32…32 | — | — |

### 33 · PendantPairConfirm · session / session · 3 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | answer | u8 | code | 1…2 | Answer | — |

### 34 · PairStoredAck · session / session · 3 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | ok | u8 | code | 1…1 | — | — |

### 35 · Hello · session / session · 4 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | probe | u16 | seq | 0…65535 | — | — |

### 36 · PendantClose · session / session · 3 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | reason | u8 | code | 1…8 | CloseReason | — |

### 37 · PendantSignal · session / signal · 9 + n bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | negotiation | u16 | seq | 1…65535 | — | — |
| 4 | kind | u8 | code | 1…4 | SignalKind | — |
| 5 | part | u8 | index | 0…2 | — | — |
| 6 | parts | u8 | count | 1…3 | — | — |
| 7 | length | u16 | bytes | 0…1800 | — | — |
| 9 | text | tail | ascii-sdp | 0…1800 | — | — |

## PC to pendant

### 64 · Tick · state / tick · 16 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | tickSeq | u32 | seq | 1…4294967295 | — | — |
| 6 | challenge | u64 | token | 0…18446744073709551615 | — | — |
| 14 | probe | u16 | seq | 0…65535 | — | — |

### 65 · Status · state / status · 54 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | seq | u32 | seq | 1…4294967295 | — | — |
| 6 | probe | u16 | seq | 0…65535 | — | — |
| 8 | revision | u32 | seq | 0…4294967295 | — | — |
| 12 | machine | u32 | machine | 0…4294967295 | — | — |
| 16 | state | u8 | code | 0…12 | MachineState | — |
| 17 | trust | u8 | code | 0…3 | Trust | — |
| 18 | posAge | u16 | ms | 0…65535 | — | — |
| 20 | links | u8 | bits | 0…255 | — | 0xfc |
| 21 | gate | u8 | code | 0…5 | GateState | — |
| 22 | valid | u16 | bits | 0…65535 | — | 0xfe00 |
| 24 | x | i32 | um | -100000000…100000000 | — | — |
| 28 | y | i32 | um | -100000000…100000000 | — | — |
| 32 | z | i32 | um | -100000000…100000000 | — | — |
| 36 | feed | u32 | umPerMin | 0…100000000 | — | — |
| 40 | override | u16 | percent | 0…150 | — | — |
| 42 | jobRun | u32 | job | 0…4294967295 | — | — |
| 46 | progress | u16 | basisPoints | 0…10000 | — | — |
| 48 | gesture | u32 | seq | 0…4294967295 | — | — |
| 52 | outputs | u8 | bits | 0…255 | — | 0xf0 |
| 53 | homed | u8 | bits | 0…255 | — | 0xf8 |

### 66 · StopAck · stop / stop · 8 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | opId | u32 | seq | 1…4294967295 | — | — |
| 6 | phase | u8 | code | 1…6 | StopPhase | — |
| 7 | applied | u8 | code | 0…2 | StopApplied | — |

### 67 · CmdResult · command / receipt · 9 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | cmdId | u32 | seq | 1…4294967295 | — | — |
| 6 | result | u8 | code | 1…6 | CmdOutcome | — |
| 7 | reason | u16 | code | 0…24 | Reason | — |

### 68 · Grants · state / grants · 33 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | gen | u32 | seq | 1…4294967295 | — | — |
| 6 | caps | u32 | bits | 0…4294967295 | — | 0xfffffc00 |
| 10 | capX | u32 | umPerMin | 0…500000 | — | — |
| 14 | capY | u32 | umPerMin | 0…500000 | — | — |
| 18 | capZ | u32 | umPerMin | 0…500000 | — | — |
| 22 | stepMax | u32 | um | 0…10000 | — | — |
| 26 | wheelSteps | u8 | bits | 0…7 | — | 0xf8 |
| 27 | holdMs | u16 | ms | 0…250 | — | — |
| 29 | maxHold | u16 | s | 0…30 | — | — |
| 31 | armIdle | u16 | s | 0…300 | — | — |

### 69 · WheelNote · state / gesture · 10 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | gesture | u32 | seq | 1…4294967295 | — | — |
| 6 | dropped | u32 | detents | 0…4294967295 | — | — |

### 70 · Event · state / event · 12 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | seq | u32 | seq | 1…4294967295 | — | — |
| 6 | code | u16 | code | 1…12 | EventCode | — |
| 8 | arg | u32 | argument | 0…4294967295 | — | — |

### 71 · MachineInfo · state / info · 46 + n bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | seq | u32 | seq | 1…4294967295 | — | — |
| 6 | machine | u32 | machine | 0…4294967295 | — | — |
| 10 | axes | u8 | bits | 0…255 | — | 0xf8 |
| 11 | limitsKnown | u8 | bits | 0…255 | — | 0xf8 |
| 12 | units | u8 | code | 1…2 | Units | — |
| 13 | lagMs | u16 | ms | 0…60000 | — | — |
| 15 | staleMs | u16 | ms | 0…60000 | — | — |
| 17 | minX | i32 | um | -100000000…100000000 | — | — |
| 21 | maxX | i32 | um | -100000000…100000000 | — | — |
| 25 | minY | i32 | um | -100000000…100000000 | — | — |
| 29 | maxY | i32 | um | -100000000…100000000 | — | — |
| 33 | minZ | i32 | um | -100000000…100000000 | — | — |
| 37 | maxZ | i32 | um | -100000000…100000000 | — | — |
| 41 | spindle | u8 | code | 0…4 | SpindleKind | — |
| 42 | spindleControl | u8 | bits | 0…255 | — | 0xf8 |
| 43 | coolant | u8 | bits | 0…255 | — | 0x78 |
| 44 | length | u16 | bytes | 0…48 | — | — |
| 46 | name | tail | utf8 | 0…48 | — | — |

### 72 · JobInfo · state / job · 17 + n bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | seq | u32 | seq | 1…4294967295 | — | — |
| 6 | machine | u32 | machine | 0…4294967295 | — | — |
| 10 | jobRun | u32 | job | 1…4294967295 | — | — |
| 14 | flags | u8 | bits | 0…255 | — | 0xfe |
| 15 | length | u16 | bytes | 0…64 | — | — |
| 17 | name | tail | utf8 | 0…64 | — | — |

### 74 · StopKind · state / status · 11 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | statusSeq | u32 | seq | 1…4294967295 | — | — |
| 6 | kind | u8 | code | 0…255 | — | — |
| 7 | tool | u32 | tool | 0…4294967295 | — | — |

### 80 · PcPairConfirm · session / session · 3 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | answer | u8 | code | 1…2 | Answer | — |

### 81 · PairStored · session / session · 4 + n bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | length | u16 | bytes | 1…48 | — | — |
| 4 | pcName | tail | utf8 | 1…48 | — | — |

### 82 · SessionConfirmed · session / session · 6 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | n | u32 | seq | 2…4294967295 | — | — |

### 83 · PcClose · session / session · 3 bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | reason | u8 | code | 1…8 | CloseReason | — |

### 84 · PcSignal · session / signal · 9 + n bytes

| Offset | Field | Type | Unit | Inclusive range | Enum | Reserved mask |
| ---: | --- | --- | --- | --- | --- | --- |
| 2 | negotiation | u16 | seq | 1…65535 | — | — |
| 4 | kind | u8 | code | 1…4 | SignalKind | — |
| 5 | part | u8 | index | 0…2 | — | — |
| 6 | parts | u8 | count | 1…3 | — | — |
| 7 | length | u16 | bytes | 0…1800 | — | — |
| 9 | text | tail | ascii-sdp | 0…1800 | — | — |
