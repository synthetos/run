# run.synthetos.com: safety case

> **D34 is superseded by D39 (owner, 2026-11-01).** run and accounts stay in the **current** Cloudflare account, locked down: a CI-only deploy token scoped to the run and accounts Workers (and their Access apps), minimal account members, a hardware-key owner login, audit-log alerts on any change not made by CI, and no local wrangler login used to deploy run or accounts. Wherever this document says "the dedicated (or separate) run account", read "the current account with the D39 lockdown". **One consequence:** service bindings now work within the account, so another Worker in the account (the site or forumbot) *could* declare a binding to `accounts`' `RunEntrypoint`. That is prevented by review and the D39 token scope, not by the platform: the CI policy must refuse any Worker config other than run's that binds `accounts`, and forumbot keeps using OIDC over HTTPS (product-neutral), not RPC.

Status: design, 2026-10-31. **This document outranks RUN_PLAN.md: where the two disagree, this one wins.**

It revises `docs/tools/SAFETY.md` (cited as `OLD-S`) for three changes in direction:
1. TinyG **edge-next** is the primary firmware.
2. The product now has **accounts and cloud storage**.
3. The user-facing **simulator is removed**.

Everything in OLD-S that is still true is kept here, either restated or cited by section. Protocol facts are in `PROTOCOL_NOTES.md` (cited `PN §n`). That file defines the tags `EN` (edge-next, pinned to 4e2ed838), `TG` (master 440.21) and `XB`.

Anything not confirmed in source or on hardware is marked **UNVERIFIED** and carries a bench task (`B-*`, PN §15) or a citation task (`CIT-1` ISO 13850 clause; `CIT-2` EU 2023/1230 application date; `CIT-3` source for "do not hot-plug steppers").

**Approach (ISO 12100 order, unchanged).**
1. Design the hazard out.
2. Guard against what remains.
3. Inform the user about what is left after that.

Warning text is never accepted in place of a design measure that would have been feasible. Synthetos owns the firmware, so "design it out in firmware" is a real option (D7 E138 fix, D8 host heartbeat, D9 spindle pause on hold). The firmware decisions in DECISIONS.md are safety decisions.

---

## 0. What changed from OLD-S, in one list

**Firmware (edge-next):**
- **Stop job on edge-next is ^D** (ALARM 207: the spindle and coolant go off immediately, also during a dwell or a hold), followed by a confirmed `{clear}`. TG keeps `! → % → M5 → M9`.
- **On edge-next, alarms already stop the spindle and inhibit outputs** (E019, E044). H7 and H16 get weaker residuals on EN. **A feedhold still leaves the spindle on** (E060 is unmerged), so W10 stays on every TinyG dialect.
- **On EN before 450.02, `!` is ignored during a dwell** (PN §8). There is a new hazard, H43, and the stop UI changes during dwells on those builds. From 450.02 Pause holds during a dwell (H43, amended 2026-11-06).

**Corrections to OLD-S:**
- **M0/M1/M60 do not pause on stock 440.21** (PN §9.2). OLD-S C14 and H23 assumed they did. Every TinyG dialect now treats program stops as a **host barrier** (H36).
- **Stock 440.21 does not soft-limit arcs** (PN §10.2). OLD-S H3 cited dead code.

**New hazards:**
- **H35:** a standalone M2/M30 clears an alarm on EN (E135).
- **H37:** reads with side effects (E138, plus `md`).
- **H44:** stock 449 misclassified as edge-next (same `fb`).

**Accounts and cloud** add H29–H34, H38–H42 and H45. They rest on these core rules (§4.10):
- the cloud never drives the machine;
- facts are never synced;
- profiles are compared, never applied automatically;
- G-code is hash-verified and loaded locally before Arm;
- a session or network loss never touches a connected machine.

**No user-facing simulator:**
- W7 (SIM band) and C2 (SIM → LIVE) are retired.
- H15 becomes "preview or library mistaken for machine state".
- The mock device exists only in the test kit and must never reach the production bundle.
- *(Amended 2026-11-09, owner, OD-25:* Play preview moves a separate, labelled preview tool along the file's moves at programmed speeds. It is not a simulator of the machine and is never offered while a job runs or the board moves; H15, T-S41 and T-S141 to T-S143.)

**Red-team round 2 (2026-10-31; full changelog and rejections in RUN_PLAN §14):**
- New ORPHANED_MOTION overlay: a hold, program pause or queue left by a previous session can only be ended, never resumed (H14).
- FAULT now ends the job with the spindle off (integrity faults at once, liveness faults after a grace period); Resume is never offered after a FAULT (§3).
- Feedhold, Stop job and Spindle off are allowed in every connected overlay by a normative rule above the allow-matrix (§4.1).
- The feedhold control is "Pause (spindle stays on)"; a hold is never called "STOPPED"; a hold timeout and an automatic ^D during dwells on EN (§4.4).
- Long moves are split so no single line exceeds the queued-motion ceiling (§4.7); a screen wake lock is held during jobs (§4.3); the UI heartbeat is visibility-aware (H17).
- Stop verification, barrier drain and live machine position use polled reads, because EN reports are filtered and `mpo` is not in the default `sr` (§4.2).
- Flash restore uses this run's local snapshot as the source and the baseline, and mains stay isolated until `spep`/`spdp` are confirmed (H47).
- New hazards: H46 (deploy, DNS or Cloudflare-account compromise), H47 (wrong or forged backup restored after a flash), H48 (job ends with the spindle on).

**Completeness and safety critic (2026-10-31, after round 2):**
- New H49: a partial line left in the controller's RX buffer by a previous sender must never be completed into a line that runs. The first line at connect is `{"sr":null}` (PN §2.3 step 0).
- ENQ is never sent before a footer revision 2/3 has been seen (TG does not trap it). The H14 "busy board" test no longer depends on ENQ; an unanswered probe leads to ORPHANED_MOTION **unclassified**, where Stop job is `!` plus "Use your E-stop".
- The advanced console (MDI) is specified as a one-line generated job: motion and spindle-on lines go through preflight, the ceiling and a confirmation naming the target (§4.1 Console row, T-S88). It ships no earlier than Phase 4.
- New HIL items: HIL-1.12 (partial-line splice), HIL-2.13 (hardwired E-stop pressed during a jog and a job), and HIL-6.5 (real loaded machine before public beta). The bench fixture has no cutter and no mass, so overrun, spindle run-down and Z-drop behaviour must be measured on a real machine before the public can drive one.
- HB numbering made consistent: HB-1..HB-13 gate W5-HB; HB-14 is added for images that carry E060.

**Phase 2, bench motion (owner, 2026-11-02; firmware facts from the edge-next maintainer at 6ec70652):**
- Motion is behind a **motion capability flag** that is on for the loopback bench server and the staging host only. Production's host never turns it on (T-S93), and production still serves `serial=()` with no serial chunk (*amended 2026-11-09, OD-29: production now grants `serial=(self)` to run.synthetos.com and admits the serial chunk, for the users accounts admits; its motion flag and the other phase switches stay off, so a production connect is read-only, Phase 1*). Settings writes stay a separate phase.
- Jog, go to zero, set work zero (`G10 L20 P1`), manual spindle (`M3`/`M4` with S, `M5`) and coolant (`M7`/`M8`/`M9`) are new. They are written through their own **motion** command kind in the session's write gate, from a closed line grammar (§4.5b, T-S94).
- A jog is fed in short pieces with a small lookahead, never more than a bounded distance and time ahead. A press-and-hold jog stops when the button is released, the window loses focus or visibility, or the page stops renewing it (H50).
- **Stop job, in a motion session, is no longer sent as Pause** (amends the Phase 1 behaviour in §4.4): `!`, then `%` once the hold is confirmed by polled reads, then `M5` and `M9`. The message is "Stopped: queue cleared, spindle and coolant off". ^D stays reserved for jobs (Phase 3). READ_ONLY sessions, and ORPHANED_MOTION on a board that is not classified, keep `!` with "Use your E-stop". On a classified board with full control, ORPHANED_MOTION uses the motion-session sequence: `!`, then `%` once the hold is confirmed by polled reads, then `M5` and `M9`.
- Resume (`~`) is offered only for a hold of motion this session sent.
- New hazards H50–H56; new W34, C24 and C25; new tests T-S89–T-S94.
- The firmware watchdog (D8 phase B) is not built: nothing here relies on it. The `{rt:null}` heartbeat (phase A) is not used.
**Settings writes (amendment 2026-11-02; the owner approved moving past read-only):**
- run writes board settings on the **bench and staging builds only**. One switch (`packages/safety/src/settingsPhase.ts`, pinned by a test) turns the new `settings` intent kind on for the staging environment, which includes the localhost bench. Production stays read-only until the owner changes that switch.
- A settings write needs an **approved board**: the machine worker now verifies the bundled, signed approved-builds manifest for its own origin (P1-03), and a READ_ONLY board is never written.
- Each write passes an **idle gate of polled reads** taken right before it, then goes out **one token at a time**. Its answer is awaited before any other line, because a persisted write stalls the board while EEPROM is written and bytes sent meanwhile are lost. The token is then **read back** and compared at the table's precision.
- Every apply takes a **mandatory backup** first. A run **stops at the first failure** and offers **revert** from that backup.
- High-risk changes need a confirmation that **names the consequence**. Communication and identity settings are never written.
- New hazards H57-H63, tests T-S95-T-S100, checklist item 42 and HIL-4.8/4.9. §4.1 (Settings write row) and §4.6 are amended.

**Phase 3, jobs (amendment 2026-11-03; the owner approved the order settings writes, motion, jobs):**
- run streams a whole G-code file on the **bench and staging builds only**. One switch (`packages/safety/src/jobsPhase.ts`, `JOBS = { staging: true, production: false }`, pinned by a test) adds the new `jobs` intent kind to the motion release there. Production stays read-only.
- The file is sanitised **again in the machine worker**, with the live board's limits, offsets and modes read for it, never the preview's offline model (§4.7). The sanitised lines never leave the worker.
- Streaming uses the board's **line mode** (`rxm` 1, footer revision 3, `f[2]` the free line slots). A line is written only while the last footer's free slots, less every job line still owed an answer, leave more than 2 slots for control lines. Job preparation reads `rxm`, writes `{"rxm":1}` only if it differs, reads it back, and streams only once the footer says revision 3. When the job ends, run puts the value it found back (§4.4a, H77).
- A **refused line** (a non-zero status) holds the job at that line: Stop job, or "Skip line and continue" behind C33 (H70; amends H9 for job lines).
- **Pause** is `!`, **Resume** is `~` and streaming goes on from where it was. **Stop job** in a job is the flush sequence (`!`, `%` once held, `M5`, `M9`), then the conditional Safe Z step in §4.4a, then W42 on verified rest. ^D stays unused in Phase 3 (the firmware maintainer's sequence).
- **M6 is a manual tool-change stop on edge-next**: the sanitiser reports it as INFO "Run stops here for a manual tool change" instead of a block; run stops feeding before it, waits for the queue to drain, turns the spindle and coolant off and shows the tool-change card (H74). C14 stays for 440.21.
- **Breakpoints** stop feeding before their line and let the queue drain; one on a line already queued cannot stop the job and says so (W41, H75). Program stops (M0, M60, M1 with optional stop) are host barriers as H36 already says.
- A **reset mid-job** is a FAULT with W40 (H72). The **job flag** (`{"rt":{"job":N}}`, feed-limit step 3) is sent only where the capability probe lists job; released 450.02 lists none. The feed-limit window (`{"rt":{"fi":N}}`) is opened for a job where `{"rt":null}` lists `fi`; its summaries are shown in observational words only (H78).
- New hazards H70-H78; new W37-W44 and C30-C36; new tests T-S108-T-S119; checklist items 46-49; HIL-3.18-HIL-3.23.

**Independent review 2026-11-03 (findings R1-R9, reviewed at 4f75f95; amendments dated 2026-11-03 below):**
- R1: go to zero and the tool-change return establish explicit absolute millimetres (`G90 G21` on its own answered line) before any `G53 G0` move, and put the modes back after (H53, H74, §4.5b, §4.4a).
- R2: a jog writes `G21` on its own answered line before its first piece (H50, §4.5b).
- R3: Start reads the board again and checks the file again before anything is sent (H73, §4.4a).
- R4: a line refused while the job is pausing or paused makes it `refused`: Skip (C33) or Stop job only (H70, §4.4a).
- R5: a poll cycle confirms a hold, flush or drain only when every one of its four reads was answered with status 0 (H56, H69, §4.2, §4.4).
- R6: the tool-change card (W37) comes only after `M5` and `M9` are each answered; a refusal or a missing answer ends the job with the E-stop advice (H74, §4.4a).
- R7: a job answer carrying the firmware's `gc`/`n` echo is that line's answer (§4.4a).
- R8: the write gate's GET cap no longer refuses a longer motion line (§4.5b).
- R9 (test kit, not the machine path): the simulated link delivered host bytes through one timer per byte, which a host clock with whole-millisecond timers can reorder across writes; it delivers them through one ordered queue (`packages/testkit`).
- Regression tests: `packages/machine/test/independent-review-2026-11-03.test.ts`, `packages/testkit/test/endpoint.test.ts` (R9); status in `docs/safety/REVIEW_FINDINGS_STATUS.md`.
- Offset writes and status 13 (firmware bug hunt, 2026-11-02): back-to-back `G10 L2/L20` can be refused with status 13 (buffer full) although each reply is awaited; the cause is not known yet. Until it is, Set work zero and G54..G59 write the line again after about 0.5 s, at most 3 attempts in all, and log each refusal (§4.5b Offsets, T-S119).

**Firmware update (amendment 2026-11-03; the owner approved the browser flasher, the Firmware & Backups hub and "Trust this build on this board"):** *Amended 2026-11-09 (owner): the hub is now two Board tabs, **Firmware** (signed releases, custom builds, the firmware image backups read before each update, and the trusted custom builds) and **Backups** (settings backups: back up, import, restore).*
- run updates TinyG firmware on the **bench and staging builds only**. One switch (`packages/safety/src/flasherPhase.ts`, `FLASHER = { staging: true, production: false }`, pinned by a test) adds the `flash` intent kind there. Production stays off, and its signed release list has no entry until the owner signs one with the release key.
- The flasher speaks AVR109 block mode to TinyG's xboot (pinned as `XB`, tg-xboot 29d08013). **Chip erase (`e`) is unrepresentable** in the client's closed command set, and a frame guard in front of the port refuses it, lock bits, EEPROM writes and any page at or above the boot section (H83, H84). Pages are erase-written one by one; the stub page 0 (`jmp 0x30000`) is written first and the real page 0 last, so an interrupted flash leaves a board that stays in its bootloader (H80).
- Entry: the session's own idle gate (polled `stat`, `hold`, `vel`, `qr`), then exactly `{"boot":1}`; the session closes its link and the flasher opens **the same port** (the selector confirmed at Connect, never a new choice) in bootloader role, which needs the `BootloaderCapability` only the flasher's authorization mints.
- Order: settings backup (token by token) → raw EEPROM read and the whole application section read as the firmware image backup (stored before anything is written) → write → read-back verify → CRC → exit → reconnect → version check → compare the live settings with the backup → a **required restore** with read-back when anything differs → the **switch check** when switch or homing settings changed. Jobs, jog and settings writes stay locked by the worker until then except for the single-input write in H82.
- *Amended 2026-12-30 (unfinished updates):* A firmware copy read while an update of that board was unfinished is never written back. The worker refuses any firmware image backup or custom file whose page 0 is still the stub (`jmp 0x30000`). The parser already refuses an image with an erased page 0. A listed release is never refused. From the first page written until a Run update of that board passes its CRC, every new firmware copy of that board is marked Incomplete and cannot be put back. This holds even when the board was repaired with another tool, or the update stopped before the first page. The earlier complete copy stays available.
- A signed **firmware release list** (`firmware/releases.json`, per hardware version: build, SHA-256 and size of the `.hex`, changelog, date, recommended, minimum build) is verified like the approved-builds manifest; on staging a listed release also counts as an approved build for its hardware version. A board below the minimum is identified, viewable and backed up, and opens on the Update panel; jobs, jog and settings writes stay locked until it is updated (the old-firmware gate).
- **Custom firmware** (an unsigned `.hex` the user chooses) is allowed with C37 and W47, backups first; the board stays READ_ONLY afterwards unless the user trusts that exact image on that board (C38, W48), which is stored on this computer only and never applies to another board or image (H85, H87).
- New hazards H79-H89; new W45-W50 and C37-C38; new tests T-S120-T-S127; checklist items 50-53; HIL-5.8-HIL-5.12.

**Probe Z (amendment 2026-11-07; the owner approved a guided Z touch plate probe):**
- One owner-started, single-stage, Z-only touch plate probe (`G38.2`), on approved edge-next builds of 450.02 or later only, on the bench and staging builds only until HIL-7.1 to HIL-7.4 pass (§4.5c). Never on TG, stock 449 or READ_ONLY. `G38.x` stays blocked in jobs and the console (§4.7).
- Each probe needs a live touch test read from the probe input, and one confirmation (C39) that covers the move and the new Z zero. The zero is set only from a reported contact, with `G10 L20` corrected for the calculated stop distance.
- New hazard H90; new W51-W52 and C39; new tests T-S128-T-S132; checklist item 54; HIL-7.1-HIL-7.4.

**Live position frames (amendment 2026-11-07, G92 frame fix; from the bench 2 run of braid_500mm.gcode):**
- The bench run showed the drawn tool off its toolpath and the "Tool at" readout off the G-code by the file's own G92 offset (33.5 mm in Y). The readout was the machine position minus the work offset read before the job, which the job's G92 left stale; the drawing took the reported work position as a toolpath position, though the preview draws the file with its G92 applied.
- The **readout** is now the work position the board reports (`posx`.., in its units; @cite EN canonical_machine.c:389-407): the coordinates the G-code is written in, a G92 included. "G92 offset active" is added while the board's work position includes one, estimated from the reported positions and the last offsets read (display only). The DRO's rule "no marker rather than one in the wrong place" now means no marker without a reported X, Y and Z: a reported position is never derived, so it cannot be in the wrong frame.
- The **drawn tool** is the reported work position mapped into the toolpath's frame at the file line the board reports (`line`, which the board takes from the same block as `pos`): the work position plus the file's own offsets at that line (G92, G92.1 to G92.3, G10, G54 to G59, G43.1, M2/M30), from the preview's interpretation, kept as one entry per change (gcode `frames.ts`). Once the position is established, the toolpath is anchored at the machine position minus that point, so it sits where the board is cutting. With no started job of the open file the offset before its first line applies, and the scene key says which later line sets a G92 (the cut after it is placed from wherever the tool is then).
- Nothing is drawn from a model of where the machine should be: both come from reported positions only (H15, T-S41 and T-S68 amended). The drawing no longer falls back to the readout's numbers when the machine position is missing; it shows no tool. *(2026-11-09, OD-25:* Play preview's tool is a separate preview marker in another colour, labelled as a preview; it is never the machine's tool and is never drawn while a job runs or the board moves.)
- Residuals: a G92 queued between two moves reaches the board's runtime before the next move's line number does, so for that instant the tool can be drawn off by the change; during a G53 move the board reports machine coordinates less the tool length, so the drawing's toolpath is displaced for that move; a job's own G10 or G43.1 is reported by the hint as a G92. HIL-3.16 is to be run again on bench 2 with braid_500mm.gcode.
- Test kit: the edge-next model's position reports now use the work offset the running move was queued with, as the board does (LIM-EN-RUNTIME-OFFSET), so a G92 or M30 parsed ahead of running moves no longer shifts their reported work position in tests.
- **The job check in inches (H73, §4.7):** while its model is in G20, edge-next prints g54..g59, g92, g28 and g30 on X, Y and Z in inches (EN json_parser.c:828, config_app.c:858-871), but `ofs` and `mpo` in mm. The live start state took them as mm, so a board left in inches by an earlier job (M30 keeps the units) gave the check work offsets 25.4 times too small and a wrong tool offset. They are converted with the `unit` read at preparation, and stay unknown when it was not read. The other settings the board prints in its units (axis velocities, jerk, travel, homing, `ra`) are still read as printed: open.
- **After a job ends** (done, stopped or failed), `unit`, `coor`, `ofs`, `g92` and g54..g59 are read again once, when the board is quiet, through the allow-matrix's read intent, so the zero check before the next Start, the offsets panel and the DRO's total no longer show the offsets from before the job. *Amended 2026-12-31:* from the job's end until `ofs` is read again, the work zero counts as unknown. A press that starts motion, sets zero or switches the spindle or coolant on waits for `unit`, `coor` and `ofs`; it goes before the others, and they are read again as a whole once it is over. The first lost answer is asked for again as soon as the board is heard from; after a second one those presses are refused, and the reads are asked again at most every 5 s while the board is heard from. Stop job, Spindle off and coolant off go before the reads still waiting that nothing depends on, never before a line queued earlier.
- Tests: `packages/gcode/test/frames.test.ts`, `packages/machine/test/temporary-offset.test.ts`, `packages/machine/test/p1-07-dro.test.ts`, `packages/machine/test/press-after-job.test.ts`, `apps/web/test/livePlacement.test.ts`, `apps/web/test/p1-07-readout.test.ts`, `tools/e2e/specs/g92-frame.fake-serial.ts`.

---

## 1. Scope and intended use

**What the software is.** run.synthetos.com is a browser workspace for configuring, wiring, flashing and operating hobby and light-industrial CNC machines that use Synthetos TinyG v8 (edge-next primary, stock 440.21 fallback) and, from Phase 7, g2core controllers. Users sign in with a Synthetos account (GitHub sign-in at launch) to save projects, G-code, machine profiles, wiring diagrams and settings backups.

**Intended users.** An informed adult operator who:
- has built or owns the machine;
- has installed a hardwired emergency stop;
- has read this safety contract;
- agrees to stay present and attentive while the machine is powered.

**Intended environment.**
- Desktop Chrome or Edge, on mains power.
- *Amended 2026-12-29 (owner).* The run.synthetos.com tab is visible in its own window, and OS sleep and screen lock are off. When the browser offers installation, Safety may offer “Install Run as an app” once per browser prompt outside standalone mode. Installation is optional. It does not guarantee that the browser will keep the page alive or replace the own-window and sleep requirements.
- The computer is connected by USB to a single controller.
- A personal computer is assumed. Shared computers are handled (H33) but discouraged.

**What the software is NOT.**
- **It is not an emergency stop and not a safety function.** The on-screen Pause sends a feedhold, and Stop job ends the job with the spindle off. Both are controlled stops similar to IEC 60204-1 Category 2, sent over a channel that is not safety-rated. They may be delayed or never delivered.
- It is not certified to any ISO 13849 performance level (CIT-1, OLD-S §1).
- It is not a guard. It does not detect people or fire, and it cannot remove energy from actuators.
- **Neither the cloud service nor the account is part of any safety path.** The machine is controlled only from the browser tab that holds the serial port. Nothing on Synthetos servers can start, stop or change a machine.

**Reasonably foreseeable misuse that we design against.** OLD-S §1 still applies:
- treating the software stop or the board's reset button as an E-stop;
- running unattended, in a background tab, or with the screen locked;
- running a file without previewing it;
- pasting configuration found on the forum;
- flashing the wrong image;
- wiring 24 V sensors to 3.3 V inputs;
- using a laser on TinyG;
- having two identical boards on one PC;
- having two tabs open.

New misuse cases:
- Opening a project on a different machine from the one it was made for.
- Trusting a profile or G-code because "it is in my account".
- Signing in on a shared shop computer and leaving the account signed in.
- Loading a file shared by someone else, or found on the forum, and running it without review.
- Believing the 3D preview or the library shows what the machine is doing.
- Running a job with a phone pendant or remote page, which does not exist in v1 and must not be improvised.
- Controlling the machine through remote-desktop software (RDP, VNC, TeamViewer) from somewhere else: disconnecting the remote session can lock the console and hide or throttle the tab (H17), and the operator is not at the machine.
- Connecting from a phone or tablet operating system whose browser happens to expose Web Serial. Mobile operating systems freeze and kill background tabs aggressively, so live control is refused there in v1 whatever the API reports (RUN_PLAN §2.3).

**Regulatory note.** As in OLD-S §1. EU 2023/1230 applies from 2027-01-20 (CIT-2). It requires resistance to malicious interference, which the account hazards below address. A product version needs legal review (D25).

---

## 2. Hazard register

**Scales (unchanged):**
- Severity: S4 death, serious injury or fire; S3 minor injury; S2 machine or tool damage; S1 lost work.
- Likelihood before mitigation: L4 expected in normal use; L3 likely across the user base; L2 occasional; L1 rare.

**Verification codes:**
- U: unit or property test.
- M: model-based session test against the test kit.
- E: Playwright end-to-end test on the production build.
- H: hardware-in-the-loop checklist item (§9).
- R: review checklist item (§8).
- S: server or API integration test.

"EN" means edge-next and "TG" means stock 440.21. A row that does not name a dialect applies to both.

### H1. Host loss while the machine is moving
| Field | Content |
|---|---|
| **Cause** | Tab closed, crashed (including a renderer out-of-memory caused by a hostile file, H39) or discarded. OS sleep. USB unplugged. EMI drops the link. |
| **Why it matters** | Neither TinyG build notices that the host has gone (PN §3.1). Queued blocks keep running: up to 20 on EN and 28 on TG (PN §6.2), plus up to 250/254 bytes in the RX buffer. Chromium does not protect a background tab with an open serial port from discard (OLD-PN §3.3). |
| **Rating** | S4, L3 |
| **Mitigations** | 1. A hardwired E-stop is mandatory and acknowledged (W1, plus C1 at every LIVE session start). 2. Shallow queue: at most 180 bytes in flight on both dialects, at most 10 lines in flight on EN, and a **queued-motion ceiling** (default 5 s modelled) that pauses feeding (§4.3), enforced per line by **host-side splitting of long G0/G1/G2/G3 moves** (§4.7 step 6a), so no single line can queue more than the ceiling. 3. An overrun display: an upper bound in mm and an estimate in seconds. 4. Event-driven streaming in a dedicated worker. 5. A per-machine host-loss policy; `drain` is the only policy on TinyG (§4.3). 6. LOST state with an audible tone; the next load shows UNKNOWN. 7. Web Lock and tab-hygiene guidance. 8. **Design-out: D8, the firmware host heartbeat** (PN §14). It is not available yet, and no wording changes until HB-1..HB-13 pass on the exact image. 9. Run requests a screen wake lock at eligible Ready review, checks it at Start and manages it through the job as specified in §4.3. |
| **Amendment** | Amended 2026-12-28, owner: The hardwired E-stop remains mandatory. C1 asks for confirmation on first Connect in this browser. Returning users who have accepted it see no checklist. W1 is no longer a persistent reminder. |
| **Residual** | **Medium.** Motion after host loss is bounded but not zero. After the queue drains, the spindle stays in its last commanded state **indefinitely** on both dialects until D8 ships. That is a fire risk, stated in W3 and W5. |
| **Verification** | M: the overrun mm bound is at least the modelled motion. H: HIL-3.6 (pull USB mid-job; measure motion; record spindle state after drain). E: LOST banner and tone. |

### H2. Real-time bytes or truncation inside job data
**H2a. Real-time bytes in job data**
| Field | Content |
|---|---|
| **Cause** | TG traps `! ~ % ^X` anywhere in the stream, including inside comments, and latches `%`. EN traps `!`, ^D, ENQ and ^X anywhere. On EN, `%` and `~` act only at a line boundary (E021), and a mid-line `%` makes the line malformed (E161). |
| **Effect** | A surprise hold, resume, deletion of queued moves, job kill or hard reset. |
| **Rating** | S2–S4, L3 |
| **Mitigations** | The sanitiser (§4.7), the same on every dialect: reject any line that contains `! ~ %` or any byte < 0x20 except tab, or ≥ 0x7F (including 0x04, 0x05, 0x11, 0x13, 0x18, 0x1B); drop `%`-only lines; reject first characters `$ ? H h {`. Preview and preflight interpret exactly the bytes that will be sent. |
| **Residual** | Low. |
| **Verification** | U: T-S1, T-S2. |

**H2b. Truncated or merged line on stop.** Unchanged from OLD-S H2b:
- the Transport has no `abort()`;
- one complete line per awaited write;
- no newline is ever written after a failed write;
- on TG, a `%` is sent before anything else after a write failure;
- on EN, a write failure leads to UNKNOWN, and Stop job uses ^D (§4.4).

On EN, E162 also guarantees that a damaged line never executes (PN §7.2). Residual Low. Verification M (T-S5).

### H3. Motion outside the work envelope
| Field | Content |
|---|---|
| **Cause** | Soft limits are off by default (`sl=0`) and skipped for unhomed axes. **TG does not check arcs at all** (PN §10.2, correction). EN checks arcs on homed axes with `sl=1` (E041). Offsets can change between preview and run. |
| **Rating** | S2–S4, L3 |
| **Mitigations** | Preflight in machine coordinates, using the live WCS, G92 and tool offsets read from the board, exact arc extents and the approach move. **Host arc-extent preflight is mandatory on TG.** G10 handling is dialect data: TG blocks any L ≠ 2; EN allows L2/L20 and blocks other L values. A first feed move without F is a block. Arm is invalidated on any change to offsets, coordinate system, units or homing. Run requires homed axes; overriding needs expert mode and C10. We recommend `sl=1`. Every jog target is checked. The preview is labelled advisory (W13). |
| **Residual** | Medium on unhomed machines. Low on homed machines with `sl=1` (EN also checks arcs). |
| **Verification** | U (bounds properties), M, H (HIL-3.9: an arc past the envelope is blocked by preflight on both dialects; EN also alarms when preflight is bypassed in the test kit). |
| **As built (2026-11-08, OD-24, owner: "Block when homed, warn when not")** | Until now the mitigations above were not built: the job check had no travel test. Now: the sanitiser's model gives each moving file line a box in machine coordinates (its end points; each leg of G28/G30; G53 moves; the points where an arc's circle turns inside its sweep; with the live work offset, G92 and tool offset), and the job layer checks every box against each axis's soft limits `tn`/`tm` from the axis groups read for the job (inches converted on X, Y, Z; an axis with `tn` = `tm` is skipped and a side at or below −1 000 000 is off, as the firmware does). Done at load (shown at the check), again at Start with the board as read then, and on Resume after a Z re-zero at a tool change for the lines from the change on. **Position known**, per axis (*independent review 2026-11-08, S2:* an axis counts only when a homing cycle this connection sent named it and its `hom` read back homed, until a G28.3 sets it by hand; the board-wide `home` is not enough. *Re-review 2026-11-09, S1:* and only while the board reports `home` 1; every axis is forgotten when the board may have lost its homing within the connection: a FAULT and the reset behind it, a shutdown or panic (edge-next's cm_shutdown unhomes every axis), a read of `home` that shows 0; a read of `hom` forgets each axis it shows at 0): a move past that axis's travel is a block naming the line, the axis, the machine coordinate and the limit; Start is refused, and so is that Resume (Stop job is the way out). **Position not known** for that axis (set by hand, before this connection, not homed), or a limit or position not read on an axis the lines move (review N4: limits of an axis the file never moves are not asked about): the same finding is asked as C40 before Start, never passed silently. C40 is given for the finding it shows: the start carries that finding's text, and a different finding at either check needs a new tick (review S3). Limits are compared with the firmware's own tolerances: `tn` and `tm` within 0.00001 turn the axis off, and a limit printed in inches has half a thousandth of an inch more room (review N1). **Resume after a Z re-zero** (review M1, M2, S1): the rest of the job is checked from the values read at Start, up to the line of the tool change, and from that line on with the Z offset of the coordinate system zeroed at the change and the G92 offsets as read back after the zero; refused when that cannot be done exactly (the offset not read back, units changed, a line before the next tool change cutting or moving Z in another system, or, re-review 2026-11-09 M1, a file line before the change sets that system's offset with G10 L2 or L20, which the replay would apply over the re-zero, or a line after the change leaves another G92 shift, another tool length (G43.1, G49) or another saved offset (G10) in force than at the zero, before a cut by that zero; a Z shift that the file itself set with G92 after the change does not count while it is in force), when the re-check blocks any line, when a limit or position is not read, when a known axis leaves its travel, and when an axis not known leaves its travel and no C40 was given at Start; with C40 given, said in the job's events. At a later tool change where Z is not zeroed again, Resume makes this same check of the shift, the tool length and the saved offset with the last zero set at a tool change in each coordinate system, up to the tool change after it. A tool length or saved offset that the file sets after that later tool change belongs to the new tool and does not count; the G92 shift does. A zero that Pause interrupted, or that got no answer, is read back before it counts. When that read does not show it, Run says "Position not verified." and Resume is refused until Z is zeroed again. In a system that is not active no read can prove it, so after such an interruption Z must be zeroed again. Not modelled: the approach from wherever the tool is to the first line beyond the model's start position (the model starts at the machine position read at Start, and on Resume the whole file is replayed from it with the Start values, the re-zeroed Z offset replaced); probing; moves the sanitiser blocks for other reasons; unhomed jog targets (for switch-homed axes see §4.5b); arc extents beyond what the model's circle gives (no float32 margin beyond 0.001 mm). The "Arm is invalidated" and "Run requires homed axes ... C10" rows describe an older flow: Start re-checks instead, and C36 or C40 is asked. |

### H4. Machine state misread
| Field | Content |
|---|---|
| **Cause** | Stat numbering differs: TG 11 = SHUTDOWN, EN 11 = INTERLOCK (unused), EN 12 = SHUTDOWN, EN 13 = PANIC. Status codes differ: TG limit 204 and alarmed 203; EN limit 203 and alarmed 204, 207 = job kill. A feedhold is ignored when nothing is moving. Optimistic UI state. |
| **Rating** | S2–S4, L3 |
| **Mitigations** | **Three generated TinyG tables** (EN, TG, stock 449), never inferred from `fb` (PN §11). The UI shows only state mapped from firmware reports. STOP shows "requested" until a report confirms it. `!` is re-sent if motion resumes while the user wants a hold. A conflicting identity leads to READ_ONLY. |
| **Residual** | Low. |
| **Verification** | U: T-S4. M. |

### H5. Bad settings change how the machine moves
| Field | Content |
|---|---|
| **Cause** | Values written in G20 units. Few range checks on TG; EN adds E158, E112 and E106. Writable `hv` and `baud`. Pasted profiles. **Cloud profiles authored elsewhere** (H38, H41). New EN polarity keys `spep`, `spdp`, `prbp`. |
| **Rating** | S2–S4, L3 |
| **Mitigations** | The write pipeline (§4.6). Exact per-build schemas generated from the firmware; unknown builds are READ_ONLY. Risk classes and a forbidden list (PN §12.4). `spep`, `spdp` and `prbp` are in the polarity class and need typed C5. Profiles are bound to the device and **never applied automatically** (§4.10). Cross-build mapper. Writes invalidate facts. |
| **Residual** | Low. |
| **Verification** | U, M, H (HIL-4.x). |

### H6. Runaway or oversized jog
Unchanged from OLD-S H6, with one EN note. E157 refuses only the firmware `jog*` tokens; it does not gate G-code jogs. **run never uses `jog*` tokens.** The host rules in §4.5 are the protection. On EN, an M400 barrier confirms idle before the next jog. Residual Low. Verification: M, E, H (HIL-2.x).

*Amended 2026-11-02 (Phase 2, owner).* run still never uses the `jog*` tokens. A jog is short `G21 G91 G1` steps fed by the session with a bounded lookahead, then `G90` (and `G20` when the board was in inches) to restore the modes (§4.5b). The M400 barrier is replaced by polled idle confirmation (two consecutive polled reads with `stat` idle, `vel` 0 and `qr` = plannerBlocks): an M400 answer is deferred until the planner drains, and while it is owed no polled read can be answered, which the release and stop paths need. Continuous (press-and-hold) jog is allowed in Phase 2 and replaces "no continuous jog in v1" in §4.5; the runaway hazards are H50 and H54.

### H7. Alarm while moving
| Field | Content |
|---|---|
| **Cause** | TG: a soft alarm keeps queued moves running and limits are ignored (OLD-S H7). EN: an alarm holds, flushes, turns outputs off and inhibits them (E044, E019, PN §10.1), **but limits are still ignored during the deceleration**. |
| **Rating** | TG S4, L2. EN S3, L2. |
| **Mitigations** | **TG:** the alarm reflex, `!` then `%`, then FAULT. **EN:** stop feeding, then FAULT; sending `!` is harmless and is still done. On both: the recovery card, C13, and re-homing when the axes were un-homed (EN limit → ALARM 203 with axes un-homed). *Amended 2026-12-28, owner:* Clear alarm still requires an explicit action. It sends the existing clear intent directly without a C13 dialog. |
| **Residual** | TG Low-Medium (the reflex needs the link). EN Low. |
| **Verification** | M: T-S9 per dialect. H: HIL-3.10. |

### H8. Stale view
Unchanged (OLD-S H8):
- receive-timestamp watchdog;
- STALE blocks new commands;
- FAULT plus `!` after more than 5 s of unexpected silence while RUNNING;
- lag badge.

On EN, `line` in the default `sr` and ENQ make the watchdog more precise (§4.2). Residual Low.

### H9. A wrong or lost line executes
| Field | Content |
|---|---|
| **Cause** | Corrupted bytes, RX overrun, a firmware-rejected arc. |
| **Rating** | S2–S3, L2 |
| **Mitigations** | Host N numbers on every job line. EN: E162 means a damaged line never executes and every line gets an answer (status 13 → FAULT); E159 and E161 remove silent number changes. TG: the byte window keeps overruns from happening and the footer field 3 cross-check catches mismatches. Any non-zero footer status → FAULT. Lines are never resent automatically. |
| **Residual** | Low. On TG, splice protection depends on the host window (PN §7.2). |
| **Verification** | U, M (T-S12), H (B-N-1). |

*Amended 2026-11-03 (Phase 3, H70).* For a **job line**, a non-zero status other than one that comes with an `er` (a damaged line, E162, raises `er` 13 and ALARM 13, which latch a FAULT as before) no longer latches a FAULT: the job is held at that line (`!`, nothing more sent), the status is shown in plain words with the line (W38), and the user chooses Stop job or "Skip line and continue" (C33). The line itself did not run. Lines are still never resent automatically.

### H10. Unintended reset or bootloader entry
As OLD-S H10, with two additions:
- On EN, any SET of `boot` enters the bootloader (PN §12.3). `boot` is forbidden outside the flasher.
- ^X is ISR-level on EN.

Residual Low.

### H11. Firmware flashing
As OLD-S H11 and §4.8. The EN boot ordering leaves the spindle and coolant pins high-impedance while settings load (PN §13.1). That is a firmware statement of the float hazard, so mains isolation in C6 stays mandatory. **Mains stay isolated until the restore read-back confirms `spep`/`spdp`** (§4.8, H47). The factory default is `spep=1` (EN settings_default.h:52), and `_exec_spindle_control` drives the enable pin low for OFF when the polarity is 1 (EN spindle.c:202-203), which an active-low relay or VFD enable reads as ON. B-FL-1 and B-FL-2 are re-run on EN. Residual Low once they pass; the flasher does not ship before then.

*Amended 2026-11-03 (firmware update).* The flasher ships on the bench and staging builds behind its switch; B-FL-1 and B-FL-2 are its bench tasks before the owner turns anything on for production (HIL-5.1, HIL-5.2, HIL-5.8-HIL-5.12). Hazards H79-H89.

### H12. Malicious or compromised code drives the machine (XSS, supply chain)
| Field | Content |
|---|---|
| **Cause** | XSS on run.synthetos.com. Supply-chain compromise (polyfill.io 2024; chalk/debug and Shai-Hulud 2025). Clickjacking. **An account page, the forum or any other synthetos.com page scripting the port.** **A preview or `workers.dev` URL serving unreviewed code with its own serial grant** (H45). |
| **Rating** | S4, L1 |
| **Mitigations** | A dedicated origin, run.synthetos.com, that serves no user HTML, no forum content and no third-party script. Strict CSP with Trusted Types and `connect-src 'self'` (RUN_PLAN §6.4). `frame-ancestors 'none'`. Zero runtime dependencies in the safety path; vendored three.js. CI-only deploy from an attested artifact. **Panels are compiled in:** no runtime-loaded widgets and no raw-send API (the ChiliPeppr anti-pattern, RUN_PLAN §5.1). User strings render with `textContent` only. The session cookie is HttpOnly, so an XSS cannot steal the session, and §4.10 means a session cannot make the machine move anyway. `serial=()` on every other Synthetos origin. |
| **Residual** | Low. An XSS can still act inside the page, which is why every motion still needs a local user gesture through `safety.allowed`. |
| **Verification** | E: T-S25 (headers), T-S39 (no external origins, no raw-send). R. |

### H13. Wiring errors
As OLD-S H13. The rules engine, export watermark, meter checklist and outputs test stand. Add the EN boot float note (PN §13.1). Residual Medium: we cannot see the real wiring.

### H14. Automatic resume after reconnect, and orphaned motion from a previous session (revised, red-team round 2)
| Field | Content |
|---|---|
| **Cause** | The tab crashes or closes while the board is in a feedhold (EN stat 6), at a program pause (EN stat 3 with `hold` 6 and the spindle on, PN §8), or with blocks still queued (up to 20 on EN) and up to 10 unread lines in the RX ring. After a reconnect, `~` would resume moves the new session never sent, never preflighted and cannot see. A `qr` read on a non-empty queue would also corrupt any "empty planner" value learned at the handshake, and GETs queued behind a stalled RX backlog may get no answer, which used to be classified as a conflict (READ_ONLY, feedhold only, spindle still running). |
| **Rating** | S4, L2 |
| **Mitigations** | 1. Reconnect always lands in UNKNOWN. *Amended 2026-12-30, owner:* Only the reload case in §4.6, a board that reads home 0 and hom 0 on every configured axis, may end a previous-session check without an answer. No job state is persisted **locally or in the cloud**; a `runs` row is history only and can never be resumed. 2. **ORPHANED_MOTION overlay** (§3). It is entered when, at connect, stat ∉ {1, 4}, `hold` ≠ 0 (a readable token on EN, config_app.c:154; on TG only stat and `vel` are used, because `hold` on 440.21 is UNVERIFIED), `vel` ≠ 0, or `qr` is below the dialect's bench-verified empty value. **(Amended 2026-11-02, bench 1 false positive.)** On EN, stat 3 with `hold` 0, `vel` 0 and `qr` at the empty value also counts as resting: every cycle that ends without M2/M30 finalizes to PROGRAM_STOP (EN canonical_machine.c `cm_cycle_end`, also after `{clear}`), so an idle board after another program's moves reads stat 3, while a program pause (M0/M1/M60) on EN reads stat 3 **with `hold` 6** (EN canonical_machine.c `_exec_program_stop`) and stays ORPHANED_MOTION. On TG stat 3 is still not resting, because `hold` is UNVERIFIED there and a program stop cannot be told apart. An unclassified board still needs stat ∈ {1, 4}. Its only exits are Stop job (§4.4 motion-session sequence on a classified board with full control) and Reset controller (C15). Home, jog, settings writes and Resume are denied. W32 explains it. **(Amended 2026-11-03, owner, OD-12.)** Disconnect is also allowed under ORPHANED_MOTION: closing the port writes nothing and changes nothing on the board, so refusing it only kept the user in a session that could do nothing but `!`; it does not stop the machine (only Stop job, Reset controller or the E-stop do), and the next connect lands in UNKNOWN as after every abnormal end (W6). 3. **`~` is allowed only to resume a hold or program pause of a job started by the current session id.** It is never available after a reconnect. 4. `plannerBlocks` is a **bench-verified dialect constant** (B-QR-1), never learned at the handshake. A lower reading means the queue is not empty. 5. The identity probe sends `{"sr":null}` first (PN §2.3 step 0). **No answer within 3 s, or unsolicited status reports showing motion, is "busy", never "conflicting identity"**: the session goes to ORPHANED_MOTION, not READ_ONLY. Until the probe has classified the board, ORPHANED_MOTION is **unclassified**: Stop job is `!` plus "Use your E-stop" (no ^D, `%` or M-codes to an unknown dialect) and Reset controller (C15) is available; the dialect's own Stop job becomes available once classification completes. *Amended 2026-12-31:* after a pressed Stop job or Spindle off and a reported hold or rest, Run asks the remaining identification questions, and the full stop follows once the board is classified (§4.4). During a second identification ORPHANED_MOTION is off (§3, From ORPHANED_MOTION). ENQ is sent only after a footer revision 2/3 has been seen, because TG does not trap it (PN §2.3). "Conflicting identity" means answers whose values conflict, never missing answers. *Amended 2026-12-28, owner:* Clear alarm still requires an explicit action. It sends the existing clear intent directly without a C13 dialog. |
| **Residual** | Low. |
| **Verification** | M: T-S60. E. H: HIL-1.10 (kill the tab while held with a full planner and an RX backlog, reconnect, and check that only stop-class intents are offered). |

### H15. Preview, library or recovered state mistaken for machine state (replaces "simulation and live confused")
| Field | Content |
|---|---|
| **Cause** | A 3D preview that looks like a running machine. A library or project page showing "last run" data. A second tab. A forum user ran a file whose "simulation ran ok" while the firmware ignored G40/G41/G43 (forum topic `tiny-g-not-doing-what-chilipeppr-simulation-do`). |
| **Rating** | S4, L2 |
| **Mitigations** | There is **no simulator of the machine and no Simulate button.** Play preview (2026-11-09, OD-25, amendment below) plays the file's moves as a labelled preview, never the machine. The preview scrubber highlights lines. The NOT CONNECTED band (W7) shows whenever no port is open. Live position is drawn only from positions **the board reports**, labelled with their source and age. *(Amended 2026-11-07, to match H64:* this first said `mpo` values polled from the board, because EN's default `sr` carries no `mpo*` (EN settings_default.h:84) and run did not change the `sr` list (D24). Since the push-driven amendment of 2026-11-02 (owner decision; H64, §4.2) run sets the list at connect where it differs, with work and machine position X, Y, Z and A among its fields (`RUN_SR_FIELDS`, packages/machine/src/session/reports.ts), so position comes from pushed status reports, and from polled reads where §4.2 keeps them.) Nothing animates from a model. W13 is pinned to the preview. Other tabs show "Machine is controlled in another tab". `runs` history is labelled "history, not machine state". The W6 previous-session banner overrides NOT CONNECTED. **(Amended 2026-11-04, owner, OD-18:** the warning is given after connecting, in the Position panel while UNKNOWN holds, not as a strip band before.) Preflight flags codes unsupported by the dialect. The production bundle cannot contain the test kit (T-S40). **(Amended 2026-11-09, owner, OD-25:** "play preview should just play the gcode and the movements". There is now a **Play preview**, and still no simulator of the machine. Play moves a preview tool along the file's moves at the programmed speeds: F for feeds and arcs, the machine profile's rapid rate (or a stated 5,000 mm/min) for rapids; acceleration, the planner and firmware behaviour are not modelled. Speeds 1×, 2×, 5× and 10×, starting at 1×; Pause and the scrubber work at any time. For the whole session the drawing says "Preview at programmed speeds: not timed like the machine". The preview tool is its own marker in the highlight colour, never the live marker's colour, and the live marker still moves only on reported positions. Play is offered only with a drawn file, never while a job of this tab owns the machine and never while the board is in motion or holds motion (JOGGING, HOMING, HELD, STOPPING_JOB, PREAMBLE, RUNNING, PROGRAM_PAUSED, or ORPHANED_MOTION); a running preview stops the moment that changes. Under reduced motion it does not run on its own: "Next move" steps one move. The NOT CONNECTED band and W7's rules stand. It is display only and gates nothing. A later timing provider (Analyze's predicted speeds) may replace the programmed speeds; the label then says which. T-S41 amended; T-S141 to T-S143.) **(Amended 2026-11-07, G92 frame fix:** live position comes only from positions the board reports, `mpo` and `pos`, pushed or polled. The readout is the reported work position `pos`, the G-code's own coordinates with any G92, marked "G92 offset active" while one is in force. The drawn tool is that position mapped into the toolpath's frame at the line the board reports, with the file's own offsets at that line; without a reported position no tool is drawn. §0 "Live position frames".) |
| **Residual** | Low. |
| **Verification** | E: T-S17, T-S41. R. |

### H16. Spindle keeps running in a hold or alarm
| Field | Content |
|---|---|
| **Cause** | **Both TinyG dialects: a feedhold leaves the spindle and coolant on** (EN: E060 unmerged; `spph` answers 17). TG: alarms leave the spindle on, and M5 is queued behind held moves. EN: alarms, shutdown and panic turn the spindle off (E019), but M5 is still queued behind held moves. |
| **Rating** | S4, L3 |
| **Mitigations** | Honest labelling (W10 on a TinyG hold when the spindle or coolant may be on; the spindle shows "UNCONFIRMED" unless reported). On every TinyG dialect the feedhold control is labelled **"Pause"** (W2, amended 2026-11-02 by OD-6; the spindle-stays-on fact is shown with the paused state), a hold is shown as **"PAUSED — SPINDLE MAY BE RUNNING"** (W30) when the spindle or coolant may be on, otherwise as "Paused", and never as "STOPPED", and Stop job is the most prominent stop control. A **hold timeout** (default on, 60 s) ends the job with the spindle off if nobody acts (§4.4). **Stop job: on EN, ^D turns the spindle off immediately in any state, including a hold or a dwell; on TG, the flush sequence** (§4.4). "Spindle off now" in the safety bar is ^D on EN and `M5` (queued) on TG, with the queue caveat shown. Lasers and plasma stay unsupported on TinyG (W15), because a hold leaves the output on. Long-term: D9 (E060) and D8 (heartbeat). |
| **Residual** | EN Low-Medium: the operator must act; ^D is one click. TG Medium. After a host loss and drain, the spindle runs indefinitely on both (W5). |
| **Verification** | H: HIL-2.6 and HIL-3.4 with the spindle LED and relay on J6 (B-KILL-1). |

### H17. Main thread frozen while the worker keeps streaming
As OLD-S H17:
- a UI heartbeat every 500 ms; 5 s of missed heartbeats **while the document is visible** during a job → FAULT (liveness class, §3). The main thread posts visibility on connection and on each visibility change. The worker accepts only increasing sequence numbers for this connection. Until its first visibility message the worker runs the watchdog as visible. A late heartbeat or hide cannot erase an elapsed deadline. The worker checks the deadline before another job line leaves. While the page is hidden the heartbeat check is suspended and the worker relies on its own receive watchdog: Chrome throttles chained timers in hidden pages to about once a minute after 5 minutes hidden (https://developer.chrome.com/blog/timer-throttling-in-chrome-88), and whether an open serial port exempts the page is UNVERIFIED (B-HIDE-1);
- chunked geometry upload;
- stop latency under 100 ms;
- the machine worker subscribes to the stop-request BroadcastChannel itself.

Cloud sync runs in its own worker at low priority and pauses while RUNNING or HELD (§4.10), so it cannot add main-thread load. Residual Low.

### H18. Wrong machine addressed
As OLD-S H18, plus the cloud dimension in H38. The read-only identity handshake runs, the profile is bound to the device `id`, a mismatch blocks, nothing is pushed, there is a per-board Web Lock, and confirmations are never exported or synced. Residual Low.

### H19. Board resets mid-session without a disconnect
As OLD-S H19. Any banner after Ready leads to FAULT and then UNKNOWN. So does a restart whose banner was lost, seen because the verified position at rest is suddenly 0, 0, 0 without a move, or because a shorter running time is read: in a heartbeat, or after every silence, before a move or Start is allowed again (refused twice, it counts as not proven). The restarted board counts from 0 wherever the machine stands, so "It hasn't moved" is then neither offered nor accepted, and its saved work zeros are open (§3). **The detector must accept the EN bare-`sr` banner** (PN §2.2). Residual Low. Verification M (T-S10, with both banner shapes).

### H20. Gantry racks from a mismatched dual motor
Unchanged (OLD-S H20).

### H21. Program stop treated as idle
As OLD-S H21:
- a session-level "job active" state overrides the firmware's idle class;
- the PROGRAM_PAUSED state exists;
- mutations need all of: stat ∈ {1,4}, no job, `qr` = plannerBlocks, `vel` = 0, nothing outstanding in RX.

On EN, stat 3 with hold 6 means a firmware pause (PN §8). Residual Low.

### H22. Firmware or setup data from an untrusted source
As OLD-S H22:
- a manifest with pinned sha256;
- approval needs a hash match **and** a signed HIL run of the exact image (D5);
- the client re-hashes;
- strict parse;
- no local-file flashing in v1.

The edge-next image must be published as a reviewed GitHub release first (D6). Residual Low.

*Amended 2026-11-03 (firmware update, owner).* "No local-file flashing in v1" is replaced: a user may flash a local `.hex` as unsigned custom firmware (C37, W47, H85), and a signed release's `.hex` may be a local copy, which must match the signed SHA-256 and size. A custom build stays READ_ONLY unless trusted on that board (H87).

### H23. Tool change or program stop with the spindle live
| Field | Content |
|---|---|
| **Cause** | M6 does not pause on any TinyG build. **M0/M60 do not pause on TG** (PN §9.2), so the machine keeps cutting. On EN, M0 pauses with the spindle still on. |
| **Rating** | S4, L3 |
| **Mitigations** | Preflight blocks M6 unless the user accepts C14. C14 makes the sanitiser insert `M5`, `M9`, `M0` before each M6, and the streamer treats that M0 as a **host barrier** (H36): feeding stops after it and the streamer waits for drain. PROGRAM_PAUSED is entered only once the barrier has drained. It shows W17. Resume needs C9 plus a separate spindle-restart confirmation. |
| **Residual** | Medium. The inserted M5 is queued and runs only when reached. A file edited outside the tool is not protected. |
| **Verification** | U: golden tests. M: barrier present before every M6 and no line after it is sent before drain. H: HIL-3.5 on both dialects. |

*Amended 2026-11-03 (Phase 3, H74).* On edge-next, M6 without C14 is no longer a block: the sanitiser marks the line as a manual tool-change stop (INFO), and the streamer stops feeding **before** the M6 line, waits for every answer and two polled reads at rest, then writes `M5` and `M9` itself before the card is shown. The M6 line is sent only on Resume, so the reported `tool` stays truthful. *Amended 2026-12-31, owner:* one exception, the first tool change confirmed with C42 (H74). C14 (and its M0 barrier) remains for 440.21, where run streams no jobs.

### H24. Session normalisation breaks another sender
As OLD-S H24. Persisted reporting keys on EN are `ej, jv, js, tv, qv, sv, si, ex, rxm` and `se00..se29` (PN §12.2). **On EN, run writes only the reporting settings it needs, at connect, and leaves them set (below).** **(Amended 2026-11-04, owner, OD-14.)** One exception at connect: when the identity probe's first GET answers with no value (JSON verbosity below 3, so nothing can be read) and the board's first status answer shows it at rest (`stat` 1, 3 or 4), the session writes `{jv:4}` once per link, waits for that SET's own reply plus 50 ms (the firmware maintainer's EEPROM rule, N35), says so in the session log and identifies the board again. Only while identifying, only that line (the write policy admits it while it is in flight), never on a moving board; a refusal leaves the board unidentified and read-only. Any other persisted setting (`js`, `ee`, `ej`) needs an owner decision first. *(Amended 2026-11-07, to match H64:* this said "The default `sr` already contains `line`, and run does not write `jv`, `qv`, `rxm` or the `sr` list". The persisted reporting settings run needs, the `sr` list, `sv` and `si`, are set at connect when they differ (H64, the push-driven amendment of 2026-11-02), without a confirmation (OD-17), and shown (W35, W36). They are left set on disconnect, with no restore offer (owner, 2026-11-08, OD-14 as amended: "we control the hardware, so setting sr is fine in settings"). `jv` is written only as the OD-14 exception above, `rxm` only for a job (H77, below), and `qv` never.) *(Amended 2026-11-10, owner, OD-34:* the `sr` list run sets now carries the active tool (`tool`, set by M6 when it runs), so a board with run's previous list gets one more list write and read-back at its next connect, under the same rules (H64, W35).) On TG, where a normalisation is needed (`qv` for queue reports), it is consented, uses W19, and is restored on disconnect, with C17 recovery. `os` (and the proposed `hbt`) are session-only, so this hazard does not apply to them. Residual Low.

*Amended 2026-11-03 (Phase 3, H77).* run now writes `rxm` for a job: `{"rxm":1}` only when the board is in character mode, read back, and the value it found written back when the job ends. That is not a normalisation and needs no W19 consent: it is part of job preparation, through its own reviewed intent (`lineMode`), and it is undone by run itself (H77).

### H25. A second program commands g2 through the other CDC port
Unchanged (OLD-S H25). Phase 7.

### H26. Temporary homing search distance left in EEPROM
As OLD-S H26 and §4.5a. The `pendingRestore` record is **device-local** (IndexedDB `device-safety`) and is **never** cleared by logout, account switch or Clear-Site-Data (§4.10 rule 7). Phase 4.

### H27. A revoked app version keeps driving machines
Revised in red-team round 2:
- `safety-advisory.json` is **signed** with the offline release key (as `approved-builds.json` is, RUN_PLAN §6.3) and fetched with `no-store` from run.synthetos.com at every LIVE entry.
- A verified copy is cached in `device-safety`. If the fetch fails, the cached copy is used while it is younger than **7 days**. After that, LIVE is refused (fail closed). This bounds how stale a safety verdict can be for a session that is already connected when the network drops. Under D1 (sign-in required) a new Connect or Start needs a reachable identity service anyway, so the offline shell (P6-04) offers preview, cached library and wiring only, never new machine sessions.
- A revoked version, or an expired or unverifiable advisory, refuses LIVE.
- **While connected, the main thread re-fetches the advisory every 15 minutes.** On revocation it denies new Arm, Start and jog and shows a banner. It **never interrupts a running job, a hold or any stop-class intent**.

The API also refuses mutating calls from revoked app versions (advisory only, not security). Residual Low.

### H28. Facts outlive the hardware they describe
As OLD-S H28:
- `switch.*` facts are re-confirmed once per LIVE session;
- `dir.*` and `scale.*` show their age and are re-checked after 30 days.

Facts are device-local and never synced (H34). They are **bound to (machine id, board id, deviceHash)**, not to the board alone. Moving a board to another machine, or selecting a different machine for the same board id, invalidates `dir.*`, `scale.*` and `homing.*` (H38). Residual Medium.

### H29. Account takeover changes stored profiles or G-code (NEW)
| Field | Content |
|---|---|
| **Cause** | A stolen GitHub account, a phished session, or a hijacked session (H42). The attacker edits a profile (polarity, travel, homing direction) or replaces a G-code file version so that the next run crashes the machine or injures the operator. |
| **Rating** | S4, L2 |
| **Mitigations** | §4.10. **Profiles are never applied automatically**: on connect the stored profile is only compared, and any difference since this browser last applied it shows a key-level diff with author device and time, then goes through the write pipeline with typed C5 for polarity, homing, switch and travel keys. **G-code carries a device-local trust anchor** (NEW / CHANGED / SAME, H39) that the server cannot forge. Profile and file revisions, **operations and file head pointers** are append-only and record the author session and device. **Provenance is written by the server from the authenticated session and is never accepted from the client** (RUN_PLAN §4.2). "Made on this computer" is shown only when the revision carries a signature that verifies with this browser's non-extractable device key; everything else is "made elsewhere". Edits from a session id that this browser did not record itself raise W24. A settings backup restored to a board at factory defaults is diffed against this browser's own pre-flash snapshot, not against the defaults (H47). The account page lists sessions and offers "sign out everywhere". Step-up re-authentication is required for identity changes. GitHub 2FA is recommended in the sign-in copy. |
| **Residual** | Low. A user who confirms an attacker's diff without reading it is not protected; W24 and the diff make that hard to do by accident. |
| **Verification** | E: T-S42 (no auto-apply: connect with a newer cloud revision → zero settings writes in the transcript), T-S43 (CHANGED state and diff). S: revision immutability. |

### H30. Server or storage compromise serves altered content (NEW)
| Field | Content |
|---|---|
| **Cause** | A compromised D1 or R2, an API bug, or a malicious insider serves altered G-code, profiles or backups with matching metadata, while the client code is still the reviewed code. (Compromise of the Worker code, its assets, the deploy path or DNS replaces the client itself: that is H46.) |
| **Rating** | S4, L1 |
| **Mitigations** | Against altered **data** served to an honest client: the device-local trust anchor (H39), keyed by machine and operation and computed from the locally recomputed hash, so altered content shows as CHANGED or NEW; device-signed provenance (H29); every load re-runs the sanitiser and preflight locally (`client_analysis_json` is never trusted); no auto-apply; no server-to-machine channel; restore baselines from local snapshots (H47). Data access by staff is break-glass only and audited, and Cloudflare dashboard roles on the run account are restricted (RUN_PLAN §9.4). **Every one of these is JavaScript on run's own origin. If the Worker code, its assets, the deploy path or DNS for run.synthetos.com are compromised, all of them are defeated**: the malicious code holds the origin's serial grant, can rewrite `device-safety` and renders its own confirmations. That case is H46, rated S4, and its controls are operational, not in-page. |
| **Residual** | Low for altered data. For replaced code, see H46. |
| **Verification** | E: T-S43 with a tampered server fixture. R. |

### H31. Session or network loss mid-job (NEW)
| Field | Content |
|---|---|
| **Cause** | A session expires, the user signs out in another tab, an identity outage, a 401, or loss of Wi-Fi while a job runs. |
| **Rating** | S4, L2 (the hazard is the software reacting, for example pausing, reloading or disabling the stop button) |
| **Mitigations** | **The machine worker contains no network code** (enforced by lint and dependency rules). A job streams only from an in-memory copy that was verified and preflighted before Arm. Auth state lives in the main-thread UI layer only. A 401 while LIVE shows W22 and nothing else. Sign-out and account switching are disabled while LIVE. The app never reloads itself. Sync pauses while RUNNING or HELD. |
| **Residual** | Very low. |
| **Verification** | E: T-S44 (expire the session, sign out in a second tab, and cut the network during a streamed job on the mock device: zero changes to the TX stream). H: HIL-3.8 on the bench. |

### H32. Same-site request forgery from another synthetos.com host (NEW)
| Field | Content |
|---|---|
| **Cause** | Every `*.synthetos.com` host is same-site, so SameSite cookies do not stop requests from synthetos.com, the forum (archived user HTML), or a legacy or compromised subdomain. Bluehost malware-host records existed in the zone as recently as 2026-10-29. |
| **Rating** | S3, L2 |
| **Mitigations** | Host-only `__Host-` cookies (never `Domain=.synthetos.com`). On every state-changing request: the Origin header must match the app's own origin exactly; a required custom header (`X-Synthetos-Request: 1`), which forces a CORS preflight that is never answered; JSON or octet-stream bodies only; and no state change on GET. No CORS headers at all. `frame-ancestors 'none'`. |
| **Residual** | Low. Even a successful forgery cannot move a machine (§4.10). |
| **Verification** | S/E: T-S45 CSRF matrix (forged POSTs from a synthetos.com test page are refused). |

### H33. Wrong account's data on a shared computer (NEW)
| Field | Content |
|---|---|
| **Cause** | Two people use one shop PC. One leaves the account signed in, or a profile from account A is used with account B's machine. |
| **Rating** | S3, L2 |
| **Mitigations** | IndexedDB is partitioned: `device-safety` (account-independent: pending restores, facts, trust anchor, last-applied revisions per board) and `cloud-cache:<userId>` (cleared on logout or switch). Logout and account switching are refused while LIVE. A profile's bound device must match the connected board, a non-overridable gate. Logout never clears `device-safety` (Clear-Site-Data never includes "storage"). The safety bar shows the signed-in account name. |
| **Residual** | Low. |
| **Verification** | E: T-S46. |

### H34. Cloud-synced facts open gates on another computer (DESIGNED OUT)
| Field | Content |
|---|---|
| **Cause** | If commissioning facts (`dir.x.verified`, `switch.*`) synced through the account, a fact attested on one computer could unlock motion on another for a machine nobody re-checked. |
| **Rating** | S4, L2 |
| **Mitigations** | **Facts, confirmations, overrides, E-stop acknowledgements and pending restores are never uploaded** (§4.10 rule 3). Cloud profiles arrive like imports: facts need re-verification and the board must be re-bound. The account may store the date and version of the user's last full C1 acceptance **for display only**. It never satisfies C1. |
| **Residual** | None by design. |
| **Verification** | U: T-S47 (the sync payload schema has no fact fields; a server returning facts is ignored). S: the API rejects unknown fields. |

### H35. Buffered program end clears an alarm (EN, E135) (NEW)
| Field | Content |
|---|---|
| **Cause** | On EN, a standalone `M2`, `M30` or `N<k> M30` line clears ALARM (PN §9.3). E145 keeps host input after an alarm, so a program-end line already in the RX buffer can silently clear an alarm the operator has not seen. |
| **Rating** | S3–S4, L2 |
| **Mitigations** | The streamer **holds back the final M2/M30** until every earlier line is acknowledged and the state is not an alarm. Preflight blocks M2/M30 anywhere except the last motion-relevant line. An alarm during a job is FAULT, which stops feeding at once, so no later line is sent. |
| **Residual** | Low. |
| **Verification** | M: T-S48. H: B-M30-1. |

### H36. Program stop does not stop the machine (TG) (NEW, correction)
| Field | Content |
|---|---|
| **Cause** | On stock 440.21, M0, M1 and M60 do not pause (PN §9.2). The old plan's C14 "pause for the tool change" would not stop a 440.21 machine. |
| **Rating** | S4, L3 |
| **Mitigations** | On every TinyG dialect, M0, M60, M1 (when optional stop is enabled) and the inserted tool-change stop are a **host barrier**. The streamer sends nothing after that line until drain is confirmed (stat 3/4, `qr` = plannerBlocks, `vel` = 0). Then PROGRAM_PAUSED. On EN the firmware pause is a second layer. *Amended 2026-12-31:* Run reads `os` at every Start. A refused or damaged answer counts as on; without an answer the job does not start. When two polled reads in a row show the board at a program stop Run did not plan for (stat 3 with a hold, `vel` 0), the job is shown as PROGRAM_PAUSED at that stop, with Resume and Stop job. |
| **Residual** | Low. |
| **Verification** | M: T-S49 on both dialect models. H: HIL-3.5 (TG: the machine stops at the barrier even though the firmware would not). |

### H37. Reads with side effects (E138, plus `md`) (NEW)
| Field | Content |
|---|---|
| **Cause** | On EN, a GET of `alarm`, `panic` or `shutd` performs the action. A GET of `me` energizes the motors. **A GET of `md` de-energizes all motors, so Z can drop.** A GET of `er` fakes an exception. A GET of `clear` or `clr` clears an alarm. Any SET of `boot` enters the bootloader. `md` behaves the same on TG (PN §12.3). A status poll or a "read all settings" feature could trigger any of these. |
| **Rating** | S4, L2 |
| **Mitigations** | **Reads come only from a generated, reviewed, per-dialect allowlist** (PN §12.3). Group reads are allowed. `clear` is sent only by the C13 intent. The console cannot issue JSON GETs outside the allowlist. Design-out: D7, fixing E138 in firmware. *Amended 2026-12-28, owner:* Clear alarm still requires an explicit action. It sends the existing clear intent directly without a C13 dialog. |
| **Residual** | Low. |
| **Verification** | U/M: T-S38 (fuzz every read path; no non-allowlisted token is ever emitted). R (CODEOWNERS on the allowlist). |

### H38. Wrong profile applied to a machine (NEW)
| Field | Content |
|---|---|
| **Cause** | A user has several machines or boards. TinyG board ids can **collide**: they are built from the lot number plus 3 × 5 bits of wafer coordinates (EN hardware.c:123-144). Any device can report any id. A profile written for a router is pushed to a plasma table. A board is moved between machines. |
| **Rating** | S4, L2 |
| **Mitigations** | A `board_id` match only **suggests** a profile; several matches mean the user picks. There is never a cross-user lookup. The profile's `boundDevice` (id + family) must match, a non-overridable gate. The machine name and photo or label are shown in the safety bar. Any difference between profile and board is shown as a diff and needs C19. The `deviceHash` drift check (OLD TOOLS_PLAN §5.2) leads to NEEDS_REVIEW. Profiles for another firmware schema are never pushed across schemas. |
| **Residual** | Low-Medium. Two machines with colliding board ids and similar profiles rely on the user reading the machine name. |
| **Verification** | M: T-S21, T-S50 (two machines, same board id: no automatic selection). H: HIL-1.4. |

### H39. Malicious or corrupted stored G-code (NEW)
| Field | Content |
|---|---|
| **Cause** | Corruption in storage or transit. A tampered file version (H29, H30). A file name spoofed with bidi overrides ("cn.efas"). An old file version run by mistake. |
| **Rating** | S4, L2 |
| **Mitigations** | Content addressing: SHA-256 of the raw bytes. **The client re-hashes after download (after gunzip) and stops hard on a mismatch** (not confirmable). The whole file is loaded locally before Arm; **streaming from the network is forbidden**. Arm binds to the hash and re-hashes the in-memory copy. The arm panel shows name, size, line count, short hash, uploaded when and from which device, whether this is the newest version of the file ("this is not the newest version" otherwise), and the trust-anchor state: SAME / NEW / CHANGED. **The trust state uses the hash computed locally after decompression, never `file_versions.sha256` from the server.** It is keyed by (machine id, board id, local sha256, project id, operation id, tool-note hash), so SAME means "the same content for this operation on this machine". Content seen before in a different operation or project shows "seen before, in a different operation or project" and needs C20. Decompression is streamed with a hard byte cap equal to the expected size, and library downloads and decompression are denied while RUNNING, HELD, BARRIER_DRAINING or STOPPING_JOB, so a decompression bomb cannot crash the tab mid-job (H1). NEW and CHANGED require C20 with the full preflight report; CHANGED offers a line diff. Display names are sanitised (C0/C1 controls, bidi overrides U+202A-202E and U+2066-2069, zero-width characters) and rendered with `textContent` inside `<bdi>`. The sanitiser and preflight always run locally. |
| **Residual** | Low. |
| **Verification** | U: T-S51 (hash mismatch → hard stop; name sanitiser). E: T-S43. |

### H40. Shared or foreign G-code and profiles (NEW)
| Field | Content |
|---|---|
| **Cause** | A file or profile from another user, the forum, or a "share" link. It may be malicious, or written for another machine or dialect. |
| **Rating** | S4, L2 |
| **Mitigations** | **No sharing at launch** (D20). When sharing is added, a shared item arrives as a **copy** in the recipient's account with provenance ("from @x"), the state forced to NEW, and the full sanitiser and preflight applied. Shared profiles carry no facts. No deep link, URL parameter or forum link may load, select or arm a job or apply a profile. |
| **Residual** | Low. |
| **Verification** | E: T-S52 (deep links open a project page only; nothing is armed or selected). |

### H41. Stale or concurrently edited cloud configuration (NEW)
| Field | Content |
|---|---|
| **Cause** | A profile edited in two tabs or on two computers. A cached copy older than the head revision. The cloud draft and the board diverge after a change made with another program. |
| **Rating** | S3–S4, L2 |
| **Mitigations** | Revisions are append-only with compare-and-set on `parent_rev`: a conflict returns 409 and is shown as a diff, never last-write-wins. On connect, the **board is the source of truth** for what the machine will do. The cloud profile is a draft to compare against, and `deviceHash` drift leads to NEEDS_REVIEW. The local record of "revision last applied to this board from this browser" drives the "profile changed since your last session" banner (W23). Offline edits queue, and conflicts produce copies. |
| **Residual** | Low. |
| **Verification** | S: concurrent-edit test (409). E: T-S53. |

### H42. Session hijack and token theft (NEW)
| Field | Content |
|---|---|
| **Cause** | A stolen session cookie (malware, a shared computer, XSS), session fixation, an open redirect, or interception of an OAuth code. |
| **Rating** | S3, L2 (S4 if combined with H29 and a careless confirmation) |
| **Mitigations** | 256-bit opaque session tokens, stored hashed in D1. `__Host-` HttpOnly Secure cookies (run and accounts SameSite=Lax). PKCE and `state` on both legs, with `state` **bound to the browser** by a `__Host-` pre-auth cookie nonce on each leg (this stops login CSRF). Single-use auth codes valid for 60 s, bound to client, redirect and challenge. Exact `redirect_uri` match. `return_to` limited to same-origin relative paths (`^/(?![/\\])[a-z0-9/_-]*$` plus a `new URL()` origin check, stored server-side with the state). Step-up passes only when the re-authenticated provider subject matches an identity already linked to the user. `Referrer-Policy: no-referrer` (accounts pages that carry a form use `same-origin` so the browser sends a real Origin to the exact-Origin CSRF guard; `Origin: null` is never accepted; RUN_PLAN §6.4). Idle and absolute session expiry. Instant revocation (D1, not KV). Session list, "sign out everywhere", and a new-device notice. No GitHub tokens are stored anywhere in the identity layer. And §4.10: a hijacked session cannot move a machine. |
| **Residual** | Low. |
| **Verification** | S: auth test suite (code reuse, wrong verifier, wrong redirect, revoked session). E. |
| **As built (2026-11-09, A1-06, A1-07, OD-26)** | run's side of the handoff is in `workers/run/src/auth*.ts`. `/auth/login` stores the pending sign-in in run's own D1 database `run-auth` (state and browser-nonce hashes, the PKCE verifier sealed with AES-GCM under `RUN_STATE_KEY` and bound to the state hash, the OIDC nonce, the checked return path), limits starts per keyed edge-IP hash, and sends exactly the RP contract's parameters to accounts. `/auth/callback` consumes that row once, for this browser's nonce, before any code is exchanged; creates a device row; exchanges the code over the `ACCOUNTS` binding (accounts' named `RunEntrypoint`); accepts only a `run` session for that device with this sign-in's nonce; binds the device row; and only then sets `__Host-run_sid` (Strict; no Max-Age on a shared computer). Any failure after the exchange revokes the new session. `/auth/logout` passes run's API CSRF layers, revokes only this session and never sends `Clear-Site-Data`. `/api/identity` asks accounts on every request (`validateSession`), never caches. Who may sign in is decided by accounts before any user or session exists (D37, `GITHUB_ALLOWED_IDS`: the owner's id only, OD-26). Sign-in is off (a 404) unless the binding, the database and both secrets are present on run's own host; production carries no sign-in bindings until the owner's go-live step (docs/ops/go-live-staging.md §7), so its deploys are unchanged. A throw after the exchange revokes the new session too, and a new sign-in revokes the browser's previous run session. Under OD-29, an admitted production session may Connect read-only; motion and the other phase switches remain off. Logs: the Worker writes none. Tests: T-S144, T-S145. |

### H43. Software stop ignored during a dwell (NEW)
| Field | Content |
|---|---|
| **Cause** | On EN (and probably TG; B-FH-1), `!` does nothing during a G4 or spin-up dwell, because the motion state is STOP (PN §8). The operator presses Stop and nothing happens until the dwell ends, and then the next move starts. |
| **Rating** | S3–S4, L2 |
| **Mitigations** | When the executing line is a dwell (EN: `line` in `sr`; TG: the host model), the safety bar shows W26 next to the stop button and highlights **Stop job**. On EN that is ^D, which ends the dwell at once and turns the spindle off. On TG it is the flush sequence, which waits for the dwell to end. `!` is still sent and is re-sent when motion starts, so the hold takes effect at the first move. |
| **Residual** | EN Low. TG Medium (no immediate dwell abort exists on TG). |
| **Verification** | M: T-S54. H: HIL-2.7 (B-FH-1). |

*Amended 2026-11-06 (owner, EN re-pin to 450.02, a7489b79):* from 450.02 the hazard no longer applies to EN, and the cause and mitigations above apply only to EN builds before 450.02 and to TG. On EN 450.02 and later:

- `!` during a G4, or while a cycle is stopped between moves, enters HOLD at once (EN canonical_machine.c:1869-1900). Pause is a plain hold: the session sends `!` and shows Paused once `hold` reports it. There is no automatic ^D, because ^D would turn Pause into a job kill, and no W26.
- Stop job stays ^D: ALARM 207, the dwell ends, spindle and coolant off at once.
- **Pause does not freeze a dwell.** The timer keeps running through the hold, so a hold neither extends, restarts nor shortens it. After `~` the next move waits for any time left, and a dwell that ended during the hold leaves the machine held until `~`. A G4 still queued behind a move when `!` lands runs its full time after resume. Feedhold never changes the spindle or coolant, and the firmware has no spin-up dwell of its own: a programmed G4 is the only spin-up wait, and `~` cannot shorten it.
- `vel` is not 0 in such a hold (it keeps the last move's final segment velocity, EN canonical_machine.c:2597-2610), and `line` names the last move, not the G4. The session decides by `hold` and never by `vel`.
- `!` is dropped, not latched, while no cycle runs (for example while the first line is still parsing). The session keeps re-sending it until the board reports a hold or rest, and it never calls a running dwell "Paused".

The firmware facts above are from the source; bench confirmation is HIL-2.7. The `dwellStop` policy and the W26 display are not implemented. No build they apply to is approved for control; they must be implemented before one is.

### H44. Stock edge-0.97 misclassified as edge-next (NEW)
| Field | Content |
|---|---|
| **Cause** | Stock edge-0.97 and edge-next both report `fb` 449.01 today. Stock 449 has E094 (a line-mode wrap overwrites queued lines), E019 (alarms leave the spindle on), E042 (unknown words alarm), E162 (silent splice), E045 (shutdown cannot be cleared), E033 (no RUN state), E104 (bad `hp`) and E096 (^D ignored). |
| **Rating** | S4, L2 |
| **Mitigations** | Classification uses the capability probe (PN §2.3) plus the manifest, never `fb` alone. Stock 449 is READ_ONLY. Edge-next is released under a new build number (D4) with `fbs` and `cap` tokens. |
| **Residual** | Low. |
| **Verification** | U: T-S55 (classifier fixtures). H: B-PROBE-1. |

### H45. Unreviewed code obtains a serial grant through another origin (NEW)
| Field | Content |
|---|---|
| **Cause** | Workers preview URLs, `workers.dev`, staging hosts, or a percentage rollout serving mixed versions. Each preview origin gets its own serial permission and could run unreviewed code against a real machine. |
| **Rating** | S4, L1 |
| **Mitigations** | `workers_dev: false` and `preview_urls: false` on the run Worker. Staging runs only attested artifacts from `main` and, since OD-40 (2026-11-18, superseding D31's Cloudflare Access), grants serial exactly as production does: only to a document with a validated `run.connect` session (OD-29, OD-38); an anonymous staging document gets `serial=()`. No gradual deployments; deploys are 100%. `serial=()` on every Synthetos origin except a signed-in run document (and the localhost bench). |
| **Residual** | Low. |
| **Verification** | R. A post-deploy smoke test confirms the preview URL is disabled and that the headers are correct. |
| **Amended 2026-11-09 (OD-29, owner: "yes we want run to be active for certain users we allow asap the real site real storage real auth")** | Production now grants `serial=(self)` to `https://run.synthetos.com` itself, through the Worker, which runs first for every path there as on staging (`grantsSerial`: RUN_ENV and host must match, and production HTML also needs configured sign-in and an accounts-validated run session; signed-out documents, every other host, port, scheme and the static `_headers` file keep `serial=()`). HTML is no-store with Vary: Cookie; serial assets require a session and are private/no-store. The production bundle scan admits the transport's chunk under `assets/serial/` as staging does. Who may connect is the D1 sign-in gate's decision: production's only provider is the run session, and accounts admits only the D37 allowlist (OD-26), so a signed-out or non-admitted visitor gets the "accounts are coming soon" notice and cannot connect. Before production's sign-in go-live (docs/ops/go-live-staging.md §7) nobody can sign in there, so nobody can connect. Production keeps PHASE_1_RELEASE (read-only): the motion, settings, jobs and flasher switches stay off for production, each its own owner decision. Tests: T-S146. The anonymous smoke test expects serial=(); a validated signed-in HTML check expects serial=(self). |

### H46. Deploy, DNS or Cloudflare-account compromise serves malicious code with the serial grant (NEW, red-team round 2)
| Field | Content |
|---|---|
| **Cause** | Anyone holding an account-wide Cloudflare credential deploys a new run Worker or swaps its assets. That includes the owner's local `wrangler login` token, another project's deploy path (forumbot, built by a separate workflow) and any over-scoped API token. Or anyone who can edit the synthetos.com zone, or hijack it at the registrar, points `run` at their own server and gets a DV certificate. The zone held Bluehost malware-host records as recently as 2026-10-29 (H32). The Web Serial grant belongs to the origin, so the attacker's code inherits every user's grant. |
| **Rating** | S4, L1 |
| **Mitigations** | 1. run and accounts live in a **separate Cloudflare account** (D34). Its only API token is the CI deploy token, scoped to Workers Scripts:Edit for those scripts. Owner dashboard access requires a hardware security key. The site, forumbot and any local wrangler login have no access to it. 2. DNS-edit permission is removed from every day-to-day token. Registrar lock and DNSSEC are on. A CAA record limits issuers. Certificate Transparency monitoring alerts on any certificate for `run.`, `accounts.`, `staging.run.` or `staging.accounts.` that CI did not expect. 3. Every Cloudflare audit-log event for the run and accounts Workers (deploy, version, route, custom domain) that did not come from the CI token raises an alert. 4. The service worker (Phase 6) is registered with `updateViaCache: 'none'` and its script is served `no-store`. The incident runbook keeps a CI-deployable self-unregistering service worker, because a malicious service worker installed during an incident would otherwise survive the fix (`Clear-Site-Data: "storage"` is never used). 5. CI supply-chain controls (RUN_PLAN §6.2). 6. The hardwired E-stop (W1). |
| **Amendment** | Amended 2026-12-28, owner: The hardwired E-stop requirement remains. W1 is available in the Safety view instead of a site-wide bar. |
| **Residual** | Medium. In-page controls cannot help against replaced code. /safety/ says so (§7 item 11). |
| **Verification** | R: account, token and role audit at each release; the post-deploy smoke test checks DNSSEC, CAA and the expected certificate issuer. A drill of the self-unregistering service worker before Phase 6. |
| **Residual added (2026-11-09, OD-29)** | The production origin now holds the serial grant for the users accounts admits. H46's S4 case (a deploy, DNS or account compromise serves code with that grant) therefore applies to production as it did to staging: the D39 controls (CI-only deploys, the scoped token, audit-log alerts, hardware-key owner login) are verified before production opens (docs/ops/go-live-staging.md §7). |
| **Residual added (2026-11-09, A1-07, OD-26)** | Database steps use a separate D1-only credential, `CLOUDFLARE_D1_API_TOKEN`, rather than the Worker deploy credential. run's CI policy confines it to the reviewed migration command; accounts also uses it for reviewed migrations and relying-party registration. The owner must provision it and remove D1 Edit from the deploy token before enabling sign-in deploys. D1 Edit still reaches every database in the account: a leak could write `identity` without a Worker event for mitigation 3's alert. Credential separation reduces exposure but does not remove this residual. Staging accounts is public since OD-40 and is checked before and after each deploy to be free of any Cloudflare Access application (accounts `tools/staging-public-check.mjs`); the accounts allowlist (D37) and the session-gated serial grant are what gate it. |

### H47. Wrong or forged settings backup restored after a flash (NEW, red-team round 2)
| Field | Content |
|---|---|
| **Cause** | After a flash the EEPROM is at factory defaults, so a diff against the board lists every key and a wrong backup does not stand out: one from another machine, from a colliding board id, or a `pre-flash` row inserted after an account takeover. Meanwhile the default `spep=1` switches an active-low spindle relay or VFD enable ON until the restore (H11). A tab crash between flash and restore leaves no record that a restore is pending. |
| **Rating** | S4, L2 |
| **Mitigations** | 1. The mandatory post-flash restore pre-selects and locks the **device-local snapshot taken in this flasher run**; its hash is kept in `device-safety`. Cloud backups are never the default source. 2. The diff is shown against that pre-flash snapshot. When a cloud backup or profile is applied to a board at defaults, the diff is against the last local snapshot or last-applied revision for this machine, never against the board. With no local baseline the dialog says "No baseline on this computer — every value below came from your account" and needs a typed review of the high-risk keys. 3. Choosing any other backup is an explicit choice that shows machine name, photo, board id, `fb`, date and provenance ("made on this computer" only with a valid device signature). 4. A `flashRestorePending` record in `device-safety`, handled like H26, forces the restore first on the next connect to that board. 5. Spindle and VFD mains stay isolated until the restore read-back confirms `spep`/`spdp` (C6 box, W28, blocking post-restore checkbox). 6. C18 is a **hard stop** when the snapshot has `spep=0` or the profile or wiring says the enable is active-low. |
| **Residual** | Low. |
| **Verification** | M/E: T-S71, T-S72. H: HIL-5.7. |

### H48. Job ends, or waits, with the spindle commanded on (NEW, red-team round 2)
| Field | Content |
|---|---|
| **Cause** | A file with no M5, M2 or M30 reaches its end with the spindle or coolant commanded on, the UI shows "done", and the operator reaches in. A hold left without a time limit with the spindle on (H16). |
| **Rating** | S4, L3 |
| **Mitigations** | Preflight blocks a file whose final commanded state has the spindle or coolant on, unless the user accepts C22, which appends `M5` and `M9`. On EN a final M2/M30 counts as off, because program end stops the spindle and coolant (EN canonical_machine.c:2174-2214). On TG this is UNVERIFIED (B-M2-1), so `M5 M9` are also offered before a final M2/M30 when the spindle is on. DONE shows the commanded spindle and coolant state. The hold timeout (§4.4) covers holds. **(Amended 2026-11-03, T-S1 counterexample.)** The `M5 M9` that C14 inserts before a tool change count as the commanded state from then on (except for what the M6 line itself switches), so a file whose M6 line also ends the program is not given a second `M5 M9` after the C14 `M0`; sanitising a sanitised file changes nothing (`M3 ()`, `M6 M2`). |
| **Residual** | Low. |
| **Verification** | U: T-S76. M. |

### H49. A partial line left by a previous sender is completed and runs (NEW, completeness critic)

**Proposed amendment, 2026-11-12 (TG bench 3, H92; owner wording review pending):** the first application probe remains `{sr:null}`, but every Connect now precedes it with ESC then S, without a newline, and an approximately 200 ms signature check. `XBoot++` forbids all normal traffic. On an unmarked port without that signature, send one newline, consume at most the one error-footer reply to the bare S (also when it comes later, within the limits in the FAULT list), and preserve other bytes (including incomplete lines) for the existing probe and splice guard. *Amended 2026-11-26 (owner approval).* A failed-flash mark uses a narrower probe. When ESC then S gets no signature, Run sends one newline, once per link, and nothing else. In bootloader command mode xboot answers `?` to it; in the entry window it is ignored; it can never erase or write. A TinyG answer to it proves the firmware is running. Run then hands the open port to the normal session, which identifies the board. The mark clears only when that board's id matches the marked board's id. No answer keeps the mark and sends nothing more.
| Field | Content |
|---|---|
| **Cause** | A previous host (a crashed tab, CNCjs, a script) died part-way through writing a line, so the controller's RX ring holds the start of a line, for example `G0 X1` of `G0 X100`. The FT230X has no DTR→RESET path, so connecting does not reset the board. The first newline the new session sends completes that fragment, and it runs as a different command. A partial `$` text-mode line could also write a setting. |
| **Rating** | S3–S4, L1 |
| **Mitigations** | 1. run's own Transport writes one complete line per awaited write and never a newline after a failed write (H2b), so run itself does not leave fragments on a clean close. 2. **The first line written at connect is `{"sr":null}`.** A spliced G-code fragment then fails to parse on both dialects and the whole block is rejected before execution (EN gcode_parser.c:152-158, E161; TG gcode_parser.c:172-197, 403-405; PN §2.3 step 0). 3. **(Amended 2026-11-02, bench measurement.)** A reply to that first line that carries no `sr` key (a G-code reply, `{"r":{},"f":[...]}`; *amended 2026-12-30 (owner):* not a leftover answer that holds only `n`, §3) means a leftover fragment joined it: the session classifies **ORPHANED_MOTION** (only `!` and "Use your E-stop"; no further probe). This covers both the rejected case and the case where the joined line RAN: a fragment ending in a comment (`G0 X0.5 (rough`, `G0 X0.5 ;rough`) runs on edge-next and 440.21 whatever the guard line, and no host prefix prevents it. Only an error reply that does carry `sr` is repeated once, as before. **(Amended 2026-11-03, bench 2 transcript.)** Output a previous program left unread can precede that reply: pushed status reports and heartbeats (the board keeps sending them to a port nobody drains) and fragments of them torn by the USB and tty buffers once they overflow. The board answers in order, so every line read before the first `r` frame on a link is that backlog: the session counts and discards it (one session-log line says how many), merges none of it into the live view and never takes a torn line for a damaged answer; a first reply that never arrives is the existing timeout (ORPHANED_MOTION). A banner in the backlog still means the board reset. Residual: an unread `r` frame left by the previous program (its own `{"sr":null}` answered after it closed) is taken for the first answer and the session's own answer then faults the link as unexpected; the fault is safe (nothing has been sent but the first line) and clears on reconnect. 4. The `deviceHash` drift check after the read (§3 READING) shows any setting changed by a spliced text-mode fragment as NEEDS_REVIEW. 5. W6 and the UNKNOWN overlay after an abnormal end tell the user to check the machine; the safety page recommends power-cycling the controller after another program crashed. |
| **Residual** | Medium: a leftover fragment ending in a comment is executed by the board before run can see anything; run detects it (no `sr` in the reply) and stops at ORPHANED_MOTION, and the hardwired E-stop is the control. **(Amended 2026-11-02, E195 merged.)** The firmware-side fix is merged to edge-next (97321391, the EN pin): a line in progress that has had no byte for about 1 s is taken as left by a host that went away, and a `{` after it starts a fresh line; the stale start is dropped and never runs (EN xio/xio_usb.c:44-49, :250; xio/xio_usart.c:343-346). It is a framing heuristic, not a guarantee: it acts only after about 1 s of quiet and only when the next byte is `{`. The host-side ORPHANED_MOTION rule (mitigation 3) therefore stays for every dialect: 440.21 and edge-next builds before 97321391 have no such reset, and a fragment followed by the connect line within about 1 s still joins it and can run, as measured below. |
| **Verification** | U/M: T-S86 (the first written line at connect is `{"sr":null}` in every connect path; the test-kit models reproduce the measured table below; every row ends in ORPHANED_MOTION: `p1-03-live.test.ts`, `session-reducer.test.ts`, `firmware-semantics.test.ts`). H: HIL-1.12 (B-SPLICE-1). Bench measurement (2026-11-02), TinyG HIL diagnostic test_leftover_line_reconnect, measured on bench 2 (edge-next d254eb0b, 440.21 d0418390), merged to edge-next (97321391); a partial line, a 0.5 s gap, then the connect line and LF: |

| Leftover fragment | Connect line | edge-next | 440.21 |
|---|---|---|---|
| `G0 X0.5` or `G0 X0.` | `{sr:null}` | rejected (101), no move | rejected (102), no move |
| `G0 X0.5` | `{"sr":null}` | rejected, no move | **RUNS** (X to 0.5) |
| `G0 X0.5 (rough` or `G0 X0.5 ;rough` | either form | **RUNS** (X to 0.5, status 0) | **RUNS** (X to 0.5, status 0) |

In every row the reply to the connect line is a G-code reply `{"r":{},"f":[...]}` with no `sr` key (status 0 plus motion where it ran). run's bare-key `{sr:null}` is the right form (it stops the quoted-form 440.21 case).

### H50. Runaway jog: a lost key-up, pointer-up, focus or frozen page (NEW, Phase 2, 2026-11-02)
| Field | Content |
|---|---|
| **Cause** | A press-and-hold jog whose release never arrives: the pointer leaves the button, the window loses focus while a key is held, the tab is hidden, the main thread freezes, or the release message is lost. TinyG has no continuous jog with cancel, so a host that kept feeding steps would keep the axis moving. |
| **Rating** | S3–S4, L3 |
| **Mitigations** | 1. **The session, not the page, feeds the jog**, one short `G21 G91 G1` piece at a time, and only while the planner holds fewer than the lookahead (`qr` polled after each piece): at most 2 pieces of at most 150 ms each are ever queued, so the machine stops within that much travel after feeding stops. 2. **Keep-alive:** a held jog needs a renewal every 200 ms from the same owner and press, timed from dispatch without waiting for the first reply, with expiry checked before renewal and feeding so a late renewal cannot revive the hold; with none for 500 ms the session ends the jog on its own (`!`, then `%` once held). A frozen main thread therefore stops the jog. 3. Release, `pointercancel`, `lostpointercapture`, window `blur` and `visibilitychange` to hidden all release the jog in the page. The worker requires visible-page evidence for this connection for step, Hold and renewal. On hide the worker also ends a held jog itself. Release is always available. 4. Keyboard jog acts only while the jog panel has focus and the window is focused; auto-repeated key presses are ignored. 5. Releasing ends with `!`, then `%` once the hold is confirmed, so the board is never left held (H56). 6. A single step longer than one piece is fed the same way, so no jog ever queues more than the bound. *Amended 2026-11-03 (independent review 2026-11-03, R2):* `G21` goes out on its own answered line before the first piece, so the piece's F is never read in inches (§4.5b). *Amended 2026-11-09 (owner, bench 2):* with only 2 pieces queued the planner braked between them, so a 10 mm step ran as several stop-start moves. The owner approved: **a step is one move** of its whole distance (at most `maxStepMm`), so item 6 no longer applies to steps; a hold jog keeps short pieces and the lookahead rises from 2 to 4 (at most 600 ms of travel queued). Release, Pause and Stop job of a hold jog still send `!` then `%`, and the firmware decelerates with the axis jerk. *Corrected 2026-12-30:* letting the button go does not end a step; Pause of a step sends `!` and holds it, then Resume finishes it or Stop job ends it with `!` then `%`. Owner, verbatim: "hold to jog and step jogs are fine". *Amended 2026-12-31:* The `qr` read after each piece, the amended four-piece limit and the 200 ms keep-alive apply to a hold started on the computer, and the visible-page rules of items 1 to 3 to any jog started there. A pendant jog follows §4.5d. |
| **Residual** | Low. Overrun after a lost release is bounded by the lookahead plus the 500 ms keep-alive, plus deceleration. *Amended 2026-12-31:* On firmware before 450.09 a move from rest can start at an old, higher speed; add one more piece: at most 1250 ms of travel at the jog speed. A step runs to its end only if the link is lost (H54). |
| **Verification** | U/M: T-S89 (hold, release, focus loss, visibility, keep-alive expiry, maximum lookahead). E: jog hold and release on the fake board. H: HIL-2.2. |

### H51. Jog into an unhomed limit (NEW, Phase 2, 2026-11-02)
| Field | Content |
|---|---|
| **Cause** | Soft limits are skipped for unhomed axes (H3). The owner chose to allow jogging before homing on the bench. |
| **Rating** | S2–S3, L3 |
| **Mitigations** | The homing state is read at connect (`home`) and shown. While not homed, the jog panel shows W34 and every jog confirmation names it. **(Amended 2026-11-03, owner, OD-13.)** On the pane W34 is a "Not homed" tag whose help carries the registered text (OD-9: W1 is the only warning that stays on screen); every jog confirmation still names it in full. Jog speed is capped (5000 mm/min, and by the firmware's own `fr`). Hard limits and the E-stop remain the protection. An alarm from a limit switch stops all motion (§4.5b, ALARM). |
| **Amendment** | Amended 2026-12-28, owner: The exception for W1 in OD-9 ends. W34 and the jog confirmations are unchanged. |
| **Residual** | Medium on unhomed machines. Low once homed with `sl=1`. |
| **Verification** | U: T-S92 (the warning is part of the decision). H: HIL-2.9. |

### H52. Spindle starts unexpectedly (NEW, Phase 2, 2026-11-02)
| Field | Content |
|---|---|
| **Cause** | A mis-click on Spindle on, a double click, a stale page, or a spindle command sent while something else was planned. |
| **Rating** | S4, L2 |
| **Mitigations** | Spindle on needs C24 ("Spindle will start … Hands clear?") unless the user turned that off for this browser session (the choice is never stored). The intent is allowed only from idle with every motion precondition (§4.5b). `M3`/`M4` carry an explicit S, capped at 100000. The readouts are labelled "commanded" (TinyG measures nothing). Stop job always ends with `M5` and `M9`. *Amended 2026-12-28, owner:* Manual spindle start asks C24 until accepted once in this browser. M3 and M4 share that answer with the buttons. There is no separate opt-out. |
| **Residual** | Low-Medium: a user who switched C24 off for the session is not asked again. *Amended 2026-12-28, owner:* Manual spindle start asks C24 until accepted once in this browser. M3 and M4 share that answer with the buttons. There is no separate opt-out. |
| **Verification** | U: T-S92. E: spindle on and off on the fake board. |

### H53. Go to zero crashes Z (NEW, Phase 2, 2026-11-02)
| Field | Content |
|---|---|
| **Cause** | A rapid straight to work zero drags the tool through the stock or a clamp, or Z descends before X and Y have arrived. |
| **Rating** | S2–S3, L3 |
| **Mitigations** | For any move that includes X or Y, Z is first raised in machine coordinates (`G53 G0 Z<safe>`, never lower than where Z already is), then X and Y move (`G90 G0`), then Z descends to work 0 when Z was asked for. Each step waits for polled idle before the next. C25 shows the exact path before anything is sent. The work offset is shown next to the controls. *Amended 2026-11-03 (independent review 2026-11-03, R1):* `G53` only zeroes the offsets on edge-next; under G91 the Z word is a distance (the "safe" move goes DOWN by it) and under G20 it is inches (25.4 times too far). So the sequence first writes `G90 G21` on its own answered line, then the moves, and puts the distance mode and the units back at the end (`G90`/`G91`, `G20` when the board was in inches). *Amended 2026-11-08 (OD-23, owner: "A: no lift unless homed"):* the safe Z is `ztm − 1` only when Z was homed by a homing cycle this connection saw (per axis since the review of 2026-11-08, S2). After "Set machine zero here" (G28.3) the board also reports homed, but machine Z 0 is wherever the tool was, so `ztm − 1` can lie above the real top of travel and stall Z; a position set before this connection cannot be told apart. In those cases the safe Z is the current machine Z (Z is not lifted, never lowered), and C25 says the top of Z travel is not known. *Amended 2026-12-28, owner:* Go to zero asks C25 until accepted once in this browser and still asks whenever the hand-set position condition applies. The path calculation and motion checks remain. |
| **Residual** | Medium: a safe height that is wrong for the setup is the user's choice. |
| **Verification** | U/M: T-S91 (the order of lines, the idle wait between them, Z never lowered first). E: go to zero on the fake board. |

### H54. Connection lost mid-jog (NEW, Phase 2, 2026-11-02)
| Field | Content |
|---|---|
| **Cause** | USB unplugged, the tab crashes, or the board resets during a jog. |
| **Rating** | S3, L2 |
| **Mitigations** | The board keeps only what is queued: for a hold jog at most the lookahead (H50). *Amended 2026-11-09 (owner):* a step is one move, so a link lost mid-step lets that step finish, at most `maxStepMm` (102 mm) at the chosen jog speed; the E-stop covers this case. LOST stops the feeder at once and shows W3. The next connect is UNKNOWN; motion needs "I've checked the machine" (`positionVerify`) first. The firmware watchdog (D8 phase B) is not built and is not relied on. |
| **Residual** | Low. |
| **Verification** | M: T-S89 (LOST ends the feeder, nothing more is written). H: HIL-3.6 adapted to jog. |

### H55. Two tabs drive motion (NEW, Phase 2, 2026-11-02)
| Field | Content |
|---|---|
| **Cause** | A second tab of the same browser on the same machine. |
| **Rating** | S3, L2 |
| **Mitigations** | Only the tab that holds the machine Web Lock has a worker connection to the port. Other tabs get Pause and Stop job requests only, and the worker accepts only stop-class messages on the BroadcastChannel (§4.3), so a second tab can never jog, zero or start the spindle. |
| **Residual** | Low. |
| **Verification** | E: T-S73. |

### H56. Stale state after `!` (NEW, Phase 2, 2026-11-02)
| Field | Content |
|---|---|
| **Cause** | After a feedhold the page shows the last report, which can still say "moving" or "idle"; filtered reports may never repeat a value; a `%` sent before the hold has finished is ignored, which would leave the board held with moves queued. |
| **Rating** | S2–S3, L3 |
| **Mitigations** | Stop and release decisions use polled `stat`, `hold`, `vel` and `qr` (§4.2), never the last report. `%` is written only after two polled reads show the hold complete (`hold` 6) or the machine already at rest, and only after every G-code line this session wrote for the motion has been answered, or given up after 2 s without an answer; a status read may still be owed (no line is cut). After `%` the session waits for `hold` 0 and an empty planner before it reports "Stopped" or returns to idle; a timeout is W12 and FAULT. No message says "requested": the page shows "Paused" or "Stopped" only from polled state. *Amended 2026-11-03 (independent review 2026-11-03, R5):* a polled read counts only within its own cycle: the four reads of one cycle are kept apart from the live view, and the cycle confirms nothing unless every one of them was answered with status 0 and a number. A rejected, damaged or missing answer makes the cycle count for nothing (the count starts again, except when only the cycle's last answer is missing or damaged: then the count stays where it was; the step's deadline still runs to W12 and FAULT), so neither a cached value nor a pushed report between two answers can stand in for a read. |
| **Residual** | Low. |
| **Verification** | M: T-S90. |
### H57. A settings write lost or merged during the EEPROM stall (NEW, amendment 2026-11-02)
| Field | Content |
|---|---|
| **Cause** | A persisted write stalls the board while EEPROM is written, and bytes sent meanwhile are lost (firmware maintainer, 2026-11-02, edge-next 6ec70652). A status poll, a read or a second write sent during the stall can be lost whole or in part. The rest of the line can then join the next one, or a write can be dropped without the host noticing. |
| **Rating** | S2–S3, L3 |
| **Mitigations** | 1. **One token at a time:** `{"<key>":<value>}` and LF, one key per line (SAFETY §4.6 as amended). 2. **The session never has more than one line unanswered.** Every line, the pollers' GETs included, waits until the write's answer has arrived (`pump` waits for owed answers). 3. A second write is refused until the first is done: gate, answer and read-back. 4. **Read-back** of the key, compared at the table's precision. A write that went unanswered is `unconfirmed` (STALE), never assumed. 5. The write gate gives settings lines their own command kind (`setting`). It accepts only the exact key and value the session is writing now. |
| **Residual** | Low. The stall length is UNVERIFIED (B-EEPROM-1); the design does not depend on it. |
| **Verification** | U/M: T-S95, T-S98 (test-kit model with the stall: zero bytes lost across writes with reads queued). E: T-S99. H: HIL-4.8. |

### H58. Wrong switch type or switch mode written (NEW, amendment 2026-11-02)
| Field | Content |
|---|---|
| **Cause** | `st` (normally open or closed, one value for every input on this firmware) or a per-axis `sn`/`sx` mode is written so that it does not match the wiring. Every switch then reads as always pressed or never pressed: a limit no longer stops the machine at the end of travel, and homing never finds its switch or stops at once. A backup from another machine restored by name does the same. |
| **Rating** | S3–S4, L2 |
| **Mitigations** | 1. **High-risk confirmation (typed C5):** each change of switch type or mode is listed with its consequence in plain words, for example "Changing the switch type from normally open to normally closed when the switches are wired the other way means every switch reads as always pressed or never pressed … Test each switch after applying". Each needs its own tick and the word WRITE (schema `changeRisk`). 2. The schema's cross-key rules: all 8 switch modes known, no axis with a homing switch on both ends, at most one probe input, `st` matching a declared switch type. 3. A mandatory backup before the write, and revert. 4. W20 after the write, and the confirmation says to test each switch. The fact store is not yet wired to writes, so `switch.*` facts are not yet invalidated automatically (§4.6 step 8 as amended); until it is, the switch test is a step the user is told to do, not one that is enforced. |
| **Residual** | Medium: run cannot see the wiring. The confirmation and the switch test are the controls. |
| **Verification** | U: T-S96. E: T-S99 (the high-risk confirmation is shown and blocks until ticked and typed). H: HIL-4.9. |

### H59. Motor, axis, travel or homing settings written wrong (NEW, amendment 2026-11-02)
| Field | Content |
|---|---|
| **Cause** | Motor polarity (`po`), power mode (`pm`), the motor map (`ma`), axis mode (`am`), travel (`tn`/`tm`), soft limits (`sl`) or homing (`sv lv lb zb jh`) is written wrong. An axis then moves the other way, another axis moves, Z drops when its motor is not powered, a disabled axis ignores moves, or the machine runs past its end or homes into a hard stop. |
| **Rating** | S3–S4, L2 |
| **Mitigations** | 1. Every key in these classes is **high-risk**: its consequence is named, it is ticked one by one and the typed C5 is needed. 2. The schema refuses impossible values: ranges, enums, the hardware microstep set, and the travel rules (`tn < tm`, float32 ends and soft-limit semantics, travel.ts). 3. W20 after polarity, motor-map, scale or travel writes, until the commissioning tests run. 4. Backup and revert. |
| **Residual** | Medium, as H58. |
| **Verification** | U: T-S96. H: HIL-4.1, HIL-4.6. |

### H60. Settings written while the machine is not idle, or in inches (NEW, amendment 2026-11-02)
| Field | Content |
|---|---|
| **Cause** | A write is sent while a move, a hold or a queued plan is active, or while the board works in G20. The firmware may refuse the save but keep the RAM value: EN 106 plus `er`, TG `er` 9 with status 0 (EN-SETTINGS-GATE, TG-SETTINGS-GATE). Or a length setting can be written and read in inches. |
| **Rating** | S2–S3, L2 |
| **Mitigations** | 1. The allow-matrix allows `settingsWrite` only in an idle-class base state: IDLE_* or CONNECTED_UNKNOWN (amended), with no overlay but NEEDS_REVIEW. UNKNOWN, ORPHANED_MOTION, FAULT, STALE, READ_ONLY and LOST all deny it. 2. **Immediately before each write**, the session reads `stat`, `hold` (where the dialect trusts it), `vel`, `qr` and `unit`. Nothing is written unless stat is idle or end, hold is 0, vel is 0, `qr` equals the dialect's bench-verified `plannerBlocks`, and `unit` is 1 (G21). The matrix is asked again after the gate. 3. An `er` 106 or 9 during the write is a refusal of that write (`rejected`), never a silent success. The value is reverted with the rest. 4. run sends no G-code in the settings path: no G21 and no M400. |
| **Residual** | Low. |
| **Verification** | U/M: T-S97. H: HIL-4.2, HIL-4.3. |

### H61. Communication or identity settings written (NEW, amendment 2026-11-02)
| Field | Content |
|---|---|
| **Cause** | A setting that changes how the board answers is written: `js`, `ee`, `ec`, `ej`, `ex`, `rxm`, `jv`. Run and other senders then stop understanding the board (echo on breaks the JSON parser). Or an identity or hardware key is written (`fb`, `fv`, `hp`, `hv`, `id`, `baud`), or a read-only readout or the `rt` family: the pin map, the link or the session controls change. A restored backup carries all of these. |
| **Rating** | S2–S4, L2 |
| **Mitigations** | 1. The forbidden-write list (PN §12.4: `hv baud ex ej js=0 jv qv fd rxm rt*`, `boot`, `defa`, `se00..se29`, `jog*`) is enforced by the schema, the session and the write gate. 2. Only keys with a reviewed overlay entry can be written. `js`, `ee` and `ec` have none, so no communication setting is writable today, and the Communications view stays read-only with the reason given. 3. A restore maps by token name and skips identity keys (`fb fbs fv hp hv id baud`), readouts (`spe spc spd sps cof com`), `rt*` and every forbidden or unreviewed key, listing each with its reason. 4. If a communication key ever becomes writable, it is written after every other key, and `jv` very last (schema `orderWrites`), with a high-risk confirmation. |
| **Residual** | Low. |
| **Amended 2026-11-10 (OD-33, owner: "flow yes settle this… settle it on the bench, no button")** | Run still never writes `ex`, and no button offers to (mitigation 1 unchanged). What changes is how run lives with a board another program left on `ex=2` (RTS/CTS): it is no longer READ_ONLY. After every port open (the session's, every reconnect and the flasher's bootloader reopen) run turns RTS on with `setSignals({ requestToSend: true })` and never touches DTR; if RTS cannot be set, the port is closed and the link refused in plain words ("Run couldn’t turn on the port’s RTS line…"). The rule lives in one place, `openWithRts` (packages/machine/src/rts.ts), called by the Web Serial transport and by the fake-serial test transport. Line mode keeps the unanswered bytes far below the board's RTS marks. **Evidence (TG Firmware, B-FC-1, 450.02 on bench 3 and edge-next on bench 2):** with RTS asserted, a 296-segment circle streamed clean, 299/299 answered, ending at 0,0; with RTS released, the board held all its output (a `{stat}` GET got no answer within 2 s) and released it when RTS was asserted again. `ex` 0, 1 and 2 keep an approved session full; an `ex` that cannot be read, or any other value, stays READ_ONLY with reason flowControl (fail closed). |
| **Verification** | U/M: T-S95 (forbidden and identity keys refused at the intent and at the gate), T-S96 (ordering). OD-33: packages/machine/test/rts.test.ts (RTS on after the open, a reconnect and the bootloader reopen; DTR untouched; refused when RTS cannot be set), the flow-control cases in session-reducer.test.ts and p1-03-live.test.ts; E: tools/e2e/specs/rts-ex2.fake-serial.ts. H: HIL-3.24. |

### H62. A partial apply leaves the board between two configurations (NEW, amendment 2026-11-02)
| Field | Content |
|---|---|
| **Cause** | A multi-key apply stops part-way: a refusal, a mismatch, the link dropping or a tab closing. Some keys hold the new value and some the old, and the user may not know which. |
| **Rating** | S2–S3, L2 |
| **Mitigations** | 1. **A mandatory backup before the first write:** every allowlisted group is read and saved on this computer (`device-safety`) and offered as a download. If the backup cannot be completed, nothing is written. 2. The plan is screened as a whole before anything is written: one refused value refuses the plan. 3. **Stop at the first failure:** the remaining steps are marked "not written". 4. **Revert** writes the backed-up values back through the same path, one token at a time with read-backs. It covers every step that was written or may have been (verified, mismatched, unconfirmed, interrupted or rejected). 5. After any write, the settings are read again, and that read becomes this computer's reference. 6. Per-token results are shown during the run. |
| **Residual** | Low-Medium: a tab closed mid-apply leaves the board partly written. The downloaded backup and the drift check on the next connect (NEEDS_REVIEW) show it. |
| **Verification** | U: T-S99. E: T-S99 (fake-serial: apply, backup downloaded, read-back verified, revert). |

### H63. Settings writes reach production, or an unapproved build, before review (NEW, amendment 2026-11-02)
| Field | Content |
|---|---|
| **Cause** | A build flag, a release object or a dialect check lets settings writes run on the production origin, or on a board whose firmware is not approved. |
| **Rating** | S3, L1 |
| **Mitigations** | 1. A single phase switch, `SETTINGS_WRITES = { staging: true, production: false }`, pinned by a test. The worker derives its environment from its own origin: the production host is production, the staging host and plain-HTTP loopback are staging, and anything else has no environment and stays off. 2. `settingsWrite` has its own matrix kind, `settings`, so a later release that turns on other writes (work zero) does not turn it on. 3. Production also refuses any artifact that carries the serial transport (P1-09). 4. P1-03: the worker classifies against the signed manifest, and a board that does not match an approved build is READ_ONLY, which denies settings writes. |
| **Residual** | Low. |
| **Verification** | U: T-S100. |

### H64. Run rewrites the board's status reporting (NEW, amendment 2026-11-02, push-driven state)
| Field | Content |
|---|---|
| **Cause** | So that the page is driven by pushed status reports instead of polling, run writes the board's status report list (`{sr:{...}}`) and, where needed, `sv` (filtered reports) and an absurd `si` (above 1000 ms). The list, `sv` and `si` are saved in EEPROM, so other senders (CNCjs, ChiliPeppr, scripts) see the change, and a persisted write stalls the board while EEPROM is written (H57). A list that does not carry what run needs leaves the page without position or spindle and coolant updates. |
| **Rating** | S1–S2, L3 |
| **Mitigations** | 1. The owner decided that run may set the list (2026-11-02). It is written **only when the board's list differs** from what run needs (stat, hold, line, vel, feed, unit, coor, dist, work and machine position X, Y, Z, A, the spindle and coolant readouts, and the active tool `tool`; *amended 2026-11-10, owner, OD-34:* `tool` added, 22 fields, within TinyG's 30 and the 254-byte line), `sv` only when it is not 1, `si` only when absurd; the firmware also compares before it writes EEPROM. 2. One line at a time, each answered before the next (no line is sent during the EEPROM stall), each followed by a read-back GET; a refusal or a read-back that differs is recorded and shown, never assumed. 3. Its own command kind in the write gate (`report`): only the exact shapes, only the step in progress, only run's fields, never a `ram` key, and its own matrix kind (`reports`, `configureReports`) that is on only with the Phase 2 release (bench and staging), never in a read-only release, never to a READ_ONLY (unapproved) board, never under ORPHANED_MOTION, STALE or FAULT, and never in ALARM (the firmware refuses SETs while alarmed; the session configures after Clear alarm). 4. The change is said in plain words in the Run view and the session log (W35; W36 for `sv` and `si`). 5. The heartbeat (`{"rt":{"hb":N}}`, N whole seconds 1 to 60; run sends 1, amended 2026-11-02) is RAM only and off at every reset; it is turned on only when `{"rt":null}` answers. 6. A RAM-only write mode was designed with the firmware maintainer and is parked; the seam is the one function that builds the steps. |
| **Residual** | Low: another sender sees a longer list and `sv` 1. Nothing moves. |
| **Verification** | U/M: T-S101 (written only when it differs, read back, never `ram`, the gate shapes), T-S107 (the test-kit report model). H: HIL-1.13. |

### H65. Homing with a wrong switch configuration (NEW, amendment 2026-11-02)
| Field | Content |
|---|---|
| **Cause** | G28.2 drives each axis toward the switch its settings name. A switch set on the wrong end, the wrong switch type (`st`), a switch that is not wired, a reversed motor or a wrong motor map (H59) sends the axis the wrong way or past its switch. |
| **Rating** | S2–S3, L2 |
| **Mitigations** | 1. Run offers homing only for an axis whose settings, as read this session, have exactly one homing switch (mode 1 or 3), a search velocity above 0 and an enabled axis; any other axis is refused with the reason, and nothing is sent. 2. C4 names the axes and says that the machine moves each toward its switch, with the search distance from the controller's settings. 3. Pause and Stop job work during homing: Pause ends the homing (`!`, then `%` once held), Stop job runs the flush sequence; afterwards the axes read not homed. 4. The end of homing is confirmed by two polled reads, then `hom`, `home`, `mpo` and `pos` are read back; IDLE_HOMED only when every configured motion axis has current switch-homing evidence from this connection. 5. After a switch write, W20 and the switch test (H58). *Amended 2026-12-28, owner:* Homing asks C4 until accepted once in this browser. The answer covers later axis choices. Each request still checks the configured axes. |
| **Residual** | Medium: run cannot see the wiring. The hardwired E-stop and the hard limits are the controls. |
| **Verification** | U/M: T-S104. H: HIL-2.15. |

### H66. Homing crashes into a hard stop (NEW, amendment 2026-11-02)
| Field | Content |
|---|---|
| **Cause** | The search travels up to `|tm − tn| + lb`. A switch that does not trigger (broken wire, wrong polarity) or travel larger than the machine lets the axis reach its mechanical end at the search velocity. |
| **Rating** | S2–S3, L2 |
| **Mitigations** | 1. C4 states the search distance computed from live values. 2. Pause and Stop job stay in their fixed place, prominent while homing. 3. The bench motors are unloaded on a fixture (§9.1); the temporary search cap is Phase 4 (§4.5a). 4. Homing is never started on its own: only from the confirmation. *Amended 2026-12-28, owner:* Homing asks C4 until accepted once in this browser. The answer covers later axis choices. Each request still checks the configured axes. |
| **Residual** | Medium until the Phase 4 temporary cap ships. |
| **Verification** | U: T-S104 (confirmation text and refusals). H: HIL-2.15. |

### H67. Set machine position (G28.3) puts the wrong position in place (NEW, amendment 2026-11-02)
| Field | Content |
|---|---|
| **Cause** | G28.3 sets the machine position here without moving and marks the axes homed, so soft limits and every later move trust it. Used on a machine that has switches, or with the tool somewhere else than where the user believes, every machine-coordinate move (go to zero's safe Z, soft limits) is wrong by the error. |
| **Rating** | S2–S3, L2 |
| **Mitigations** | 1. Offered as the alternative when homing is not configured, behind C26, which says to use it only on a machine without switches and that a wrong spot makes the travel limits and every later move wrong. 2. Its own matrix intent (`setMachinePosition`), allowed from idle and from UNKNOWN (it is a way out of UNKNOWN), never under any other overlay. 3. The new position and homing state are read back; UNKNOWN clears only when the board reports X, Y and Z homed. *Amended 2026-12-28, owner:* Set machine position asks C26 until accepted once in this browser. Each request still needs an explicit action. |
| **Residual** | Medium: the user decides where zero is. |
| **Verification** | U/M: T-S105. H: HIL-2.16. |

### H68. A temporary offset (G92) is mistaken for a saved one, or forgotten (NEW, amendment 2026-11-02)
| Field | Content |
|---|---|
| **Cause** | G92 shifts the work coordinates without saving anything: a reset or a program end clears it, and while it is in force the saved work offset (G54..G59) is not what positions are measured from. A user who forgets it, or expects it after a reset, sends the tool to the wrong place. |
| **Rating** | S2, L3 |
| **Mitigations** | 1. Shown apart from Set work zero, labelled temporary, with C27 saying it is not saved, that a reset or program end clears it, and that Clear temporary offset (G92.1, C28) removes it. 2. The active offsets are shown: the active system with its saved offset, the temporary offset when non-zero, and the total. 3. Each change is read back (`g92`, `ofs`, `pos`). 4. Set work zero is G10 L20 in the active system (saved, C16) and never G92. Outside a job it takes a G92 off the board first. *Amended 2026-12-28, owner:* Setting or clearing G92 and selecting G54 through G59 no longer ask C27, C28 or C29. The active offsets remain visible. Set work zero also acts directly without C16. 5. *Amended 2027-01-01, owner:* After Stop job Run takes the G92 off (`G92.1`), as the program end of a finished job does. |
| **Residual** | Low-Medium. |
| **Verification** | U/M: T-S106. E: the offsets panel. H: HIL-2.17. |

### H69. Push-driven state: a short state missed, or a quiet link taken for a live one (NEW, amendment 2026-11-02)
| Field | Content |
|---|---|
| **Cause** | Pushed status reports are change-filtered and sampled when they print, and only one is pending at a time, so a state that comes and goes between two reports never appears (firmware maintainer, report.c). An idle board says nothing, so silence alone cannot tell a quiet board from a dead link. |
| **Rating** | S2–S3, L3 |
| **Mitigations** | 1. Pushed values drive the display only; every decision (the release and stop sequences, the idle gate before a settings write, the end of homing, the hold check before `%`) keeps its confirming polled reads (§4.2, item 35). *Amended 2026-11-03 (independent review 2026-11-03, R5):* a decision reads the values of the poll cycle that just completed, never the live view the pushed reports also write to, and only a cycle whose four reads all succeeded counts (H56). 2. A persistent state always appears within about `si` ms, and a pushed report never reflects a write before that write's answer. 3. The heartbeat gives a line every `hb` ms while nothing else prints: no report, heartbeat or answer for the silence window (3 s) is STALE, shown as "No reports from the board" (W4), which blocks every new intent but the stop class. Without the heartbeat the watchdog asks once after 5 s of silence (§4.2). (*Amended 2026-11-02*: the heartbeat is silent while the machine is held, dwelling or has moves queued without stepping, and no report is due then, so in those states the window ends with one ENQ, else a `stat` GET, and STALE only if it goes unanswered for 2 s; never while steps move, §4.2.) 4. The full state is read once at every connect and reconnect, and every value run changes is read back once. 5. (*Amended 2026-11-02*, edge-next `93a723b8`.) The feed-limit push lines `{"fs":{...}}` and `{"fl":{...}}` (EN runtime.c:295-489) are pushed lines like the heartbeat: no `r`, no footer. They count as proof of life only: never an answer, never the ENQ acknowledgement, never a report of motion, so they cannot consume an owed answer, raise ORPHANED_MOTION or an unexpected-response FAULT, in any state. run never turns the push on (`rt` `fi` is forbidden as a write), but it is a RAM setting another host may have left on until the next reset; an `fs` with `"x":1` carries totals known to be short. |
| **Residual** | Low. |
| **Verification** | U/M: T-S102, T-S103, T-S108. H: HIL-1.13. |

### H70. The stream continues after a refused line (NEW, Phase 3, 2026-11-03)
| Field | Content |
|---|---|
| **Cause** | The board answers a job line with a non-zero status (outside the soft limits, an M code it does not support, not accepted now). The line did not run, but a sender that keeps streaming runs the rest of the file without it: a missing Z retract or a skipped move can drive the tool through the stock or a clamp. |
| **Rating** | S2–S4, L2 |
| **Mitigations** | 1. Every job line gets its own answer, matched in order in the data queue (control answers are matched apart, §4.4a). 2. On the first refused line the session stops feeding at once and writes `!`; the job is held at that line (`refused`). 3. The status is shown in plain words with the file line and its text (W38). 4. The user chooses Stop job (the flush sequence) or "Skip line and continue", which needs C33 and a confirmed hold. 5. Later refusals of lines already queued are recorded in the job's events. 6. A damaged line (status 13 with `er` 13) stays a FAULT (H9). 7. *Amended 2026-11-03 (independent review 2026-11-03, R4):* a refusal answered while the job is pausing or paused (a line the board had queued before the hold) makes the job `refused` as well: the hold already asked for is the refusal's hold, a plain Resume is denied, and the page keeps the refusal card (W38) until the line is skipped (C33) or the job is stopped. |
| **Residual** | Low-Medium: lines already queued on the board (at most the free slots less the reserve) still run after the refused one. |
| **Verification** | U/M: T-S111. E: T-S118 (a refused line on the fake board). H: HIL-3.19. |

### H71. Connection lost or the tab closed mid-job (NEW, Phase 3, 2026-11-03)
| Field | Content |
|---|---|
| **Cause** | USB unplugged, the tab closed, crashed, slept or was discarded while a job streams. |
| **Rating** | S4, L3 |
| **Mitigations** | H1 applies. In line mode at most the free line slots less the reserve (12 headers less 2 on edge-next) are buffered beyond the planner, and every line is bounded by the queued-motion ceiling (§4.7 step 6a), so the motion after loss is bounded. LOST ends the job (`failed`, "The connection was lost at line N"), nothing more is written, and the next connect is UNKNOWN. W5 is shown before Start and while the job runs, with the queued travel bound and time from the job (W5-style warnings stay for hiding the tab and sleep). STALE for 5 s while lines go out is a liveness FAULT: `!`, then the flush sequence after the 20 s grace period unless the user stops first (W33). A board left in line mode is put back at the next connect (H77). *Amended 2026-12-28, owner:* The start dialog and the Run notes no longer show W5. Neither is a mitigation for host loss. The queued motion limit and the response to a lost connection are unchanged. |
| **Residual** | Medium, as H1: the spindle stays in its last state after the queue drains. |
| **Verification** | M: T-S114. E: T-S118. H: HIL-3.6, HIL-3.20. |

### H72. The controller resets mid-job (NEW, Phase 3, 2026-11-03)
| Field | Content |
|---|---|
| **Cause** | A brown-out, the reset button, a watchdog. The board prints SYSTEM READY again; everything queued is gone, positions and homing are lost, and outputs float during the reset (W16). A sender that does not notice would stream the rest of the file into a board that no longer knows where it is. |
| **Rating** | S3–S4, L2 |
| **Mitigations** | Any banner after Ready is a FAULT (H19) and UNKNOWN. A job then ends at once (`failed`) with W40, the job lines still owed are dropped, and nothing more is written. Resume is never offered after a FAULT. After a board restart the position is trusted again only by Home or Set position, never by "It hasn't moved". |
| **Residual** | Low. |
| **Verification** | M: T-S114, T-S115 (the model's banner while lines are queued). E: T-S118. H: HIL-3.21. |

### H73. The job runs from the wrong work zero, or unhomed (NEW, Phase 3, 2026-11-03)
| Field | Content |
|---|---|
| **Cause** | The board's G54 offset is not where the user planned the job (an earlier job, a G92 left behind, another program). Or the machine is not homed, so soft limits do not protect it. The job then cuts in the wrong place, into a clamp or past an end. |
| **Rating** | S2–S4, L3 |
| **Mitigations** | 1. The file is sanitised with the board's live offsets, position and modes; a move whose length depends on something not read is blocked (§4.7). 2. The Run list on the Job page shows **plan versus board** work zero, warns when they differ and needs C31 to start with the board's. 3. Start needs the machine homed, or C36 ("I've checked the machine"). After a board restart or a position in doubt the session refuses it until every zero the file uses is set again (§3): "The board restarted. Set X, Y and Z zero again." or "The position was in doubt. Set X, Y and Z zero again." 4. The session checks the confirmations again before PREAMBLE. 5. C30 names the work zero and the spindle. *Amended 2026-12-28, owner:* C30 names the work zero and spindle only when a start confirmation applies. The comparison and session checks still apply to every start. |
| **Residual** | Medium: run cannot see the stock. |
| **Verification** | U: T-S117 (the start preconditions). E: T-S118. H: HIL-3.22. |

### H74. The spindle is on during a tool change, or the resume moves through the stock (NEW, Phase 3, 2026-11-03)
| Field | Content |
|---|---|
| **Cause** | M6 only stores the tool number on TinyG; the machine keeps cutting with the spindle on (H23). After a manual change the user has jogged away; the next line moves straight back from there, possibly through the work. Or the spindle stays off after the change because the file does not start it again. |
| **Rating** | S4, L3 |
| **Mitigations** | 1. Feeding stops before the M6 line; every answer and two polled reads at rest come first. 2. run writes `M5` and `M9` itself; the card says the spindle and coolant are off (W37) and only Resume, Stop job, a jog and the Z re-zero are offered. *Amended 2026-11-03 (independent review 2026-11-03, R6):* the card, its message and the change-ready state (Resume, jog, re-zero) are shown only once `M5` and `M9` have each been answered with status 0 (job phase `outputsOff` until then, with nothing offered but Stop job); a refused or unanswered shutdown line ends the job with "the spindle and coolant may still be on: use your E-stop" and the Spindle off control stays available. 3. On Resume, if the machine moved, run raises Z in machine coordinates to at least where it was, returns X and Y to where the job stopped, then sends the M6 line itself. *Amended 2026-11-03 (R1):* the return is `G90 G21` on its own answered line, then the two `G53 G0` moves, then the job's own distance mode and units put back (`G90`/`G91`, `G20`/nothing), before the spindle and the M6 line; Resume is refused when those modes are not known. 4. When the spindle was on and the file does not start it again before its next move, the Resume button names it (C35) and run starts it (and the coolant it had) before going on. 5. A jog during the change restores the job's distance mode, not G90. *Amended 2026-11-08:* the job's units and distance mode in 3 are read with `unit` and `dist` GETs at the stop, before `M5`, and the jog in 5 reads them before its first line; neither is taken from the live view (§4.5b, 2026-11-08). *Amended 2026-11-08 (Set zero at a tool change):* the re-zero in 2 is Z only: the session refuses Set work zero at a tool change unless the axes are exactly Z ("At a tool change only Z can be re-zeroed, for the new tool's length."), writes it to the system whose Z zero the file next moves by (the active one when no line before the next tool change does), refuses it when the file uses more than one before the next tool change, or when a line before the next cut by that zero changes the tool length in Z (G43.1, or G49 while one is in force) or writes that system's Z offset (G10 L2 or L20), naming the line; Resume without a zero stays allowed there, and is refused when a zero was set all the same; relative moves and G53 use none, and the page offers only the Z zero there (X, Y and A, Go to zero, the temporary offsets and the coordinate system are disabled with their reasons; Go to zero, G92 and G54..G59 are refused there by the matrix too). A zero counts only for the lines up to the next tool change: when no line before it moves by a Z zero, the zero goes to the active system, and a cut in another system after that next tool change needs its own zero. An X, Y or A zero would shift the rest of the job, which was checked at Start against the old offsets. After a Z re-zero, Resume checks the lines from the change on against the travel with the new offset, replayed from the values read at Start (H3 as built, OD-24, review M1): a check that cannot run exactly or blocks a line refuses Resume, as does a move past the travel of an axis homed this connection, a limit or position not read, and a move past the travel of an axis not known when no C40 was given at Start (Stop job is the way out); with C40 given at Start, that last case is said in the job's events. A is not jogged at a tool change (Resume returns X, Y and Z, not A; review N2). *Amended 2026-12-31:* where the job stopped, in 3, is read with an `mpo` GET at rest after `M5` and `M9` are answered, and the end of a jog is read the same way; neither is taken from a pushed report, and until each is known the card or Resume waits. *Amended 2026-12-31, owner:* The first tool change of a run is not a stop when the person confirmed at Start that its bit is already in the spindle (C42). All of this must hold, else Run stops as above: it is the file's first M6 and names its tool number on that line; that number is the one confirmed; no line up to and including it moves the machine or turns the spindle or coolant on; the board reported the spindle and coolant off at Start; the tool is in the tool table and the file does not describe it differently. The M6 line is then sent like any other job line, so the reported `tool` stays truthful. The confirmation is for one run on one connection: the next Start asks again. A Pause before that M6 ends the confirmation. Every later tool change stops, also one for the same tool. |
| **Residual** | Medium: the Z height the job continues from after a re-zero is the user's setup. |
| **Verification** | U/M: T-S112. E: T-S118. H: HIL-3.5, HIL-3.18. |

### H75. A breakpoint on a line already queued (NEW, Phase 3, 2026-11-03)
| Field | Content |
|---|---|
| **Cause** | Lines in the board's buffers cannot be recalled. A breakpoint set on one of them would not stop the job, and a user who trusts it reaches in. |
| **Rating** | S3, L2 |
| **Mitigations** | 1. A breakpoint takes effect only on a line not yet sent: feeding stops before it and the queue drains (no feedhold), then "Stopped at breakpoint · before line N" (W43). The title and the spindle tile show whether the board reports the spindle on or off now. 2. A breakpoint set on a line already queued is reported at once with W41 in the job's events and next to the G-code list. 3. Breakpoints never gate Pause or Stop job. 4. If the person switched the spindle off at a breakpoint or a program stop and the file has it on, the button reads "Resume, spindle on". One press sends the file's own M3 or M4 with its speed, and only then the next line. The button ignores a press in its first second. If the speed is not known, Resume is refused. A paired phone cannot give this Resume. |
| **Residual** | Low. |
| **Verification** | U/M: T-S113. E: T-S118. |

### H76. The line-buffer slot accounting is wrong (NEW, Phase 3, 2026-11-03)
| Field | Content |
|---|---|
| **Cause** | A sender that writes more lines than the board has free line slots overruns its receive ring (E162 damaged lines) or starves its control lines, so `!`, `%` and the polls that confirm a stop wait behind job lines. Counting a pushed report, a heartbeat or an `fs`/`fl` line as an answer would make the count drift. |
| **Rating** | S3, L2 |
| **Mitigations** | 1. Streaming only in line mode (footer revision 3) on edge-next; refused otherwise. 2. A job line is written only while the last footer's `f[2]` less every job line still owed leaves more than 2 slots (the reserve for control lines); the count only over-estimates. 3. Only `r` answers are counted, matched in order in two queues (data lines, control lines: the board serves control lines first); pushed `sr`, `qr`, `hb`, `fs` and `fl` lines are never answers. 4. Job lines have no answer timeout (a line can wait for planner room); liveness comes from reports and the watchdog. 5. After `%` the lines still owed are marked late (the board dropped them). 6. Each job line passes the write gate as exactly the sanitised line at its index. |
| **Residual** | Low. |
| **Verification** | U/M: T-S109 (never more owed than the slots less the reserve), T-S115. H: HIL-3.1. |

### H77. The line mode is left changed for other senders (NEW, Phase 3, 2026-11-03)
| Field | Content |
|---|---|
| **Cause** | `rxm` is saved in EEPROM and changes the footer every sender sees: character mode answers `[2, status, bytes]`, line mode `[3, status, free lines]`. A character-counting sender (CNCjs and others) left in line mode mis-paces, and blank lines are handled differently. |
| **Rating** | S2–S3, L2 |
| **Mitigations** | 1. **Decision (2026-11-03, the firmware maintainer's guidance): run restores.** Job preparation reads `rxm`; only if it is not 1 it writes `{"rxm":1}` through its own reviewed intent (`lineMode`, never a settings write), reads it back and streams only once the footer is revision 3 (W39 says so). 2. When the job ends (done, stopped, failed and recovered), run writes back the value it found, only if it differs, and reads it back. 3. *Amended 2026-11-03 (owner): only what run changed.* From the moment the job's `{"rxm":1}` is queued until the value it found reads back, the session marks the change pending, and the page keeps a record per board in this browser (`device-safety` `rxm/<board id>`: the value found and "changed by run, not yet put back"). If the page closes or the cable is pulled mid-job the board may stay in line mode; at the next connect from this browser, a board in line mode (footer revision 3) outside a job with a pending record is put back to the recorded value, and run says so (W44) and logs it. With no pending record, rxm is left exactly as found and only logged: the edge-next factory default is rxm 1 (settings_default.h:74), and a board in line mode is its owner's choice. A pending record on a board found in character mode is cleared without a write. 4. `rxm` stays on the forbidden list for settings writes (H61). |
| **Residual** | Low-Medium. A board run left in line mode (a crash mid-job) stays in line mode if the next connect is from another browser, or after this browser's site data was cleared; a character-counting sender then mis-paces until someone sets `rxm` 0. The record is written from the session's state as it changes, so a tab that dies within moments of the `{"rxm":1}` write may leave no record. |
| **Verification** | U/M: T-S116. E: T-S118. H: HIL-3.23, HIL-4.7. |

### H78. Feed-limit summaries read as causes (NEW, Phase 3, 2026-11-03)
| Field | Content |
|---|---|
| **Cause** | The feed-limit counters (`fs`) show time below programmed feed by constraint; read as proven causes they can mislead a user into unsafe feeds or speeds. |
| **Rating** | S1–S2, L2 |
| **Mitigations** | The window is opened only for a job and only where `{"rt":null}` lists `fi`; the summaries are display only, in observational words ("time spent below programmed feed, by what was limiting it"), a summary with `x` 1 is shown as a lower bound, and nothing is changed by them. **(Amended 2026-11-03, firmware 450.01 spec.)** run reads format v1 only (another version is ignored, said once), differences consecutive summaries per window epoch, shows the executing move's percent of F as what the `fl` push said (rate-limited and coalesced, never a measurement), and words each cause as the maintainer's spec gives it (MACHINING_ASSISTANT appendix). It never infers starvation or its cause, a specific axis, a feed override or machine health from these frames; the `qr`-based hint is worded "observational: the planner ran out of motion; the cause is not reported by this firmware". |
| **Amendment** | **(2026-11-05, firmware maintainer, bug N66.)** On edge-next 5f0e84cf, feedholds while `fi` is on can leave the motors two steps from the reported position with no error (bench 2, 4 of 4). run's Pause is a feedhold, so the window is **not opened in any release** (`Release.feedAccounting`, absent everywhere) until a firmware build with the fix is approved; it is then turned on for that build only. T-S114 runs with the flag on in tests; a test checks no `fi` line is sent without it. **(Corrected the same day, firmware maintainer.)** The cause is the final-waypoint rebuild every shipped TinyG has (master 440.x, 450.01, edge-next to 5f0e84cf), not `fi`: `fi` only changes timing, and the drift can occur without it. It is 1-2 steps after a long job, more likely with holds, and does not accumulate: an accuracy limit, not a motion hazard, so jobs are not blocked on any build. Users get a known-issue note ("the position may end a step or two off after long jobs, especially with pauses") until the fixed build: fb 450.02 and later (edge-next keeps reporting 450.01 after the merge, so only the 450.02 tag identifies the fix). **(2026-11-05, 450.02 released, edge-next a7489b79.)** Feed accounting is sent again for boards reporting fb 450.02 or later (`feedAccountingSafe`); earlier builds still get none. |
| **Step 3 amendment (2026-11-10)** | Firmware c7f9b7e2 adds fs v2 (seventh cause: command boundary), fl g=1 (input pending) / g=2 (no known input), and opt-in fg paired with fs by e/q. The job sends exactly {"rt":{"fg":1}} only when the connect probe lists fg and the fi window is opened; it sends fg=0 when finishing, because reset alone clears the opt-in. These are RAM reporting writes only, admitted by the closed write grammar only as the session's queued jobRuntime line with the fg capability. Unknown keys are ignored. A missing/malformed/unpaired report never supplies a diagnosis. The UI may distinguish reported no-input gaps from reported machine limits, without inferring a cause from qr or v1 alone; input-pending gaps are labelled separately. fg x applies to its own counters. None of these observations changes motion, approval, Pause or Stop. |
| **Residual** | Low. |
| **Verification** | U/M: T-S114 (the window). E: the Live job tab. |

### H79. Wrong image or wrong part flashed (NEW, firmware update, 2026-11-03)
| Field | Content |
|---|---|
| **Cause** | A `.hex` for another board or part, a damaged or truncated download, an HTML page saved as `.hex`, a bootloader image, or a release for another hardware version. A board that runs code built for another part or pinout can switch outputs and drive motors unpredictably. |
| **Rating** | S2–S4, L2 |
| **Mitigations** | 1. A signed release's `.hex` must match the SHA-256 and size the verified release list names, checked in the page and again in the machine worker before anything is parsed. 2. Strict Intel HEX (record checksums, known record types, exactly one end record, no overlaps, a reset vector at address 0, no xboot install marker). 3. The release must name this board's hardware version and the part `x192a3`; the bootloader's signature (`s`), program id and block size must match the part before anything is read or written. 4. An image for the test kit's simulated board (`simulatorOnly`, hardware version 99) is refused unless the port is the simulated one. 5. The version check after the reconnect. |
| **Residual** | Low for signed releases. Custom firmware: see H85. |
| **Verification** | U: T-S120, T-S122. M: T-S121 (wrong signature). H: HIL-5.8. |

### H80. Interrupted flash: the board has no complete application (NEW, firmware update, 2026-11-03)
| Field | Content |
|---|---|
| **Cause** | USB pulled, the tab closed or crashed, the computer slept, a lost byte or a write refused mid-flash. Without care the board would start a half-old, half-new image. |
| **Rating** | S2–S3, L2 |
| **Mitigations** | 1. **Stub page 0 first**: page 0 is written as `jmp 0x30000` before any other page, and the real page 0 only after every other page read back right; until then any reset or window timeout jumps straight back into xboot, which survives every failed flash. 2. Lost or damaged replies are retried after a resync through xboot's watchdog reset and its entry window, at most 3 times per step and 8 per run. 3. **Recovery**: "Unplug the USB cable and plug it back in now" (W49) with a countdown while run sends ESC; the same image is flashed again. 4. W11 and W28 stay shown from the start of the flash until the restore. 5. The pending-restore record is written before the flash starts (H81). |
| **Residual** | Low-Medium: an interruption while the real page 0 is being erase-written (a few milliseconds) can leave a board that needs a programmer (W11). The xboot watchdog period and the window timings are xboot's configured values, not measured (B-FL-WDT). |
| **Verification** | M: T-S121 (interrupted write, recovery). E: T-S127. H: HIL-5.1, HIL-5.9. |

### H81. Settings lost, or the new firmware's defaults used, after an update (NEW, firmware update, 2026-11-03)
| Field | Content |
|---|---|
| **Cause** | A firmware with another EEPROM layout loads its defaults on first boot (bench: 450 to 440.21 and back); `e` would erase every setting (never sent, H83). The machine then runs on factory travel, homing, switch and polarity settings. |
| **Rating** | S3–S4, L3 |
| **Mitigations** | 1. A settings backup, token by token, is taken and stored before the bootloader is entered, plus a raw EEPROM read in the bootloader. 2. After the reconnect the worker compares the live settings with that backup; if anything differs the restore is **required** (W45) and goes through the settings write path with read-backs, writing only the backup's values for the keys that differ. 3. Until it reads back right, the worker refuses jobs, jog and every other settings write for that board. Only after verified restore may the worker accept the single-input exception in H82. 4. The pending-restore record (`flashRestorePending/<board>`, device-safety) forces the check again after a reload. 5. Mains isolation (C6, W28) as before. |
| **Residual** | Low. A browser whose site data was cleared mid-update loses the pending record; the downloaded and stored backups remain. |
| **Verification** | U/E: T-S126, T-S127. H: HIL-5.10. |

### H82. Switch settings changed by an update (NEW, firmware update, 2026-11-03)
| Field | Content |
|---|---|
| **Cause** | The switch type (`st`) and the per-axis switch modes are among the defaults a new layout loads (bench: the Z-min switch changed). A limit switch that reads inverted no longer stops the machine, and homing runs into the end. |
| **Rating** | S3–S4, L2 |
| **Mitigations** | After a restore, or with no difference but switch or homing keys among what had changed, the **switch check** is required: "Check your limit switches. The update changed the switch settings." (W46). During this check only, a local member may explicitly mark an unfitted homing-only input “Not fitted” and disable that one input (mode 1 to 0) through Board settings with C5 high-risk review. Require the normal write gates, verified restore, the same board, a backed-up and freshly read mode of 1, and a fresh open input at dispatch and write. Never disable a limit, combined or probe input this way. Keep the original backup. Persist the pending change before writing and accept it only after verified read-back of 0. Bind the verified exception to this board, update and key across reloads without altering the backup. On doubt or interruption keep the lock. Re-read all modes, discard prior observations and require fresh open and closed reads in this worker for every remaining enabled input before explicit completion. Keep homing trust revoked. No job or jog while locked. |
| **Residual** | Medium: run cannot see which physical switch the user pressed. |
| **Verification** | U/E: T-S126, T-S127. H: HIL-5.10. |

### H83. Chip erase (`e`) sent by mistake (NEW, firmware update, 2026-11-03)
| Field | Content |
|---|---|
| **Cause** | xboot's `e` erases the whole application section and all of EEPROM: every setting is gone. A bug, a copied avrdude habit or a stray byte could send it. |
| **Rating** | S3, L2 |
| **Mitigations** | 1. The client's command set is closed and has no erase: `e` is unrepresentable (no `Command` variant; the encoder refuses anything else). 2. `FrameGuard` in the bootloader link refuses any write whose command byte is `e`, `l` (lock bits), `D`, `c`, `C`, `m` or `A`, and any frame that is not exactly one allowed command. 3. Pages are erase-written by block writes, so no erase is ever needed. 4. The test kit's xboot models `e` honestly and counts it; every flash test asserts the count stays 0. |
| **Residual** | Very low. |
| **Verification** | U: T-S121 (property test over arbitrary bytes). M: T-S121. |

### H84. The bootloader overwritten (NEW, firmware update, 2026-11-03)
| Field | Content |
|---|---|
| **Cause** | An image that reaches 0x30000 or above, or a page address computed wrong. Without xboot the board can only be recovered with a programmer. |
| **Rating** | S2–S3, L1 |
| **Mitigations** | The HEX parser refuses any byte at or above 0x30000; the page plan covers 0x00000-0x2FFFF only; the client refuses a page write that would reach the boot section; the frame guard tracks xboot's address register and refuses a block write at or above it. Code, EEPROM and bootloader protection are off in this xboot build (XB conf/x192a3.mk), so run's guards are the protection. |
| **Residual** | Very low. |
| **Verification** | U: T-S121, T-S122. |

### H85. Unsigned custom firmware flashed (NEW, firmware update, 2026-11-03)
| Field | Content |
|---|---|
| **Cause** | The user flashes their own build. Nobody reviewed it; it may mis-handle outputs, limits or stops. |
| **Rating** | S3–S4, L2 |
| **Mitigations** | Labelled "unsigned custom firmware" with W47 and the explicit C37 (and C6); the same strict HEX and part checks (H79, H84); backups always first; after the update the board is READ_ONLY (not on any approved list) unless the user trusts it (H87). |
| **Residual** | Medium: a trusted custom build is the user's responsibility. |
| **Verification** | U: T-S120, T-S123. E: T-S127. |

### H86. Unsigned or forged release list (NEW, firmware update, 2026-11-03)
| Field | Content |
|---|---|
| **Cause** | A release list edited on the server, a list signed for staging served on production, a stale list, or test images offered for real boards. |
| **Rating** | S3–S4, L1 |
| **Mitigations** | The list is Ed25519-signed per environment under a compiled-in release key authorised for that environment, with its own signing prefix, an issue and an expiry time; the machine worker verifies its own bundled copy, never the page's. Production has no entry until the owner signs one with the release key. Simulator images are marked and refused on real ports; they are listed for hardware version 99 only. |
| **Residual** | Low (the release key itself: H46). |
| **Verification** | U: T-S120. |

### H87. A custom build trusted by mistake, or trust applied to the wrong board or image (NEW, firmware update, 2026-11-03)
| Field | Content |
|---|---|
| **Cause** | "Trust this build on this board" makes a custom build count as approved, so motion, jobs and settings writes become possible on it. Applied to another board, another image, or a build reflashed by another program, it would approve something nobody chose. |
| **Rating** | S3–S4, L2 |
| **Mitigations** | 1. Offered only for custom firmware this browser flashed onto this board, behind C38 naming the board and the image's SHA-256. 2. The record is per board id and per image SHA-256, stored in device-safety on this computer only (never synced), and sent to the worker at Connect only while this browser's installed-image record for that board is that same image. 3. The worker adds it as an approval restricted to that one board id, only where the flasher switch is on (never production). 4. The machine strip shows W48 for as long as it is in use. 5. Revocable in Board → Firmware (owner, 2026-11-09; it was the Firmware & Backups hub). |
| **Residual** | Medium: a later reflash by another program of a build reporting the same `fb` cannot be told apart (the same limit as `fbs`-less manifest entries). |
| **Verification** | U: T-S123. E: T-S127. |

### H88. Two tabs flash, or a tab drives the board while another flashes (NEW, firmware update, 2026-11-03)
| Field | Content |
|---|---|
| **Cause** | A second tab sends commands to a board in its bootloader, or starts a second flash. |
| **Rating** | S2–S3, L1 |
| **Mitigations** | Only the tab whose worker holds the port (the machine Web Lock, H55) can flash; the worker refuses a second flash, a Connect and a Disconnect while one runs; other tabs only send stop requests, which reach a session that has no link during the flash. |
| **Residual** | Low. |
| **Verification** | U: T-S126. |

### H89. Another board flashed by mistake (NEW, firmware update, 2026-11-03)
| Field | Content |
|---|---|
| **Cause** | Two boards on one computer, a re-plugged cable, or the wrong port chosen. |
| **Rating** | S2–S3, L2 |
| **Mitigations** | The flasher reopens exactly the port the session used (the selector confirmed at Connect, with its full grant snapshot); C6 names the board id and the builds; a firmware backup goes back only on the board it was read from; a signed release only on its hardware version; the post-flash lock is keyed by board id and the version check reads the board after the reconnect. |
| **Residual** | Low-Medium: two boards with the same id and hardware version (H38) rely on the user. |
| **Verification** | U: T-S123, T-S126. |

### H90. Touch plate probe: a missed contact, a wrong zero, or a plate left under the tool (NEW, Probe Z, 2026-11-07)
| Field | Content |
|---|---|
| **Cause** | 1. With a normally open plate (`prbp` 0) a lead that falls off reads as an open plate: the board cannot tell, and Z drives to the depth limit into the plate or the work. 2. The board stops with a normal hold after contact and reports the position after the stop, not at the trip, so a zero taken from the report is low by the stop distance. 3. The report's frame changed (450.02: work coordinates in current units; 450.03: machine mm), so a zero computed from it can be wrong by an offset or a unit factor. 4. Any edge on the input counts as contact, whatever caused it. 5. The spindle is left alone by the probe cycle, and a hand is at the tool for the touch test. 6. A plate left on the work after the probe is under the tool when the job or the spindle starts. 7. Pause cannot pause a probe: a hold ends the cycle, and with no contact that is ALARM 250. |
| **Rating** | S2–S3, L3 |
| **Mitigations** | 1. A depth limit chosen from presets with a custom value up to a hard maximum, and a probe feed chosen from presets with a custom value up to a hard maximum; the calculated stop distance at the board's `zjh` must not exceed its limit (§4.5c). The Ready text (C39) says that a lead that comes off is not detected. 2. A live touch test before every probe: the input must read inactive, then active while the owner touches the plate to the tool, then inactive again; the pass lapses after 2 minutes, on any position change and on any state change. 3. Zero only from `e`=1 at rest, with `G10 L20 P<n> Z<thickness − stop distance>` in G21, which does not depend on the report's frame; never from the reported position, never with G92, never after Pause or Stop job was pressed. 4. Probing is refused with the spindle commanded on, and the owner confirms the spindle or router is stopped. 5. While the plate is out, Start job and Spindle on are refused until the owner confirms "The plate is off"; Pause, Stop job and Spindle off are never refused. 6. Pause and Stop job stay in place throughout; Resume is never offered during a probe; W51 says Pause ends a probe in an alarm. 7. One `G38.2` per owner action and no automatic retry after an alarm. *Amended 2026-12-28, owner:* Ready keeps the move and saved zero in C39. The dropped-lead warning is in Ready help (W52), and the effect of Pause is in Ready and running help (W51). The spindle-stopped check remains. There is no plate-flat checkbox. |
| **Residual** | Medium: a dropped lead on a normally open plate is undetectable and is limited only by the depth limit and the owner starting close (W52). *Amended 2026-12-28, owner:* W52 is available in Ready help, so the owner may start without reading it. |
| **Verification** | U: T-S128-T-S131. E: T-S132. H: HIL-7.1-HIL-7.4. |


### H91. Typed commands: a line typed in the terminal moves the machine (NEW, terminal, owner approved 2026-11-09, OD-31)
| Field | Content |
|---|---|
| **Cause** | A typed G-code line is a second way to drive the board beside the buttons. A typo (`G0 X100` for `X10`), a forgotten `G91` or `G20`, a move past the travel on an axis that is not homed, a missing feed, a rapid into a clamp, a paste of a whole program run line by line, an `M3` or `M6` typed without the button's checks, or a realtime character typed as text could each move the machine in a way no button would. |
| **Rating** | S2–S4, L3 |
| **Mitigations** | Design: docs/design/terminal-typed-moves.md (owner approved 2026-11-09; OD-31, owner verbatim "split, ask first"). **The rule:** every typed line goes through the same path as the button that does the same thing; there is no second path to the board. 1. **Classified on the page** (apps/web/src/terminal/translate.ts): reads take the console's allowlisted read; `M3`/`M4` with S, `M5`, `M7`, `M8`, `M9`, `G10 L20 P<active> <axes>0`, `G92 <axes>0`, `G92.1`, `G28.3 <axes>0`, `G28.2 <axes>0` and `G54`..`G59` become the matching button's command with its confirmation (C24, C16, C27, C28, C26, C4, C29; none for coolant, as the button); `!`, `~`, `%` and Ctrl-X press Pause, Resume and Stop job; a paste of more than one line offers "Open as a job". Refused with a plain reason: T and M6 ("Use the tool change button.", H74), M0, M1, M2, M30, M100 and up, other M codes, G28 and G30, G10 L2 and non-zero offsets, a mode, feed or axis word alone, more than one command in a line, non-ASCII, a line over the board's limit, settings writes (the H61 forbidden writes with their reason). 2. **A move is its own intent**, `typedMove` (allow-matrix: idle, no overlay, a motion release; `JOGGING` only for its own line). Never during a job, hold, homing, alarm, tool change, Probe Z or another move; a second line while one runs is denied. 3. **The session decides again:** it parses the line with the closed grammar (packages/safety/src/typedLine.ts, the one the page classifies with: exactly one of G0–G4; only G17–G19, G20/G21, G90/G91, G53 with G0/G1, G54–G59, the axis words, I/J/K or R for arcs, F above 0, P for a dwell of at most 60 s; printable ASCII within the 64-byte motion cap). 4. **Check reads first**, as a jog and a job start: `unit` and `dist` (modes.ts), then the job's prep reads, `feed`, `hom` and `home`. Nothing is sent until every one is answered after the request (an older answer is not this move's); 5 s without them ends the move unsent. 5. **Checked like a one-line job** (packages/machine/src/session/typedTravel.ts): the job sanitiser with the live start state (position, modes, offsets, the feed in effect, in mm only); refused on any block, on G1/G2/G3 with no feed in the line and none in effect ("Add a feed, e.g. F500."), and on a move past the travel of an axis homed in this connection (OD-24). A move past the travel of an axis not homed here, or a limit or position not read, returns the job's C40/C41 finding: the page offers Home / Move anyway / Cancel, and "Move anyway" sends the line again with that finding's text, matched exactly (review S3). Refusals come before the question. *OD-31 (split):* a long line is sent as the sanitiser's own split (straight moves divided exactly, arcs into sub-arcs), each piece at most ceiling ÷ lookahead of modelled time (1.25 s at the defaults; the sanitiser runs with its minimum ceiling and `k` scaled to that), fed like a hold jog: a piece goes only while fewer than 4 are in the planner (`qr` polled), so the queue stays within the §4.3 ceiling and three wait behind the one running, so the planner does not brake between them (bench 2: with one waiting, each piece slowed to 0). Every piece must itself pass the typed grammar within the motion cap; a line that cannot be split that finely is refused. The travel check runs on the whole line. The user sees one line in flight. *OD-31 (ask first):* a G0 that moves X or Y while machine Z is below go to zero's safe Z asks "Z is low. Raise Z first?" before anything is sent: Raise / Move as typed / Cancel. Raise is offered only when Z was homed by a cycle this connection saw (safe Z `ztm − 1`, H53, OD-23), the move has no Z word and the modes were read; it sends go to zero's own lines first (`G90 G21`, `G53 G0 Z<safe>`, never lower, then the units and distance mode read before the move put back), each confirmed by polled idle. Otherwise only Move as typed and Cancel, with the reason. G1, G2 and G3 are never asked. 6. **The write gate** admits a typed line only from `typedMove`, only as one of the exact lines the session is sending (a raise line or a piece already queued), judged before the closed grammar, and only while the move feeds, drains or holds for a Pause (a piece already handed over waits in the planner behind the hold); after Stop job or once the move has ended it is held back (never a FAULT); any other line from `typedMove` is refused (FAULT). 7. **Confirmed by polled idle:** two polled reads at rest end the move (§4.2, as go to zero). Pause and Stop job use the jog path (`!`, then `%` once held, H56). Resume after a Pause feeds the pieces still to go, as a job does (pieces still waiting in the queue at the hold are counted back); a Pause that finds the machine at rest between pieces, or during the raise, ends the move (the raise's modes put back) and says so. Pause while the check reads are out ends the move unsent; an alarm ends it (during a raise, Clear alarm puts G90 back, OD-19). 8. **Modes are never put back** behind the user's back: a typed G91 or G20 stays, and the job start rule (OD-19) writes the job's own modes at Start. The modes in effect are shown (board modes, preview line "Moves X to 10 mm (absolute, G54)"). 9. Every typed line is kept in the transcript and the wire log; the result (done, refused, travel question, stopped) is the session's typed-move notice. Symbols (✓ ⚠ ✕ ⏸ ▶) are on screen only. *Amended 2026-12-28, owner:* Typed G10 L20, G92, G92.1 and G54 through G59 use the same direct actions as their buttons. The parser and session restrictions remain. *Amended 2026-12-28, owner:* The terminal and buttons share the browser’s C4, C24 and C26 answers. Only an accepted question is recorded. |
| **Residual** | Medium: a typed move the user meant is run as typed, inside the travel the board reports; the work, clamps and a wrong work zero are the user's setup. On an axis not homed, "Move anyway" relies on the user. A link lost mid-move lets what is queued finish (at most four pieces, within the queued-motion ceiling, H54); the E-stop covers that. "Move as typed" on a low Z, and any G1 at depth, are the user's call. |
| **Verification** | U: packages/safety/test/typedLine.test.ts, packages/machine/test/typed-travel.test.ts; apps/web/test/terminalTranslate.test.ts, terminalModules.test.ts. M: packages/machine/test/typed-move.test.ts (idle only, one line at a time, check reads before the line, refusals unsent, the travel question and an exact "Move anyway", a long line as its pieces with at most four in the planner, Stop job mid-move, Pause and Resume finishing every piece once, Pause during the check, the low-Z question and Raise's lines, Pause and an alarm during the raise, a silent board, the write gate). E: tools/e2e/specs/terminal.fake-serial.ts (the Terminal tab in Simple: `g0 x10` with the first-move notice and the low-Z question, the board moves; `g1 x40 f600` as pieces, a typed `!` holds it, a typed `~` finishes it; `M3 S12000` asks C24; typo help; history), features.fake-serial.ts (reads, the Raw filter, a settings write refused). H: *Run 2026-11-10 (TG Firmware, bench 3, MSO step-train capture, test/run-jog-streams 05ca2cff, run's exact wire stream replayed):* on the released 450.02 and on edge-next alike. Typed `G1 Y40 F600` as 7 pieces fed 4 deep: no braking (lowest 96% of cruise), ends at 40.000 with exact steps; Pause then Resume mid-line ends at 40.000 exact; Stop job mid-line (`!`, `%`) stops with steps matching posy. Pass. Still to do on a board: a refusal during a job, and the low-Z Raise. *Amended 2026-12-28, owner:* The terminal and buttons share the browser’s C4, C24 and C26 answers. Only an accepted question is recorded. |
---

### H92. Normal commands reach a board left in its bootloader (PROPOSED, owner wording review pending)

After an interrupted flash, AVR109 interprets normal JSON as commands. In the TG Firmware bench incident (2026-11-12, tg-xboot issue #3), `e` erased application/EEPROM and `ll` set lock bits to 0x6C, preventing USB recovery. Severity: board damage, unrecoverable over USB.

Before requesting bootloader entry, commit a browser-local, account-independent mark for the USB selector and board id, including the recovery image. Every later connection consults it, including after reload or in another tab. A marked port permits only bootloader-role ESC then S, then one newline if S got no signature (H92 as amended 2026-11-26), until a live firmware-ready banner is received or the firmware answers that newline. A signature offers the same-image recovery; silence retains the mark and advises unplugging USB and power, then reconnecting. No exit command is sent for cancellation, failed backup, failed verification, or this probe. Only the verified flash sequence or the explicit unmarked-board Start firmware action described below exits. After successful exit, wait silently for the banner on the same open port before handing it to the normal session. A timeout or storage failure fails closed. Clearing a mark requires that banner, or a firmware answer to the one newline followed by a session that reads a matching board id, and a matching record generation. Grant-list reordering cannot bypass the mark. Every ordinary connection now uses the same ESC/S pre-check before its first application line. An unmarked bootloader offers explicit “Start firmware” and “Update firmware” actions. Only that explicit Start action may send E before an update; quarantine is committed before E, and no normal traffic follows until a live ready banner. A five-second timeout retains quarantine and offers recovery. Update on an unidentified bootloader requires the user to confirm its printed hardware version (no default), then the existing signed-image checks and C6 confirmation. Failed-flash marks never allow Start firmware.

Proposed copy: “The board may still be in its bootloader. Sending normal commands now could damage it.” Recovery: “Try the update again.” “Do not unplug it during the update.” Silence: “Unplug USB and power, plug them back in, then try Connect or recovery.”

### H93. Unexpected Z motion after Stop job

A late request, an unflushed move or a trapped tool can injure someone approaching a stopped machine. Apply §4.4a only on qualified builds with local review, trusted switch homing, verified outputs, fresh rest and travel evidence, a bounded decision and one upward move per run. Use Off for any tool that cannot lift straight out. Interrupt immediately and never resume a lift. Test T-S147.

## 3. Connection and motion state machine

One hierarchical statechart, implemented as a pure reducer in `machine/statechart.ts`: `(state, event) → (state, effects[])`. **Account and cloud state are not part of it.** They live in the UI layer and cannot cause a transition.

Overlay precedence: **FAULT > LOST > ORPHANED_MOTION > UNKNOWN > STALE > READ_ONLY > NEEDS_REVIEW > base state.** ORPHANED_MOTION is new in red-team round 2 (H14).

```
             ┌──────────────── page load (always) ─────────────────┐
             ▼                                                     │
      NOT_CONNECTED ──"Connect" + C1 (this session) + advisory ok──► PORT_REQUEST (user gesture)
        ▲  (W6 previous-session banner must be dismissed first;           │
        │   preview, library, profiles, wiring all usable here)            ▼
        │                                   OPENING (115200, flowControl 'none'; refuse 1200;
        │                                    refuse 2341:003D before open; RTS on after
        │                                    every open, DTR untouched, OD-33)
        │                                                                  ▼
        │                                   IDENTIFYING (reads only; banner ≤3 s; capability
        │                                    probe PN §2.3; allowlisted GETs only)
        │              stock 449 / unknown / conflict ──► READ_ONLY overlay (+ upgrade offer)
        │              busy (no answer to the first GET, or unsolicited moving sr) /
        │                stat∉{1,4} / hold≠0 / vel≠0 / qr < dialect constant
        │                ──► ORPHANED_MOTION (stop job or reset only; unclassified: `!`, and after it the reads of §4.4)
        │              id ≠ selected profile.boundDevice ──► BLOCKED (user picks machine)
        │                                                                  ▼
        │                                   READING (allowlisted groups; stat; offsets; qr vs const)
        │              deviceHash ≠ profile, or cloud head rev ≠ last applied ──► NEEDS_REVIEW
        │                                                                  ▼
        │                                   CONNECTED_UNKNOWN (position untrusted)
        │                   ── home(token) or typed "position verified" ──►
        │                                   LIVE_READY {homed axes, fresh}
        │                                                                  │
        │     ┌──────────────── base states under LIVE_READY ─────────────────┐
        │     │ IDLE_UNHOMED ⇄ IDLE_HOMED                                     │
        │     │ JOGGING (one move in flight; EN: M400 barrier) → IDLE_*       │
        │     │ HOMING → IDLE_UNHOMED | IDLE_HOMED | CONNECTED_UNKNOWN | ALARM                                   │
        │     │ SETTINGS_WRITE (§4.6) → IDLE_* (+ CONFIG_CHANGED)             │
        │     │ JOB_LOADED (hash-verified local copy) → PREFLIGHT_OK|BLOCKED  │
        │     │ PREFLIGHT_OK → ARMED (expires 60 s / any change / re-hash)    │
        │     │ ARMED → PREAMBLE (confirmed modal) → RUNNING                  │
        │     │ RUNNING ⇄ HOLD_REQUESTED → HELD (confirmed by sr)             │
        │     │ RUNNING → BARRIER_DRAINING (M0/M60/M1/C14 stop sent; feeding  │
        │     │   stopped) → PROGRAM_PAUSED (drained: stat 3/4, qr full,      │
        │     │   vel 0; spindle "may be running (UNCONFIRMED)")              │
        │     │ RUNNING → END_HOLDBACK (all but final M2/M30 sent) → DONE     │
        │     │   (final line sent only when all acked and no alarm, H35)     │
        │     │ RUNNING|HELD|PROGRAM_PAUSED → STOPPING_JOB (§4.4 per dialect) │
        │     │ ALARM / SHUTDOWN / PANIC / INTERLOCK (dialect-mapped)         │
        │     │ BOOTLOADER_MODE (flasher only, from IDLE gate)                │
        │     └───────────────────────────────────────────────────────────────┘
        │
  any state: disconnect / NetworkError / stream end ──► LOST overlay
  next connect after LOST, discard, reload-while-LIVE, banner-after-Ready ──► UNKNOWN overlay (one reload exception, §4.6; amended 2026-12-30, owner)
  watchdog: 2 s unexpected silence ──► STALE overlay (blocks new intents except stop-class)
  FAULT triggers ──► FAULT overlay (latched; ackFault with cause shown)
  NOT_CONNECTED is re-entered only by an explicit Disconnect or after LOST is acknowledged.
```

*Amended 2026-11-02 (push-driven state, homing).* After READING the session reads the machine's full state once (homing per axis, units, coordinate system, distance mode, tool, machine and work position, every offset, the spindle and coolant readouts, `sv` and `si`; the window's settings read takes the saved g54..g59 and the settings) and then configures status reports (H64, §4.2). HOMING is a base of motion sessions: G28.2 sent, ended by two polled reads at rest, then a read-back. It returns to IDLE_HOMED only when every configured motion axis has been homed by a successful switch cycle witnessed on this connection and its read-back still confirms that axis. Use axes configured in the machine profile, defaulting to X, Y and Z. Board enablement alone does not add an axis. Never jog or trust an axis absent from the profile. An overall home flag, an earlier connection and Set position cannot supply this evidence. Otherwise use IDLE_UNHOMED or keep CONNECTED_UNKNOWN while its check remains outstanding. Show which axes lack evidence. **UNKNOWN has three exits:** "It hasn't moved" (`positionVerify`, which also clears UNKNOWN in a session without motion: it moves nothing; with motion only while the board's position count is proven unbroken since Run last trusted it: an axis still reads homed, or on the same connection a heartbeat shows that it ran on, or a position other than 0, 0, 0 does unless its running time shows a restart, or the board reported the fault itself, or its running time is longer than Run was away and fits the last one read; otherwise it is neither offered nor accepted, on this connection and every later one of this page, until Home or Set position ends it), Home machine in the Position card after Later when homing is configured, and Set position… (G28.3, C26; after acceptance, “Set X, Y and Z to zero here” naming the axes set) in the question. UNKNOWN never traps the user. After a restart the saved work zeros of X, Y, Z and A are open in G54 to G59, by system and axis. Set position does not close them, and as the answer to an open position question it opens them. A zero set in a system closes that axis in that system, also by Probe Z. Homing an axis by its switch closes its zero only in a system where it was set while the axis was homed by its switch. This browser keeps the open zeros per board id, and with them the board's running time and the time of day it was read at. Every page reads both again at each connection, so neither a reload nor another tab closes them. At a new connection Run compares the moment the board started (time of day minus running time) with the kept one, allowing 3 seconds and 1 % of the time passed. Later: the board restarted, and the zeros are open. When that cannot be told, because the board had been on for less than this allowance, a clock was set, or the board's own clock started again (every 48.5 days), they are open too. This asks no position question. A board this browser never saw has none. While an axis the file moves is open in a system the file uses, the session refuses Start and Resume, and it refuses Go to zero for an axis that is open in the active system. Jogs and typed lines stay as they are. A firmware update is a restart like any other (§4.8). A is asked for only when the file moves it to a place counted from its zero, and not while the board reports A as disabled or inhibited. B and C are not followed: Run has no zero button for them. *Amended 2026-12-28, owner:* The UNKNOWN question remains. Home in the Position card and Set position in the question use the browser’s C4 and C26 answers respectively. *Amended 2026-12-30 (a job that was cut off):* Run records per board, in this browser, that a job it started has not ended. When a connect finds that record, the session is UNKNOWN, "It hasn't moved" is not offered and `positionVerify` is refused: the machine did move after the page stopped. Only a successful Home machine or Set position ends it. Stop job, Pause and Spindle off stay available, and Run sends nothing to the spindle and moves nothing by itself. The texts are with W6. *Amended (after an acknowledged fault):* When the fault of that job was acknowledged and the board was then read at rest, the record also says where the machine stood and how long the board had been on. On a later connection that record no longer keeps "It hasn't moved" or "Position is right" away when two things hold: X, Y, Z and A stand within 0.001 mm of it with nothing moving or queued, and the board has been on for as long as that time plus the time gone by, within 1 % and 3 seconds, and for more than that allowance longer than the time gone by. Run does not answer the question itself. Otherwise, or when one of the two was not read, the job counts as cut off. When the board started later than the record says, beyond that allowance, it restarted, and its saved zeros are open. *Amended 2026-12-30, owner (after a reload):* For a reload only, this replaces the answers in the question. "Position is right" (`positionVerify`, moves nothing) takes the place of "It hasn't moved". "Not sure" takes the place of Later: it closes the question for this connection, sends nothing and verifies nothing. Home and Set position… are then in the Position card, which also offers the question again. A discarded page, a session this page left open and a connection lost while this page stayed open keep the question and the answers above. *Amended 2026-12-30 (review session, stricter):* After a reload, a different identified board that reads any axis homed, or home 1, stays UNKNOWN. The question does not open by itself; the Position card shows "Position not verified." and its exits at once.

**FAULT triggers.** Everything in OLD-S §3:
- an unexpected alarm, shutdown or panic class;
- an `er` report;
- a non-zero footer status during a job;
- an `n` mismatch where `n` is present;
- a garbled frame during a job;
- a broken flow-accounting invariant;
- a write failure;
- STALE for more than 5 s while RUNNING;
- a visible page silent for 5 s during a job (H17);
- a banner after Ready;
- an unexpected response. *Amended 2026-12-30 (owner):* An `r` that holds only `n`, before this connection has sent a job line, is a leftover answer to a job that was cut off: it is logged and dropped, and never taken as the answer to a question of this session. Only with footer status 0; any error status stays unexpected, with one exception. The board's answer to the bare `S` of Run's own bootloader check (H92) can wait behind the lines of a job that was cut off. If the check ended without that answer, one `{"r":{}}` or `{"r":{"n":…}}` with footer status 102, on the same connection as the check, is logged and dropped. It never counts as the answer to a read. The exception ends at the first such answer, at a firmware banner, or when this connection first writes anything other than a read or `!`.

Added:
- **EN status 13** (damaged line, E162);
- **a response whose `tid` does not match an outstanding request** (EN);
- **a footer revision that changes mid-session** (the board was reconfigured or reset);
- **any reply to a token that is not on the allowlist** (the code path that sent it is the bug).

**FAULT classes** (red-team round 2). Each trigger is one of two kinds:
- **Integrity:** the job's byte stream or the board's state can no longer be trusted, and lines are never resent. This covers an `er` report, a non-zero footer status, an `n` mismatch, a garbled frame, a broken flow invariant, a write failure, a banner after Ready, EN status 13, a `tid` mismatch, a footer-revision change, a reply to a non-allowlisted token, an unexpected response, and an unexpected alarm, shutdown or panic class.
- **Liveness:** nobody may be watching, or the board went quiet. This covers STALE for more than 5 s while RUNNING, and a missed UI heartbeat while the document is visible (H17).

**FAULT entry effects.** The old "send only `!`" left the spindle running in a hold that nobody was watching, so it was revised:
1. Stop feeding.
2. If a job was running or the machine was moving, send the dialect feedhold `!`.
3. **Integrity FAULT during a job:** the job cannot be recovered, so end it at once (the `faultStop` effect). EN: ^D. TG: `%`, then `M5`, then `M9` (the flush sequence, §4.4). For an unexpected EN alarm the firmware has already flushed and turned the outputs off, so ^D is not needed.
4. **Liveness FAULT during a job:** after `!`, show W33 with a countdown, and send ^D (EN) or the TG flush sequence after a **grace period** (default 20 s, range 10–30 s) unless the operator acts. The operator can choose Stop job now, or "Keep paused", which restarts the countdown once and needs a visible document.
5. Show the cause and the line number.
6. Show "STOP NOT CONFIRMED" until a report shows hold, stop, end or alarm.

**Exits:**
- **From FAULT:** `ackFault`. It **cannot complete while `hold` ≠ 0 or the planner is not empty** (checked by polled reads, §4.2). In that case the operator must first use Stop job or Reset controller. Then the session goes to CONNECTED_UNKNOWN if position may have been lost, otherwise to the base idle state. On EN after a Stop job or `!%`, also verify `hold == 0` and `qr == plannerBlocks` (E114) or stay in FAULT with W12. **Resume is never available after a FAULT**: the faulted job can only be ended.
- **From ORPHANED_MOTION:** only Stop job, or Spindle off, which does the same here (*amended 2026-12-30*) (then verify rest and an empty queue; Clear alarm is separate if needed) or Reset controller (C15, then a full re-handshake). Never `~`. While the board is still unclassified, Stop job is `!` plus "Use your E-stop" (never ^D, `%` or M-codes); the overlay stays until the probe classifies the board and its own Stop job, or a reset, has ended the motion. *Amended 2026-12-31:* during a second identification (§4.4) it is off, and it is judged again at the end of the reads. *Amended 2026-12-28, owner:* Clear alarm still requires an explicit action. It sends the existing clear intent directly without a C13 dialog.
- **From ALARM:** the user confirms `{"clear":null}` (C13). Re-homing is required when the dialect un-homed the axes (EN limit 203, EN shutdown) or lost position (TG hard alarm). An alarm during Home invalidates the interrupted axes even if they were homed before. Keep UNKNOWN and the interrupted-search record. With UNKNOWN as the only overlay, an explicit Clear alarm is allowed only for a clearable alarm that interrupted Home, with no search, stop or job still active. Check these conditions both on request and before writing. After a successful clear and verified rest, return to CONNECTED_UNKNOWN. Clear alarm cannot verify position, restore homing evidence or establish soft-limit protection. On refusal or doubt keep the position untrusted. *Amended 2026-12-28, owner:* Clear alarm still requires an explicit action. It sends the existing clear intent directly without a C13 dialog.
- **EN SHUTDOWN (stat 12):** `{clear}` with C13 and re-homing (shutdown un-homes, but position is kept, E046). *Amended 2026-12-28, owner:* Clear alarm still requires an explicit action. It sends the existing clear intent directly without a C13 dialog.
- **EN PANIC (13), TG SHUTDOWN (11):** reset button, power cycle, or the explicit "Reset controller" action (W16, W18, C15), then a full re-handshake and re-homing.
- **`^X` rule (unchanged):** 0x18 is written **only** as the effect of the `resetController` intent with C15 (T-S26).
- **`^D` rule (new):** 0x04 is written only on `tinyg-en`, and only as the effect of the `stopJob` or `spindleOffNow` intent or of the session's own stop policies derived from them: `faultStop` (FAULT effects 3–4), `holdTimeout` and `dwellStop` (§4.4) (T-S24a). It is never written to TG, stock 449 or a READ_ONLY session.

---

## 4. Fail-safe behaviour

### 4.1 Allow-matrix highlights

**Normative rule (red-team round 2; it overrides any row below).** Feedhold, Stop job and Spindle/coolant off now are allowed in **every connected state and every overlay in which the port is open**: FAULT, ORPHANED_MOTION, UNKNOWN, STALE, READ_ONLY and NEEDS_REVIEW included. They are **never gated by facts, profiles, auth, the advisory, the wake lock or page visibility**. On READ_ONLY sessions the dialect is unclassified, so Stop job and Spindle off map to `!` plus "Use your E-stop" (§4.4), and ^D is never sent there. Home is denied under FAULT, STALE and ORPHANED_MOTION. T-S3 and T-S62 are generated over every overlay × base-state cell to prove it.

| Intent | Allowed when |
|---|---|
| Read (JSON GET) | Any connected state except BOOTLOADER_MODE. **Only allowlisted tokens** (H37). |
| Feedhold (`!`) | Any connected state, including Phase 1 (read-only). Also from non-controlling tabs, through the BroadcastChannel that the machine worker receives directly. Written even under XOFF. |
| Liveness probe (ENQ) | `tinyg-en` only, after classification; any connected state. During the probe, only after a footer revision 2/3 has been seen (PN §2.3). Never on TG. |
| Console line (advanced, MDI) | No earlier than Phase 4. IDLE_* and fresh, no overlay, controlling tab, visible document. G-code only, through the sanitiser and the dialect blocks (no JSON, `$`, realtime bytes or non-allowlisted tokens). A line with motion (G0–G3, G28/G30, G53 motion) or spindle/coolant on is a **one-line generated job**: preflight against the live envelope and WCS (homed axes required, or the unhomed jog caps of §4.5), first feed needs F, the queued-motion ceiling (split per §4.7 step 6a), and a single confirmation naming the end point in machine coordinates and the spindle state. G10, G92 and work-offset changes need C16. A line that would change settings or offsets invalidates preflight and disarms. Never while a job is loaded and armed. *Amended 2026-12-28, owner:* Typed G10 L20, G92, G92.1 and G54 through G59 use the same direct actions as their buttons. The parser and session restrictions remain. |
| Stop job | Every connected state and overlay (normative rule above). Apply §4.4, including its read-only, unclassified and motion-session rules. READ_ONLY: `!` only, with "Use your E-stop". Phase 3 jobs use §4.4a, never ^D. Stop job itself never moves Z. |
| Post-stop lift | Worker only in STOPPING_JOB, no overlay, only under §4.4a Safe Z. Stop job itself remains unconditional. |
| Spindle/coolant off now | Any connected state without LOST. EN: ^D when a job is active or the machine is moving; `M5`/`M9` when idle. TG: `M5`/`M9` (queued; the UI says so and offers Stop job). Never gated by facts. |
| Set work zero | IDLE_* and fresh, no overlay, controlling tab, no job RUNNING or HELD; C16. *Amended 2026-11-07 (owner, H90):* a zero set by Probe Z is confirmed by C39 before the probe, not by C16 after it (§4.5c). TG: G10 L2 from a post-idle `mpo`. EN: an M400 barrier first; L2 or L20 allowed. Invalidates `job.*.preflight` and disarms. Persisted on the board, which C16 says. *Amended 2026-12-28, owner:* Set work zero saves the offset directly without a C16 dialog. The same checks and read-back apply. |
| Manual spindle/coolant on | IDLE_* and fresh, no overlay, controlling tab, `outputs.spindle` fact, single confirmation naming the speed. Refused while alarmed on EN (outputs inhibited). |
| Optional stop (`os`) | EN: IDLE_*; session-only write; the preview follows it. TG: host-side only. |
| Reset controller (`^X`) | Any connected state except BOOTLOADER_MODE; explicit action after W16, W18 and C15. TG also shows "may not work if the controller is stalled; use the reset button" (E128). |
| Jog | IDLE_* and LIVE_READY and fresh, no overlay, controlling tab, visible document, `dir.<axis>` fact (except the guided first move). *Amended 2026-12-29 (owner, pendant):* a pendant jog needs, in place of the visible document, an armed pendant and a fresh hold or handwheel frame (§4.5d). The machine worker checks the hold deadline on every pendant record, every poll answer and its own timer. It disarms the pendant when that timer runs more than 50 ms late, on a page freeze or resume, and when its two clocks disagree by more than 200 ms. |
| Home | IDLE_* and fresh, `dir.<axis>` verified, `switch.<axis>` tested this session; dual-motor axes need both motors verified. Denied under FAULT, STALE and ORPHANED_MOTION. |
| Settings write | IDLE, stat ∈ {1,4}, no job loaded or armed, `qr` = plannerBlocks, `vel` = 0, nothing outstanding in RX, `mots` = 0. EN: an M400 barrier first. *Amended 2026-11-02:* its own release kind (`settings`), on only where the phase switch allows it (staging and the localhost bench). Also allowed in CONNECTED_UNKNOWN, because a settings write moves nothing. Denied under every overlay but NEEDS_REVIEW, UNKNOWN included. The idle conditions are proven by polled reads of `stat`, `hold`, `vel`, `qr` and `unit` (= 1) right before each write, and no other line is outstanding. The M400 barrier is replaced by those reads (no G-code in the settings path). The board must be approved (not READ_ONLY). H57-H63. |
| Apply stored profile | As settings write, plus a diff shown (C19) against the machine's baseline (H47), typed C5 for high-risk keys, bound device matching, and the same firmware schema. Host-gate fields that loosen a gate also need C19 (§4.10 rule 4). **Never automatic.** |
| Load job | Not RUNNING or HELD (no native pickers while running). From the library: download complete and the hash verified locally. Library download or decompression, including previewing another library file, is denied while RUNNING, HELD, BARRIER_DRAINING or STOPPING_JOB; decompression is streamed with a byte cap (H39). |
| Unload job | A null file only, with no active job, in any overlay. Clears the local job without sending anything to the controller. |
| Arm | PREFLIGHT_OK; trust state SAME, or C20 accepted for NEW/CHANGED; hash re-checked on the in-memory copy; this version not revoked by the advisory poll (H27). |
| Start | Only from ARMED, with a matching ticket, the tab visible, all job gate facts, no overlay, the screen wake lock held (or C21 accepted), and this version not revoked (H27). |
| Resume (`~`) | Only from HELD or PROGRAM_PAUSED, with a fresh report, unchanged offsets, a named confirmation, and the spindle-restart step where it applies. **Only for a job started by the current session id.** Never after a reconnect, never from ORPHANED_MOTION and never after a FAULT. *Amended 2026-11-08 (OD-20, owner: "One click, fix the doc"):* as built: Resume is allowed from HELD or PROGRAM_PAUSED with no overlay, only for a job (or a step jog's hold) of this session (a reconnect starts a session with no job; a FAULT ends the job), and only while the controller owes no answer but job lines. After a pause the user made, a breakpoint (W43) or a program stop (M0/M1, W17) it is **one click**: `~` when the board reports a hold, and streaming goes on. After a refused line it is C33 (Skip line and continue); after a manual tool change it is one click, on a button that names the spindle's start when it follows (C35). C9 is not shown. The "fresh report" and "unchanged offsets" conditions are not checked by the code. *Amended 2026-11-08:* while a job is paused nothing can change the offsets, G92, the modes or the machine position (every such intent is refused by the matrix in HELD, and by the session at a breakpoint, program stop or refused line), except at a manual tool change: a jog (Resume's return puts the position back, and the jog restores the job's modes) and the Z re-zero (H74), now Z only, after which Resume checks the rest of the job against the travel (H3 as built, OD-24). *Amended 2026-12-30:* Pause or Escape during a hold jog ends it like a release: `!`, `%`, then `G90`. Resume is not offered for it. *Amended 2026-12-31:* when the board reports a hold, and at a breakpoint or a program stop with or without one, Resume also does not wait for Run's own reads of the eight live-override values (mfo, mfc, mcp, mfe, sso, ssc, scp, sse), whose answers change nothing Resume depends on. A feed or spindle override change that is waiting, being written or not yet answered still refuses Resume. |
| Flash | As settings write. TG stat 11 or EN stat 12 allowed with confirmation. Never stat 2. |
| Sign out, switch account, delete the armed file, change the selected profile | **Denied while LIVE** (any state other than NOT_CONNECTED or LOST-acknowledged). |
| Destructive `device-safety` operations ("forget this machine on this computer", logout clean-up) | Denied while `navigator.locks.query()` shows any `synthetos-machine:*` lock held by any tab of this browser. |
| Cloud sync | Any state. Pauses while RUNNING, HELD, BARRIER_DRAINING or STOPPING_JOB. Never touches the machine worker. |
| Anything else | Denied under FAULT, ORPHANED_MOTION, LOST and UNKNOWN, except reads, the stop-class intents (normative rule) and, under UNKNOWN only, home, position-verify and the interrupted-Home Clear alarm exception in §3 From ALARM. STALE: reads and stop-class only. READ_ONLY: reads and stop-class (sent as `!`) only. NEEDS_REVIEW: reads, stop-class, **"Keep the board's settings and update the profile from the board"** (the default resolution, C23, zero serial writes, T-S70) and, as the secondary action, writes that resolve the drift through C19. |
| Enter LIVE | A signed `safety-advisory.json` verified (fetched now, or a cached copy younger than 7 days, H27) and this version not revoked; C1 accepted once in this browser (*amended 2026-11-09, OD-30, owner: "never show this to anyone after the first set of check boxes"*; before, C1 or the short re-attestation was accepted in every browser session); not a mobile operating system (RUN_PLAN §2.3); the classifier did not return READ_ONLY (otherwise LIVE becomes LIVE_READ_ONLY). |

*Amended 2026-11-02 (Phase 2, owner).* In a Phase 2 session (`PHASE_2_RELEASE`, motion flag on): **Jog** and **Go to zero** are allowed from IDLE_* (and JOGGING for the next piece of the jog already running), with no overlay, an approved build (no READ_ONLY), no ORPHANED_MOTION, no alarm and no job; the `dir.<axis>` fact and the unhomed caps are replaced by W34 while not homed (H51). **Set work zero** is `G10 L20 P1` (persisted on the controller, said in C16) and is a motion-kind intent of this phase, not a settings write. **Manual spindle/coolant on** needs C24 unless turned off for the session. **Clear alarm** (`{"clear":null}`, C13 with the alarm's meaning) is allowed only from ALARM. *Amended 2026-11-08 (OD-19):* when the alarm ended a jog, go to zero or probe of run's (which leave `G91` and `G21`; clearing an alarm does not reset the modes), the clear answered with status 0 is followed at once, ahead of the polls, by `G90` (`G90 G20` when the units read before that motion were inches), through its own intent (`alarmRestore`, from ALARM or IDLE_*, no overlay) and admitted only as that exact line and only once the session has recorded that clear's status-0 answer (*independent second review 2026-11-08, S2*). Its answer is matched on its own intent, whatever motion started meanwhile (S1). A refusal is said ("it may still be in relative mode") and keeps the note for the next successful clear (S3); no answer drops the note (the link goes STALE). Two session-issued intents join the matrix: `alarmRestore` (motion kind) and `jobModes` (jobs kind, PREAMBLE only); neither can be requested by the page. **Resume** (`~`) only from a hold of motion this session sent. Pause, Stop job and Spindle off stay never gated, in the same place, always enabled. *Amended 2026-12-28, owner:* Set work zero and Clear alarm no longer ask C16 or C13. Each still needs the corresponding action. *Amended 2026-12-28, owner:* C4, C24, C25 and C26 each ask until accepted once in this browser, with C25 repeated for a hand-set position. Answers live only in device-safety and are never uploaded.

*Amended 2026-11-02 (push-driven state, homing, offsets).* **Home** (G28.2) is allowed from IDLE_* and from CONNECTED_UNKNOWN under UNKNOWN (and HOMING only for the line being written), for axes whose homing is configured (H65), after C4. **Set machine position** (`setMachinePosition`, G28.3) has the same states and overlays, after C26 (H67). **Temporary offset** (`tempOffset`, G92 and G92.1, C27 and C28) and **Work coordinate system** (`selectCoordSystem`, G54..G59, C29) are allowed from IDLE_* with no overlay. **Set work zero** is G10 L20 in the active system (P1..P6), not always P1. **Report configuration** (`configureReports`, kind `reports`) is the session's own: idle or CONNECTED_UNKNOWN, under UNKNOWN or NEEDS_REVIEW only, never in ALARM, and only with a release that has `reports` (Phase 2) (H64). Each is a separate intent with its own confirmation and read-back. *Amended 2026-12-28, owner:* Setting or clearing G92 and selecting G54 through G59 no longer ask C27, C28 or C29. The active offsets remain visible. *Amended 2026-12-28, owner:* C4, C24, C25 and C26 each ask until accepted once in this browser, with C25 repeated for a hand-set position. Answers live only in device-safety and are never uploaded.

**Owner amendment 2026-11-14/15 — live feed and spindle overrides.** The workspace may write only bounded RAM-only feed/spindle factors during its own running or held job, on a fully classified TinyG with fb ≥ 450.06 and confirmed line mode. Both range from 10–150% in 10% steps; no keyboard shortcuts and no rapid override. The existing jobRuntime matrix denies every overlay and the transport rechecks the exact requested rt.mfo/rt.sso line. No operator-enable bits are written. At most one override is in flight; it precedes queued G-code and retains the existing two-line control reserve. Read requested/effective factors and permission/cap flags; program locks disable the buttons. A refusal (including 110 or 104) does not replace the last confirmed value. Reset, ^D and executed M2/M30 restore firmware defaults; hold/flush retain requests, and job end/reconnect read back actual board values. A fault/reset invalidates the old display; recovery must permit fresh reads before a value is shown again. An override never resumes motion or starts a stopped spindle. Pause, Stop job, Escape, preview paths and checks are unchanged.

*Amended 2026-11-03 (Phase 3, jobs).* New kind `jobs`, on only with the jobs release (bench and staging, `jobsPhase.ts`). **Start** (`startJob`) is from IDLE_* with no overlay; the session also needs a checked job with no block, line mode available, and the page's confirmations (homed or C36, C31, C32 when the job starts the spindle); there is no separate ARMED state on the bench: the stepper's confirmations are the arm. **Job lines** (`jobLine`) only while RUNNING with no overlay (STALE stops them). **Line mode** (`lineMode`, the `rxm` write and its restore) only from IDLE_*, CONNECTED_UNKNOWN or PREAMBLE, under UNKNOWN or NEEDS_REVIEW at most. **Job rt lines** (`jobRuntime`) around a job, no overlay. **Resume** from HELD or PROGRAM_PAUSED as before. **Jog** and **Set work zero** are also allowed in PROGRAM_PAUSED; the session allows them only at a manual tool change. Disconnect stays denied while a job owns the machine. Pause, Stop job and Spindle off stay never gated.

*Amended 2026-11-03 (firmware update).* New kind `flash`, on only with the flasher switch (bench and staging, `flasherPhase.ts`). **Flash** (`flash`, the session's entry into the bootloader) is allowed from IDLE_* and CONNECTED_UNKNOWN, under READ_ONLY (an old or unapproved build is what an update replaces), UNKNOWN and NEEDS_REVIEW; never under FAULT, LOST, ORPHANED_MOTION or STALE. The session also proves the board at rest with polled reads right before `{"boot":1}` and refuses during a job, a move or a settings write. While a flash runs the worker refuses Connect and a second flash. Disconnect is refused once anything may be written; while Run only waits (for the bootloader, a banner or the board's Reset) Cancel and Disconnect end the wait and send nothing (amended 2026-11-26, owner approval). After a flash, and for a board below the release list's minimum, the worker refuses jobs, jog and settings writes (H81, H82, the old-firmware gate); stops are never refused. **"I've checked the machine"** (`positionVerify` for the restore) is also allowed under NEEDS_REVIEW, and only while the required restore or the switch check is open: after an update the board restarted (UNKNOWN) and its settings differ from this computer's reference (NEEDS_REVIEW), and a setting can only be written once UNKNOWN is cleared. It opens the settings and nothing else: the position stays not verified, and no jog, Go to zero or Start is allowed. When the restore and the switch check are over, UNKNOWN comes back, and only Home or Set position ends it.

**UI rules that protect the stop path while LIVE** (OLD-S §4.1, extended):
- No fullscreen while LIVE.
- No native file pickers or selects while RUNNING or HELD.
- The stop button is visible and focusable in every state.
- **The safety bar, stop button and state area are fixed.** They are never covered by drawers, toasts, modals or account UI, and are never user-rearranged.
  Amended 2026-12-28, owner: Remove the persistent warning bar. The machine strip, Pause and Stop job remain fixed and unobstructed. References to controls and live status in the safety bar refer to the machine strip.
- No toasts or modals from sync, the forum or marketing while LIVE. Notifications queue until idle.
- "New version available" is a passive chip.

### 4.2 Watchdog

Liveness comes from receive timestamps (OLD-S §4.2).

**EN:**
- `line` in the default `sr` gives the executing line, so expected silence (G4 P seconds + 1 s, spin-up, PROGRAM_PAUSED) is known exactly.
- **ENQ is allowed as a probe while the planner is full.** At most one is outstanding. A missing `ack` within 2 s counts as silence.
- M400 waits are expected silence until their reply.

**TG:** the host-side inference from the last acknowledged host N plus the modelled queue (OLD-S §4.2). No probe while the planner is full.

*Amended 2026-11-02 (push-driven state; owner, from the bench: "on connecting we should get the machine state totally, then the rest is driven by motion sr reports").* Nothing polls while idle. The once-a-second spindle and coolant poll and the `mpo` poll are removed. At connect the session reads the full state once (§3 amendment), sets the status report list run needs where it differs, `sv` 1 and an absurd `si` back to 250 ms, each read back (H64), and turns on the heartbeat (`{"rt":{"hb":1}}`, one beat per second; amended below) when `{"rt":null}` answers (status 100 means the firmware has none). From then on the page follows pushed reports and heartbeat lines; machine position comes from `mpox`.. in the reports. **Liveness with the heartbeat:** no report, heartbeat or answer for 3 s is STALE ("No reports from the board", W4), and nothing is sent to ask. **Without the heartbeat:** after 5 s of received silence the session asks once (ENQ on edge-next, else a `stat` GET); no byte within 2 s is STALE. **Confirming reads that stay:** the polled reads of the stop and release sequences and of a running jog or go-to-zero (§4.4, §4.5b), the idle gate before each settings write (§4.6), the end of homing (two polled reads; a pushed report says when to look, and a check at most once a second covers a missed one), the `ackFault` verification, and the single read-back after every value run changes (a settings write, set work zero, G92, G92.1, G28.3, a coordinate system, homing). The full read runs again after every reconnect.

*Amended 2026-11-02 (heartbeat interval in seconds; the firmware maintainer, from the edge-next source).* The edge-next `hb` is whole **seconds**, 0 off, 1 to 60 (RT_HB_MAX, @cite EN runtime.h:6, :15); anything else is refused with status 110 and changes nothing (@cite EN runtime.c:107-118). run used to send `{"rt":{"hb":1000}}` (meant as ms), which the firmware refuses, so run had no heartbeat and fell back to the ask-after-silence path; the test-kit model wrongly accepted 0 to 60000 ms, so the tests passed. run now sends `{"rt":{"hb":1}}`. A beat is sent only while the link and the machine are quiet: JSON mode, no byte in or out, nothing unread, nothing moving, held, flushing or queued; any activity restarts the interval (@cite EN runtime.c:33-93). If the heartbeat write is refused (any non-zero status), the session stays on the no-heartbeat path above (one ask after 5 s of silence, STALE 2 s later) and records the refusal in the connect detail (T-S101, T-S103).

*Amended 2026-11-02 (heartbeat silence during hold and dwell; the firmware maintainer, from runtime.c `_machine_quiet`).* The rule above that nothing is sent to ask while the heartbeat is on has one exception. The edge-next heartbeat beats only while the machine is quiet: nothing moving, held, flushing or queued, and no prepared segment (@cite EN runtime.c:37-52, :62-71). A finished feedhold (`stat` 6), an M0 pause or a long G4 dwell also pushes no status report, because nothing changes. So with the heartbeat on, every hold or dwell longer than the silence window (3 s) would go STALE: a false alarm that blocks Resume and every intent but the stop class. **Exception:** when the silence window elapses and the last known state is held (`hold` not 0, or a held `stat`), dwelling or busy (a running, homing, jogging or probing `stat`, or planner buffers in use, with `vel` 0: queued, not stepping), the session sends ONE proof-of-life ask for that window, ENQ on edge-next (at most one outstanding), else a `stat` GET, and goes STALE only if no byte arrives within the existing 2 s. Any line clears it and restarts the window, so a long hold costs one ENQ per window. **Never while steps may be moving** (`vel` not 0, or unknown, including the deceleration into a hold): pushed position reports cover liveness then, and silence for the window is STALE with nothing sent, as before; an idle, quiet machine likewise (the heartbeat beats there). The firmware may later beat during hold and dwell (option (a), under discussion); the one seam for that is `heartbeatCoversHold()` (packages/machine/src/session/reports.ts), false today, which turns the ask off when it is true. T-S103, H69, HIL-1.13.

**Thresholds:** STALE after 2 s of unexpected silence (blocks new intents except stop-class); FAULT after 5 s while RUNNING; LOST on a transport error. Bench validation is B-WD-1, before Phase 3 ships.

**Polled reads (red-team round 2).** EN defaults are `SR_FILTERED` and `QR_OFF` (EN settings_default.h:79, 88). run never writes `qv`, and it sets `sv` to 1 at connect only when the board's value differs (*amended 2026-11-07, to match H64*: this said run writes neither `sv` nor `qv` (D24), which the push-driven amendment of 2026-11-02 superseded for `sv`). Filtered reports do not repeat unchanged values, so "`vel == 0` in two consecutive reports" may never happen, and `qr` never arrives unless asked for. Every check in this document that needs a value therefore uses **explicit polled reads with `tid`**: `{"stat":null}`, `{"vel":null}`, `{"hold":null}`, `{"qr":null}`, and the `{"mpo":null}` group.
- **Cadence:** every 250 ms during stop verification and barrier drain; every 500 ms for `mpo` while RUNNING (each poll counts as one line in flight and is skipped when the flow budget is full); once per second for `hold` and `qr` while HELD or PROGRAM_PAUSED.
- **Confirmation:** wherever this document says a condition is "confirmed" or holds in "two consecutive reports", read it as **two consecutive polled reads that agree**.
- **Ordering:** polled GETs travel in the same FIFO RX ring as job lines. EN reads control lines before the planner gate (`_dispatch_control` at EN controller.c:180 runs before `_sync_to_planner` at :201), but a GET queued behind job lines is answered only after those lines are read. The latency is measured in B-POLL-1 (UNVERIFIED until then).
- On TG, polling uses the same cadence through the byte window.
- The test-kit model implements filtered-report semantics, so a check that relies on repeated reports fails in CI (T-S67).

### 4.3 Host loss, hidden tab and page lifecycle

As OLD-S §4.3.

**Host-loss policy:**
- **`drain`** is the only policy on TinyG. While the tab is hidden the worker keeps streaming, driven by events. Hiding the page alone does not pause job streaming. Hiding it during a held jog releases the jog under H50. While the tab is hidden, the UI-heartbeat FAULT trigger is suspended (H17) and the worker's own receive watchdog continues. A remote-desktop disconnect that locks the console is treated like a hidden tab; remote-desktop control is a foreseeable misuse (§1). *Amended 2026-12-31:* Hiding the computer tab releases a hold started on that page. It neither releases nor refuses a pendant hold, which still ends at its tick deadline, after 30 s and on any stop (§4.5d). A page freeze or resume, or a worker timer more than 50 ms late, disarms the pendant.
- **`hold-and-spindle-pause`** is offered only when the probe shows spindle-pause-on-hold (EN `spph` stops answering 17, or g2 with `spph=1`/`coph=1` confirmed). Until then it does not exist on TinyG. When D8 ships and passes HIL, run enables `hbt` and the safety bar shows "Controller dead-man: ARMED T s" from a read of `hbt` (never assumed). The W5 text then changes (W5-HB).

**Screen Wake Lock (red-team round 2: the ISO 12100 design measure comes before the attestation).** The app requests a screen wake lock (`navigator.wakeLock.request('screen')`, permitted by `screen-wake-lock=(self)`, RUN_PLAN §6.4) when a connected, enabled job reaches an unblocked Ready review. It releases the lock on leaving that review without starting. Start checks the live lock again. *Amended 2026-12-30:* If the request has no answer yet, Start waits up to 2 s for it, checks every start condition again, and sends at most one start. A denied request, or no answer in 2 s, refuses the start. Pause, Stop job, Spindle off, a lost or new connection, a changed plan, a hidden page, or leaving the step or the Job view ends the wait without a start. A refused start retains the lock while the review remains open. A started job keeps it through pauses and releases it on completion, stop, failure, a failed Start send, FAULT or LOST. The browser releases the lock when the document is hidden, so the app re-acquires it on `visibilitychange` back to visible. The safety bar shows "Wake lock: ON | OFF". Start is refused if the lock cannot be acquired, unless the user accepts C21 (expert mode). This version has no expert mode and offers no C21 override. A screen wake lock keeps the display awake; whether it also prevents OS sleep on every platform is UNVERIFIED (B-HIDE-1), so the attestation stays as a second layer.

**Before Start** the user attests: "Screen lock and sleep are disabled; I will stay at the machine." *Amended 2026-11-09 (OD-32, owner):* the attestation is part of the one start tick, in the words of C30's row. *Amended 2026-12-28, owner:* Start no longer asks for this attestation, either in the checkbox or under Details.

**`pagehide`, `freeze`, `beforeunload`:** record the `liveSession` marker in `device-safety` and send nothing. `beforeunload` shows a prompt while LIVE. *Amended 2026-12-30 (review session, stricter):* Record each unfinished live session separately, with the board id once identified. A clean Disconnect removes only its own marker. Connecting another board never clears an earlier marker. *Amended 2026-12-31, owner:* A marker that names another board no longer counts for a board with a known id once that board has been homed, has had its position set, or has been answered "Position is right" or "It hasn't moved" in a session that began while the marker was already there. For that board the marker is then treated as absent, including in the rule for a board no marker names. It stays, and still counts for its own board and for every other board. A marker without a board id still counts for every board. A successful Home machine or Set position, or the answer "Position is right" or "It hasn't moved" about an earlier session, removes this board's earlier markers and an earlier marker without a board id. On the connection an update made itself, "I've checked the machine" and "It hasn't moved" are about the restart and remove no marker.

**On load,** if the marker exists or `document.wasDiscarded` is true, show W6, which overrides NOT CONNECTED. The next connect goes to UNKNOWN. **(Amended 2026-11-04, owner, OD-18.)** W6 is no longer printed in the strip before connecting: the strip shows NOT CONNECTED (W7) marked as a previous session, and the warning is given once after connecting, as the Position panel's "Position not verified" line with its exits, while UNKNOWN holds. *Amended 2026-12-30, owner (a reload):* The next connect still starts in UNKNOWN. In one case Run then ends the reload check without an answer: every outstanding marker and the connected board have a known id, the board is identified, under full control and at rest with an empty planner, and complete fresh reads show home 0 and hom 0 on every configured axis, whether an id matches or not. The session then follows the rules of an ordinary fresh connection, without `positionVerify` and without homing evidence. This replaces "goes to UNKNOWN" for that case only. A board that still reads an axis as homed has not restarted, so "Position is right" stays an answer there. When an axis was homed before and nothing proves it now, the question comes without it. When no axis was homed, no question comes. A discarded page, a session this page left open, a connection lost while this page stayed open, update recovery, a reset, interrupted homing, a cut-off job, orphaned motion, unreadable state and any other reason for UNKNOWN keep their rules. *Amended 2026-12-30 (review session, stricter):* When no marker names the connected board and complete reads show any axis homed, or home 1, UNKNOWN stays, the question does not open by itself, and the Position card shows its exits.

**Overrun display** (both dialects):
- **Distance, a true upper bound:** the sum of queued segment lengths, plus lines in the RX window, plus arc lengths. Labelled "machine may continue up to N mm".
- **Time, an estimate:** computed with `v_eff = min(F, fr) × k` for feed moves (G1/G2/G3 and their sub-segments) and `v_eff = vm × k` for rapids (G0, G28/G30 legs), k = 0.5 by default (bench-tuned in B-WD-1). Labelled "about T s (estimate)". `fr` and `vm` are the smallest board value among the moving axes. **Amended in P0 review:** TinyG limits feed moves by the axis feed rate maximum `fr`, never by `vm` (EN plan_line.c:432-436 `_calc_move_times`; TG the same), so the earlier `min(F, vm)` under-modelled any feed move with `fr < vm/2` beyond what k covers. A move on an axis with no live `fr` (feed) or `vm` (rapid) is blocked.
- **F units:** F is converted with the units in force **before** the line's own G20/G21 (both firmwares set the feed before they apply the units: EN gcode_parser.c:627-633 vs :659; TG :455 vs :474). With unknown prior units, an F on the line is unknown and a feed move is blocked.
- **Rotary axes** (gap closed in P0 review): an A/B/C axis in **radius mode** (`am`=3) reads the word in linear units and turns it into degrees, `value × units × 360 / (2π × ra)` (EN canonical_machine.c:517-521 `_calc_ABC`; TG the same). The sanitiser takes the live `am` and `ra` of every rotary axis and models radius mode exactly; a move word on a rotary axis whose `am` is unknown, or in radius mode with an unknown `ra` or unknown units, is blocked. G28/G30 are blocked while any rotary axis is in radius mode or of unknown mode (440.21 converts the stored position again). Disabled and inhibited axes only ever move less than modelled. Rotary offsets (G10, G92, G43.1) are never radius-converted; 440.21 scales them by 25.4 under G20 (TG canonical_machine.c:669, :788-789), EN does not (dialect data `rotaryOffsetsUseUnits`). The EN tool length offset is applied to X/Y/Z targets only (EN canonical_machine.c:536-539 vs :556-563). Changing a rotary `am` is a typed C5.
- On EN, at most 20 blocks can be queued; on TG, 28.
- **Ceiling:** queued path length is limited so the estimate stays at or below the configured time (default 5 s, range 2–20 s). **A single line cannot exceed the ceiling:** the sanitiser splits any G0/G1/G2/G3 whose modelled duration exceeds it into sub-segments (§4.7 step 6a), and preview and preflight interpret exactly the split lines. C7 states the longest single move.

**Web Lock** `synthetos-machine:<board id>` is taken when entering LIVE. Other tabs get Pause-request and Stop-job-request buttons and are otherwise read-only. The worker holding it also holds `synthetos-tab:<tab token>:<machine lock>` for exactly as long, so a tab tells its own machine lock from another tab's. Revised in red-team round 2:
- Observer tabs watch the lock. When it is released (the controlling tab crashed or closed), they retire the request buttons. They show W29 "NO TAB CONTROLS THIS MACHINE" unless the observer last saw this controller at confirmed rest with the spindle and both coolant outputs off; then they show "No tab controls this machine." A missing, stale or contradictory observation, pending motion, a lost link or an uncertain close requires W29.
  *Amended 2026-12-29 (owner):* confirmed rest and output state govern the observer notice here and the hold warnings in §4.4 step 5.
- The machine worker acknowledges every stop request on the BroadcastChannel within 250 ms. Without an acknowledgement, the requesting tab shows "STOP NOT DELIVERED — use your E-stop".
- The worker accepts **only stop-class messages** (pause, stop job, spindle off) on the channel.
- When more than one machine is LIVE in this browser, a Pause or Stop job from any tab, including Escape, is broadcast to **every** LIVE machine worker, and the result lists each machine. Each controlling worker separately evaluates §4.4a Safe Z for an explicit Stop job. A broadcast alone never proves lift eligibility.
- Port exclusivity across Chrome, Edge and other programs (CNCjs) on Windows, macOS and Linux is inherited from OLD-S, not cited: UNVERIFIED, bench task B-EXCL-1.

**Audible alarms:** W3, W12 and FAULT during a job. The AudioContext is unlocked in the Connect gesture. Sound is never counted as a mitigation on its own.

**Normal disconnect** restores any pending temporary settings (H26) and any consented normalisation (H24) before closing. The reporting settings run sets at connect on EN (the `sr` list, `sv`, `si`; H24, H64) are left set.

### 4.4 Stop semantics (exact sequences)

**Pause button (feedhold), or Escape, on every dialect.** On every TinyG dialect the button is labelled **"Pause"** (W2). **Stop job** is the larger, primary stop control beside it (red-team round 2). *Amended 2026-11-02 (OD-6):* the labels were shortened; the button no longer says "spindle stays on" or "not an E-stop", and the Stop job button reads "Stop job", no longer "spindle off". Pause and Stop job sit in a fixed place in the machine strip of every view, quiet while the machine is idle and prominent while it is moving, held or has motion this page did not send (ORPHANED_MOTION); they are never disabled by a view, a mode or sign-in.
1. Await the in-flight single-line write (at most about 120 B, roughly 10 ms). XOFF never delays a realtime byte.
2. Write `!`.
3. Stop feeding.
4. Show "PAUSE REQUESTED". *Amended 2026-11-02 (owner, bench 1; tenet 3):* the word "requested" is never shown. Until a report shows the held class the machine strip shows "Pausing…"; it resolves to "Paused" or "Paused · spindle still on" (step 5) once the hold is reported, to "Paused: the machine was idle, nothing changed" when the machine was or comes to rest, or, after 2 s without a hold, to "Pause not confirmed. Use your E-stop if it’s still moving.". Pause and Stop job stay prominent while a hold is wanted.
5. When a report shows the held class, the state band shows the spindle state (reported, or UNCONFIRMED). When the spindle or coolant may be on, it shows **"PAUSED — SPINDLE MAY BE RUNNING"** (W30) plus W10; otherwise it shows "Paused" without W30 or W10. *Amended 2026-12-30:* W10 is left out while Stop job would send only `!`, because it promises the spindle off. The spindle or coolant may be on unless this connection holds a current, confirmed off state for the spindle and both coolant outputs, with no later start command. A missing, stale or contradictory report counts as may be on. The word "STOPPED" is never used for a hold. *Amended 2026-11-02 (OD-6):* the machine strip names the state in plain words: "Paused · spindle still on" when the spindle was commanded on, otherwise "Paused". A Pause pressed while the machine was idle is reported as "Paused: the machine was idle, nothing changed". While a change or a typed line is on its way to the board, or its read-back is awaited, it is only "Paused: the machine was idle".
6. If motion resumes while the user wants a hold, re-send `!`.
7. **Dwell case (H43):** if the executing line is a dwell, the firmware ignores `!`. On EN the session **sends ^D automatically** (`dwellStop`), because the operator asked to stop and the only immediate stop is to end the job; W26 explains what happened. On TG (no immediate dwell abort exists), show W26, highlight Stop job, keep `!` requested and re-send it at the first motion. *Amended 2026-11-06 (owner):* this step applies only to EN builds before 450.02 and to TG, and is not yet implemented (H43). On EN 450.02 and later the dwell needs no special case: steps 1–6 apply and the hold is reported at once; Stop job is still ^D.
8. **Hold timeout** (default on, 60 s, configurable 15–600 s per machine; turning it off needs expert mode). While HELD or PROGRAM_PAUSED with the spindle or coolant commanded on, a visible countdown runs (W31). "Keep paused" restarts it and needs a visible document. At zero, EN sends ^D (`holdTimeout`) and TG runs the flush sequence (`%`, `M5`, `M9`).

**Stop job, `tinyg-en`** (ends with spindle and coolant off immediately):
1. Await the in-flight write. Stop feeding. **If the last known `stat` is 12 (SHUTDOWN) or 13 (PANIC)**, stop here: `{clear}` cannot leave those states and ^D would raise nothing, so show "Use your E-stop" and offer the reset path (C15); the spindle state is unknown. (Amended in P0 review.)
2. Write **^D** (0x04).
3. Wait up to 2 s for ALARM with status 207 (stat 2, an `er` with 207). **If the machine is already in ALARM** (last known or reported `stat` 2: a limit 203, lost input 13, ...), no 207 will come: `cm_alarm()` returns without printing when the machine is already ALARM, PANIC or SHUTDOWN (EN canonical_machine.c:842-848). The existing alarm is then the stop (it already held, flushed and inhibited the outputs), and the sequence continues with step 4 naming that alarm and C13. (Amended in P0 review; the earlier text waited for a 207 that never comes and ended in W12 and FAULT.) Expected effects (PN §9.1): feedhold, planner flush, spindle and coolant off immediately, outputs inhibited. ^D is serviced in the main loop, not in the ISR: the RX ISR only sets `job_kill_requested` (EN canonical_machine.c:1853-1862) and the alarm is raised by `cm_feedhold_sequencing_callback`, which is dispatched after the report callbacks (EN controller.c:184-188 at tip 9569e1bd). A stalled main loop therefore delays the spindle-off. HIL-2.6 measures the latency with the host not reading (TX full). *Amended 2026-12-28, owner:* Clear alarm still requires an explicit action. It sends the existing clear intent directly without a C13 dialog.
4. Show "JOB STOPPED — spindle commanded OFF by the controller (alarm 207). Clear the alarm to continue." The spindle indicator shows "OFF (controller alarm)", not "confirmed": TinyG does not report spindle state.
5. The user confirms C13 (clear). Send `{"clear":null}` with `tid`. *Amended 2026-12-28, owner:* Clear alarm still requires an explicit action. It sends the existing clear intent directly without a C13 dialog.
6. Verify with polled reads (§4.2): stat ∈ {1, 3, 4}, `hold == 0`, `qr == plannerBlocks` (the bench-verified dialect constant, B-QR-1, never a value read at the handshake), and `vel == 0`, each in two consecutive polled reads 250 ms apart. This is the E114 check. On failure: FAULT with W12.
7. Position is kept (E044). Homed flags are kept unless the dialect reports otherwise; read `homx..` and require re-homing if any is 0.
8. Reset counters. Go to IDLE.

**Stop job, `tinyg-440`** (unchanged from OLD-S §4.4):
1. `!`.
2. Wait up to 3 s for HELD (skip if not moving).
3. `%`.
4. Wait up to 3 s for `qr` = plannerBlocks and stat ∈ {3,4} in two consecutive polled reads (or the polled `vel` = 0 fallback until B-QR-1).
5. `M5`, wait for its `r`, then `M9`.
6. Reset counters.
7. IDLE, spindle "UNCONFIRMED".

**Stop job, Phase 2 motion session** (*amended 2026-11-02, owner; supersedes "Stop job went out as Pause" from Phase 1 for these sessions*). Applies to a classified, approved board (no READ_ONLY; includes a FAULT, and classified ORPHANED_MOTION for Stop job and Spindle off) in a session with the motion flag on. *Amended 2026-12-30:* a FAULT alone keeps the full stop for every cause, except in ALARM, where only `!` is sent. With ORPHANED_MOTION and a FAULT from an unconfirmed stop, a restart banner, a failed write, an exception report or a changed footer, only `!` is sent. *Amended 2026-12-30:* pressed while the board is still identified or read, `!` goes out at once, and the full stop follows by itself when the board is then classified: once, on the same connection, and not after a board reset. *Amended 2026-12-31 (second identification):* when an unexpected response breaks the identification off, or arrives within 1 s after it ended without a board type, the FAULT latches and `!` goes out if the board was moving. Run then waits 500 ms and identifies the board again from `{sr:null}`, once per connection, with reads only. The FAULT stays. ORPHANED_MOTION is off during these reads and is judged again at their end; a Disconnect during them is not a clean one. This does not happen after a restart banner, a failed write, a lost link, an exception report or a changed footer, or after a first line that was answered as G-code or arrived damaged. *Amended 2026-12-31 (questions after Stop job):* reports of motion stop the identification. When Stop job or Spindle off is pressed before or after that, and the board reports a finished hold or rest within 3 s of the later of the two, Run asks the remaining identification questions, and nothing else, and the full stop follows. Further reports of motion do not make that time longer; a new press starts it again. ORPHANED_MOTION stays on. Nothing is asked after Pause alone, or after a first line that was answered as G-code or arrived damaged. When the hold is not reported in time, the board moves again or a question gets no answer, `!` is all that is sent. There are no jobs in Phase 2, so ^D is not used; it stays the Stop job of a running job from Phase 3.
1. Stop feeding (a jog's pieces, a go-to-zero sequence). Await the in-flight line.
2. Write `!`.
3. Poll `stat`, `hold`, `vel`, `qr` every 100 ms until two consecutive reads show the hold complete (`hold` 6) or the machine at rest with an empty planner, and every G-code line this session wrote for the motion has been answered, or given up after 2 s without an answer; a status read may still be owed. Up to 3 s. While Stop job waits for the hold or the flush, a status, mode or liveness read that has had no answer for 100 ms no longer holds up the next such read. For the last read of the cycle that may confirm the hold this is 250 ms. This is checked at the press and at each 100 ms tick. At most two reads are owed. A line that writes is never passed and never goes past a read. A slow answer counts for its own cycle until a later read is answered or 2 s have passed. Once rest is proven, status reads still owed are given up, and M5 does not wait for them.
4. If the board is held or the planner is not empty, write `%`. Then poll until `hold` is 0 and `qr` = plannerBlocks twice. Up to 3 s.
5. `M5`, then `M9`, each answered; then `G90` (and `G20` if the board was in inches).
6. Show "Stopped: queue cleared, spindle and coolant off". IDLE.
Any timeout: W12 and FAULT. *Amended 2026-11-03 (independent review 2026-11-03, R5):* "two consecutive reads" in steps 3 and 4 are two complete poll cycles, each of whose four reads was answered with status 0; a cycle with a rejected, damaged or missing answer does not count, and the count starts again, except when only its last answer is missing or damaged: then the count stays where it was (H56, H69). **Pause** in a motion session writes `!` and stops feeding; the hold is shown as "Paused" from polled state (W30 and W10 apply under the condition in step 5). **Resume** writes `~` only for a hold of motion this session sent, and shows "Resumed".

*Amended 2026-12-31:* If a Stop job closing line goes unanswered, or a jog, Go to zero or typed move outside a job, or a jog at a tool change, loses a travel or closing answer, Run latches FAULT at the timeout. Not yet when Stop job interrupts Home, a zero, an offset, Set machine position or a change of work coordinates: there a missing `M5` or `M9` answer shows the E-stop advice without a FAULT, and a missing `G90` answer shows nothing. It shows W12 only while hold or rest is unconfirmed. While the fault stands, W12 returns in the fault notice if the board reports motion, goes silent, drops the link or misses a stop deadline. With neither Stop job nor Pause pressed, Run ends the move as a release. After such a lost travel answer, Stop job and release send `%` only after the hold or rest checks above. Two fresh complete polls must then show rest and an empty planner before Run stops waiting for missing answers. Stop job sends `M5`, `M9` and `G90` (or `G90 G20`) in order, continuing after each answer or timeout. A release sends no `M5` or `M9`. A jog or Go to zero restores modes as above; a typed move puts back only what its raise changed (OD-31). Pause during a hold jog ends it as a release. Pause of any other move sends only `!`; then use Stop job, not Resume. At a tool change Run always sends the full Stop job, and the job ends as stopped. A job stopped this way counts as stopped, never finished. Run never reports the stop as confirmed. Acknowledgment waits until the stop has ended and the missing answers arrive or a flush sent after the loss is confirmed. No motion until the fault clears. If the board stays silent, use the E-stop and disconnect.

**Stop job, READ_ONLY sessions** (stock 449, unknown builds): only `!` is available. The UI says "Use your E-stop or the controller's own stop" and never sends ^D or `%` to an unclassified build.

**Escalation.** Any step that times out shows W12 and latches FAULT.

After any stop the tool never auto-clears an alarm. No stop sequence sends `^X`.

**Spindle off now** (safety bar button, visible whenever the spindle is commanded on):
- EN with a job active or motion: same as Stop job, without the Safe Z step (§4.4a).
- EN idle: `M5` then `M9`, each waiting for `r`.
- *Amended 2026-12-30:* a classified board under ORPHANED_MOTION or a FAULT: same as Stop job, because `M5` would wait behind the held moves. After one of the five faults named under Stop job: only `!` with ORPHANED_MOTION; `M5` then `M9` without it.
- TG: `M5` then `M9`, labelled "queued behind any held moves — use Stop job to end the job".

**Reset controller.** As OLD-S §4.4: Advanced disclosure, W16, W18, C15, then 0x18. Then UNKNOWN and re-homing. On TG, the guidance adds E128.

**Alarm handling while moving:**
- **TG (soft alarm):** `!` immediately, then `%`, latch FAULT, show "spindle may still be running" with Stop job.
- **EN:** stop feeding, latch FAULT, show the alarm meaning. The spindle is off by firmware (E019); show "OFF (controller alarm)".

### 4.4a Phase 3 jobs (amendment 2026-11-03)

**Load.** The page sends the file text to the machine worker, which reads the board's axis limits and modes, every offset, the position, the modal state, the G-code defaults and `rxm`, and sanitises the text with them (§4.7). A tool length (G43.1) counts as none while `ofs` is the sum of the saved offset and the G92. Otherwise Run works it out from the machine and work position read at one rest (`mpo`, `pos`, `mpo`, both `mpo` equal). Without these it counts as not read. The result is shown as a summary (blocks with their file line, warnings, tool changes, spindle speeds, the modelled time); the lines never leave the worker.

**Preparation (PREAMBLE).** *Amended 2026-11-03 (independent review 2026-11-03, R3):* first the prep reads of the load are taken again and the file is sanitised again with the board's position, offsets, modes and limits as they are now (job phase `checking`); a jog, an offset, a settings write, a mode change or an earlier run of the same job would otherwise leave the lines checked at load stale, with their splits and travel bounds describing moves other than the ones sent. What the check finds stops the start (the job is `blocked` with the findings, nothing sent); Stop job during the check ends it with no line of the file sent, and runs the full stop of §4.4: `!`, then `M5` and `M9` once the machine is shown at rest (*amended 2026-12-31*); a job started again after done, stopped or failed is checked the same way. Then `{"rxm":null}`; if it is not 1, `{"rxm":1}` (its answer carries footer revision 3, which the session accepts only for this write), then `{"rxm":null}` again. Nothing streams unless the read-back is 1 and the footer is revision 3. Where `{"rt":null}` listed `fi`, `{"rt":{"fi":2}}` (accepted only at quiescence); where it listed `job`, `{"rt":{"job":1}}`. *Amended 2026-11-08 (OD-19, owner: "option 1 for job start"):* the preview draws a file from `G21 G90 G17 G91.1`. After the prep reads and before the file is checked again, run finds the modes the file relies on, a mode being relied on when a line that depends on it comes before the file sets it (units: any move, axis word, arc word or `F`, and `F` on the line that sets the units, which the firmware reads first; distance: any move; plane and arc distance: any arc move; a mode set on the move's own line counts as set). For each relied-on mode the board, as read, does not hold (or that was not read), it writes `G90`, `G21`, `G17` and `G91.1` (edge-next only) on one line, in that order, through its own intent (`jobModes`, PREAMBLE only, that exact line), then takes every prep read again (*independent second review 2026-11-08, M1:* the offsets, stored positions and axis settings are printed in the board's units, so values read before a `G21` were inches) and confirms the modes it wrote; a mode this board cannot read back is never written (the start is refused), and a refusal, no answer or a read-back that differs ends the start with nothing of the job sent. The file is then checked from those values: on the board and in the check, the modes the file relies on are the preview's, and every value the check uses is in the units it was read in. (Offsets, position and limits remain the board's, as always; the preview's offline start assumes zeros.) A file that sets its own modes before it moves gets nothing. The check shows one plain line only when run expects to write something ("Run sets absolute mode and millimetres before the first line, as the preview shows."), a forecast from the board's modes as run knows them now that Start decides again from its own reads; the job card shows the board's distance mode and units near Start ("Absolute, mm"), from reads and run's own answered lines, never from reports (unknown while a job's lines run, after a resume, and after a FAULT; read again after the job with the offsets, `plan` and `admo`). Known and in the safe direction (second review, N7): an inch file whose `F` sits on the line that sets `G20` relies on the start units for that `F` (the firmware reads `F` first); on a board in inches run writes `G21` first, so that `F` is read as millimetres per minute, 25.4 times slower than meant. The work coordinate system and the motion mode are not written: the preview's G54 with zero offsets matches no board (Set zero and C31 match the work zero), and G0 and G1 move along the same straight line.

**Streaming (RUNNING).** One job line is written whenever the last `f[2]` less the job lines owed is more than 2; control lines (polls, `rt` lines) go one at a time and use the reserve. Answers are matched in two queues, data and control, because the board serves control lines first. *Amended 2026-11-03 (independent review 2026-11-03, R7):* a data answer is `{"r":{}}` or the firmware's echo of the line (`gc` when another sender left `jv` at 5, `n` for the N word from `jv` 4): run accepts both as that line's answer and does not write `jv`. Job lines have no answer timeout. *Amended 2026-12-31:* any other G-code line that got no answer in 2 s stays owed. Before the next G-code line, two complete polls in a row with a resting `stat`, `vel` 0 and at least 12 free planner buffers show that the board has no older line left, and the owed line is dropped as lost. When a poll gets no answer either, only the lines of a stop or a Spindle off still go out. Start and Resume are refused until the owed line is settled. A `qr` poll every 500 ms gives the planner gauge and a fresh `f[2]`.

**Stop points.** Feeding stops before a tool change (M6) and a breakpoint line, after a program stop line, and the final M2/M30 is held back until every earlier line is answered (H35). The job flag goes to 0 before run's own stops and after the last line, and back to 1 on resume (only with the capability). The queue drains: every line answered and two polled reads at rest (a program stop: stat 3 or 4, planner empty, `vel` 0). Then PROGRAM_PAUSED: the tool-change card (H74), "Stopped at breakpoint · before line N" (W43), or the program stop (W17). *Amended 2026-11-03 (independent review 2026-11-03, R6):* at a tool change the card comes only after `M5` and `M9` are each answered with status 0 (`outputsOff` first); a refusal or a missing answer ends the job with the E-stop advice (H74). *Amended 2026-12-31, owner:* the first tool change of a run is not a stop point when C42 was confirmed for its tool (H74).

**Pause, Resume, Stop job.** Pause writes `!` and stops feeding; HELD once two polled reads show the hold (or the machine at rest). Resume writes `~` when anything is held and streaming goes on from the next line not sent. A Pause pressed while Resume is still bringing the job back is kept until the next Resume: no further line goes out and a move already written is held; a spindle start already written still runs. *Amended 2026-11-03 (independent review 2026-11-03, R4):* a line refused while pausing or paused makes the job `refused`; Resume then needs Skip (C33) or the job is stopped (H70). Stop job: `!`, polled hold, `%`, the job lines still owed are dropped, polled empty planner, `M5`, `M9`, `G90`, then the conditional Safe Z step below. Show W42 only after verified final rest. *Amended 2027-01-01, owner:* Once the stop is over, with every closing line answered and no fault, Run sends `G92.1` if the board was read to have a temporary offset (G92), if that was not read, or if the file has a G92 line. This is an ordinary offset change on an idle machine, not part of the stop. If it is refused or gets no answer, the stop stays as it is, without a FAULT or E-stop advice, and Position keeps showing "G92 on". It is not sent after a fault, an alarm, a reset, a lost link, an unproven rest, or an `M5` or `M9` without an answer. The same holds when Spindle off ends the job. ^D is not used in Phase 3. A FAULT during a job ends it, never with the Safe Z step: integrity faults with the same flush sequence at once (an `er` comes with a controller alarm, which has already flushed and turned the outputs off, so none is sent into it), liveness faults after the grace period (W33).

**Safe Z.** On a qualified board and build, show the setting and explanation in local setup before use. Default to Automatic for a new setting, using the live Z maximum minus 1 mm only with trusted switch homing observed in this connection. Custom uses a locally reviewed signed machine Z in mm within the same limits. Off disables lift at once. Preserve a previous disabled choice. An invalid or empty custom value cannot enable a lift. Use Off if a tool cannot lift straight out with the outputs off. Setup never moves. Bind the effective setting to the run, profile revision, limits, board, firmware and connection at Arm. A completed M6 retains the binding. Any change to a bound value revokes this run’s eligibility. No build qualifies below TinyG firmware 450.09, or before isolated bench verification and explicit owner approval.

Stop immediately without waiting for any check, permission, storage or network. The controlling worker may raise Z once after verifying the stop of its own executing file or ordinary feedhold, including Stop job pressed in another tab or on an authorized paired pendant. A Stop job pressed while the board is still identified or read (its full stop follows by itself once the board is classified), or any stop that began before this job's Arm, never leads to a lift. Pause never lifts. Exclude Spindle off (even where it runs the Stop job sequence), a tool change, M0, optional stop, breakpoint, entry into those barriers, manual operation, the full stop Run starts by itself after a fault, a Safe Z setting of Off, a fault, an alarm, a limit hit, recovery, read-only, a lost link and any overlay. No lift on a fallback Pause, orphaned job or stale target.

Decide on the first explicit stop of this run only. Require a valid source and the current machine, connection and run. A pendant Stop job may lift only when the newest status report in this run, at most 500 ms old when the request arrives, shows this machine moving (`stat` 5, nonzero `vel`), and no later report shows rest, a hold, a dwell or a barrier. Exclude drain, pending operations and uncertain state. This applies to every paired pendant with the Stop job grant, on the direct path and through the relay, armed or not. A Stop job from another tab carries the press time on this computer's clock. Compare `performance.timeOrigin + performance.now()` at press and receipt. Reject a negative or unmeasurable age for lifting. Running or held, it counts as a local press if it arrives within 1 s of that time. Older, or without the time, it stops only. A pendant Stop while held never lifts. Never authorize from a later packet. Consume the opportunity permanently on dispatch, refusal, expiry, cancellation or skip: no duplicate can reopen it or extend the deadline, and permission is never persisted or replayed. A second independent stop cancels or interrupts the lift.

Keep STOPPING_JOB until finished. Any answer to a job line that arrives after `%` ends the lift chance for this run: that line may have been planned. Send no lift read until every closing answer has come back with status 0, and no banner or unreadable byte has arrived since `%`. After the closing answers require two new successful full rest cycles, empty queues, zero velocity, fresh complete spindle and coolant reports confirming off, fresh trusted position, Z switch-homed here and still flagged, linear enabled Z with proven direction and scale, unchanged verified setup and valid limits. A hand-set or inherited flag is insufficient. Require the board’s outputs off even for a hand-switched router. Neither physical standstill nor a Library tool record is required, and physical standstill is never inferred from commanded off. Require the rounded machine target strictly above current Z including uncertainty, within all limits and at least 1 mm below the maximum. If anything is uncertain, stay put. Never lower Z.

Send `G90 G21` alone and require its successful answer. Recheck all conditions at dispatch. From the last closing answer to the motion write allow twice the worst case measured on the bench, capped at 3 s. No lift before that measurement. Send `G53 G0 Z<target>` once only. Never resume a hold to lift. A further independent stop-class request, a gap over 250 ms in the worker's own timer since receipt or any doubt cancels the pending lift. Never delay a stop-class request. A Stop job, Pause or Spindle off during the lift writes `!` at once. A Pause during the lift ends the lift: `!`, a polled hold, `%`, a polled empty planner. It still never touches the spindle or coolant. Resume is refused for a lift on every path: this page, another tab, a phone and the keyboard. Supervise the lift separately for the distance divided by Z rapid in mm/s plus 1 s. Stop motion and jog release do not change. Require the answer, two complete rest polls, target read-back and restored units before success. An uncertain outcome invalidates position and invokes stop verification. W12 applies to unconfirmed rest. Report lift outcome separately from W42.

**End.** After the last answer and two polled reads at rest: "Job finished: N lines, ..." with the commanded spindle and coolant state (H48), `{"rt":{"fi":0}}` where a window was opened, then `rxm` is put back (H77).

### 4.5 Jog rules

As OLD-S §4.5:
- increments of 0.01, 0.1, 1 and 10 mm;
- the first move per axis after any `dir`/`scale` invalidation is 0.25 mm at min(100 mm/min, 10% of `vm`), with the expected step count shown (C3 formula);
- unhomed: the same steps up to 100 mm and Hold as in §4.5b, with W34 and no additional per-axis jog cap;
- 2 s time cap;
- `G21 G90 G53 G1 <axis><target> F<f>` with the target computed from a post-idle `mpo` no older than 1 s;
- units and distance mode restored and confirmed;
- one jog in flight; key repeat dropped;
- feed capped at min(`vm`, 50% of `fr`);
- the envelope checked when homed;
- keyboard jog off by default;
- no continuous jog in v1;
- a job's first feed move before any F word is a preflight block.

**EN additions:**
- Each jog line is followed by `M400` alone on a line. The next jog is accepted only after the M400 `r` and a report with `vel` = 0 (this replaces the pure timing inference).
- **Never use `jog*` tokens** (E157) or M114 for targets (PN §9.3).

### 4.5b Phase 2 bench motion (owner, 2026-11-02)

**Phase gate.** The machine worker uses `PHASE_2_RELEASE` only where the motion capability flag is on: `http://localhost` and `http://127.0.0.1` (the loopback bench server, any port) and `https://staging.run.synthetos.com`. Every other origin, `https://run.synthetos.com` included, keeps `PHASE_1_RELEASE` (T-S93).

**Preconditions for any motion intent** (the matrix plus the session): connected, classified and approved (no READ_ONLY); no FAULT, LOST, ORPHANED_MOTION, UNKNOWN or STALE (except the interrupted-Home Clear alarm under UNKNOWN in §3 From ALARM); not in ALARM (an alarm needs **Clear alarm** with C13 and the alarm's meaning); no job; nothing else in motion. The homing state (`home`, read at connect) is shown; while not homed every jog shows W34. After a reconnect (UNKNOWN), motion needs "I've checked the machine" (`positionVerify`). *Amended 2026-12-28, owner:* Clear alarm still requires an explicit action. It sends the existing clear intent directly without a C13 dialog. *Amended 2026-12-31:* a press that starts motion, sets zero or switches the spindle or coolant on while the connection's reads run is refused, never sent later.

**Jog.** Steps 0.01, 0.1, 1, 10 and 100 mm (0.001, 0.01, 0.1, 1 and 4 in), or Hold. Jog speed up to 5000 mm/min. Each piece is one line `G21 G91 G1 <axes> F<f>`, at most 150 ms of travel at the jog speed; at most 2 pieces are queued in the planner (`qr` polled after each piece). *Amended 2026-11-09 (owner, H50):* a step is one line of its whole distance; hold-jog pieces stay at 150 ms, with at most 4 queued. *Amended 2026-11-03 (independent review 2026-11-03, R2):* the firmware sets F before it changes units in the same block (gcode_parser.c order), so a first piece sent while the board is in inches would run at 25.4 times the feed; every jog therefore writes `G21` on its own line, answered, before its first piece. A step is one move. For each moving axis switch-homed on this connection, the worker checks each commanded endpoint in machine coordinates against the board's enabled travel bounds, even with `sl` off. Use a fresh starting machine position and travel values read with their units. Count all pending and sent increments once, using the values sent to the board. Refuse a step past a bound. From outside a bound, allow travel toward the range up to the opposite bound. Keep the usual Hold feed and lookahead. End Hold by the normal release path before queuing the first piece that would exceed a bound. If evidence is missing, end Hold or refuse the jog and refresh automatically with a single quiet read of `unit`, the affected axis groups and `mpo` under the existing read gates. Never start a refused jog after the read. Unhomed jogging is unchanged. The worker requires a visible page on this connection to start a jog or renew a hold. Hold jogs need a keep-alive from the initiating owner and press every 200 ms from dispatch and end on hide or after 500 ms without a matching renewal (H50). Ending a jog: stop feeding, `!`, then `%` once held (H56), then `G90` (and `G20` if the board was in inches). A jog that ran to its end waits for polled idle and restores the modes the same way. Keyboard jog (arrows for X and Y, Page Up and Page Down for Z) only while the jog panel has focus and the window is focused. *Amended 2026-11-08 (fake-serial finding):* "the board was in inches" and every mode a motion puts back (a jog's units; go to zero's distance mode and units, its units only since OD-19 below; a jog during a job's tool change, the job's distance mode, H74; the units a Stop job puts back with its `G90`, §4.4 step 5, read right after its `!` when nothing of run's was moving) are **read** with `unit` and `dist` GETs queued before the motion's first line, which the board answers in order after every earlier line; never taken from the live view. A filtered status report prints `si` ms after a change and samples then, so the last report a jog leaves can still show its own `G91` after its closing `G90` was answered: a second jog inside that window took `dist` 1 from it and ended with `G91`, leaving the board relative. Outside a tool change a jog always ends in `G90`. A mode read that is refused or damaged is unknown and is not put back (`G90` alone; units untouched); a tool-change return then stays refused as stated in H74. *Amended 2026-12-31:* For a hold started on the computer, the amended limit is four pieces of at most 150 ms each, with `qr` read after each piece. A pendant jog needs no visible page, and a pendant hold no 200 ms keep-alive (§4.5d). At most five of its pieces are queued or in flight at once, at most 250 ms of travel. The worker counts a piece from the moment it queues it. An answer accepting a piece never frees space; only a board report of the planner does. If that count is unknown, or does not fit the pieces written, or a travel piece or planner poll remains unanswered more than 150 ms after it was queued (the first poll: after the `G21` answer), the hold ends (§4.5d). *Amended 2027-01-01, owner:* While an axis is inhibited (`am` 2) and does not read 0, or was inhibited and has not been homed or had its position set since, Run starts no motion except homing that axis. Homing it or setting its position ends this. An axis that is still inhibited must read 0.

**Go to zero.** Per axis or all, and refused for an axis whose saved zero is open in the active system (§3). *Amended 2026-11-03 (independent review 2026-11-03, R1):* `G90 G21` first, on its own line, answered and followed by polled idle (G53 keeps G91 and G20, H53). Then, if X or Y moves: `G53 G0 Z<safe>` with `<safe>` never below the current machine Z, then `G90 G0 X0 Y0` (the axes asked for), then `G90 G0 Z0` if Z was asked for; at the end the distance mode and the units the board had are put back. Each line waits for polled idle before the next. C25 shows the path first. *Amended 2026-11-08 (OD-19):* go to zero ends in `G90`, like a jog outside a tool change, with `G20` when the units read before it were inches; it no longer puts back a `G91` it read. *Amended 2026-11-08 (OD-23):* the safe Z is `ztm − 1` only after a homing cycle this connection saw homed Z; otherwise (position set by hand, or before this connection) it is the current machine Z, so Z is not lifted, and C25 adds that the top of Z travel is not known. *Amended 2026-12-28, owner:* Go to zero asks C25 until accepted once in this browser and still asks whenever the hand-set position condition applies. The path calculation and motion checks remain.

**Set zero.** `G10 L20 P1 <axes>0` (G54, persisted on the controller; never G92, which is a temporary offset). C16 states it. The work offset (machine minus work position) is shown. *Amended 2026-12-28, owner:* Set work zero saves the offset directly without a C16 dialog. The same checks and read-back apply. *Amended 2027-01-01, owner:* Outside a job, a temporary offset (G92) on the board is taken off first (`G92.1`), because the next program end would take it off and move the zero. The zero counts as set only when the read-back shows no G92 and the zeroed axes at 0. At a tool change or program stop the G92 stays. A zero set during a job while a G92 stood on its axis counts as open once that job has ended: Start, for a file that uses that zero, and Go to zero are refused until it is set again.

**Spindle and coolant.** `M3 S<rpm>` (CW), `M4 S<rpm>` (CCW), `M5`; `M7` mist, `M8` flood, `M9` both off (TinyG has one off command for both). Readouts (`spe`, `spc`, `spd`, `sps`, `cof`, `com`) are labelled commanded, never measured. Spindle on needs C24 unless the user turns it off for the browser session. *Amended 2026-12-28, owner:* Manual spindle start asks C24 until accepted once in this browser. M3 and M4 share that answer with the buttons. There is no separate opt-out.

**Homing** (*amended 2026-11-02*). `G28.2 X0 [Y0] [Z0] [A0]` for the axes asked for, each configured (H65); C4 first. HOMING until two polled reads show the machine at rest after the cycle was seen running (or three in a row), then `hom`, `mpo`, `pos`, `ofs` and `home` are read back. Pause ends the homing (`!`, then `%` once held: a homing cycle is not resumed); Stop job runs the Phase 2 flush sequence. A G28.2 the board refuses ends at once, without a hold, and the homing state is read back. *Amended 2026-12-28, owner:* Homing asks C4 until accepted once in this browser. The answer covers later axis choices. Each request still checks the configured axes.

**Set machine position** (*amended 2026-11-02*). `G28.3 X0 [Y0] [Z0] [A0]`, after C26, for machines without homing switches (H67). Then polled idle and the read-back of `mpo`, `pos`, `hom`, `ofs` and `home`; UNKNOWN clears when the requested manual position is confirmed for X, Y and Z. This does not establish switch homing. *Amended 2026-12-28, owner:* Set machine position asks C26 until accepted once in this browser. Each request still needs an explicit action.

**Offsets** (*amended 2026-11-02*). Set work zero is `G10 L20 P<n>` in the active system (`coor` 1..6; refused when it is not known or G53; at a tool change see H74), saved on the controller (C16); its offsets are read back. **Temporary offset:** `G92 X0 [Y0] [Z0] [A0]` (C27) and `G92.1` (C28), not saved; `g92`, `ofs` and `pos` are read back. **Work coordinate system:** `G54`..`G59` (C29); `coor`, `ofs`, `pos` and g54..g59 are read back. In the Zero step, while the board is in another system than the one the file cuts in, the zero buttons and Probe Z are off and "Select G54 first" stands there (the file's system). One press of it sends the same selection as the button in Offsets. The zeros come back when the board itself reports that system. While a touch test is under way or the plate is still out, Probe Z keeps its place. Each change waits for polled idle before its read-back; a refused line ends it without a hold. *Amended 2026-11-03 (firmware bug hunt):* a `G10 L20` or `G54`..`G59` answered with status 13 (buffer full) is written again after about 0.5 s, at most 3 attempts in all, each refusal logged; after the third the change ends with a plain message and nothing changed. *Amended 2026-12-28, owner:* Setting or clearing G92 and selecting G54 through G59 no longer ask C27, C28 or C29. The active offsets remain visible.

**Write gate.** Motion lines are their own command kind in the session's write gate (writePolicy.ts). A line is written only if it matches the closed grammar above exactly (numbers bounded, LF-terminated, no other words), the session release allows motion, and the allow-matrix allows the intent that issued it in the current state. `%` is written only by the stop and release sequences, `~` only by Resume, `{"clear":null}` only by Clear alarm. ^D and ^X are still never written in Phase 2. *Amended 2026-11-02:* the grammar adds `G28.2`, `G28.3`, `G92`, `G92.1`, `G54`..`G59` and `G10 L20 P1..P6` (axis words `X0`..`A0` only), and each line kind is admitted only from the intents that may send it (no G28.2 issued as a jog). The status-report configuration lines are a separate kind (`report`, H64). *Amended 2026-11-03 (independent review 2026-11-03, R1, R2, R8):* the grammar adds `G21` alone (a jog's units line, from `jog` only) and `G90 G21`/`G91 G21` to the restore shapes (from `jog`, `stopJob`, `goToZero` and `resume`); the gate's GET cap (32 bytes) applies to GET shapes only, so a motion line up to its own cap (64 bytes, a three-axis jog piece) is judged by the grammar, not refused as an overlong GET. *Amended 2026-11-08 (OD-19):* the grammar adds `[G90] [G21] G17 [G91.1]` and `[G90] [G21] G91.1` (a job's start modes with the plane or the arc distance mode; `G21`, `G90` and `G90 G21` alone stay the `units` and `restore` shapes), admitted only from `jobModes`; `units` and `restore` are also admitted from `jobModes`, and `restore` from `alarmRestore`. Each of those two intents is admitted only as the exact line the session planned (the job's start-modes line while it is checking; the restore a cleared alarm asks for), anything else from them is refused (FAULT).

### 4.5c Probe Z (owner, 2026-11-07; H90)

**Where it runs.** On `tinyg-en` approved builds of fb 450.02 or later, full classification, the motion release, and the bench and staging builds only (the same switch as Phase 2 motion) until HIL-7.1 to HIL-7.4 are signed. Never on TG (it has no `prbp`, no `in1`-`in8`, no ALARM on a miss and no `G10 L20`), stock 449 or READ_ONLY. Never inside a job, at a manual tool change, or from the console: `G38.x` stays blocked by the sanitiser (§4.7).

**Preconditions** (the session decides them again for every command): the Phase 2 motion preconditions (§4.5b); IDLE_* at rest by polled values; no job; spindle not commanded on; the active work system is G54-G59; no temporary offset (G92) in force; exactly one X/Y/Z min or max input in mode 4 and it is a Z input, read from the board at connect; `prbp` and `zjh` read; the probe input's reading is 0 or 1 (not -1, not unread).

**Limits.** Plate thickness 0.1–50 mm, entered by the owner every time or prefilled from this browser with "Last used. Check it matches this plate." Depth limit: presets 3, 5 and 10 mm (default 5), or a custom value of 1–15 mm. Probe feed: presets 25 and 50 mm/min (default 25), or a custom value of 10–100 mm/min. Stop distance `L = F·√(F / (zjh·10⁶)) + F/60 × 0.005` mm, from the board's `zjh` (*amended 2026-11-08, OD-19:* converted from inches with the `unit` read with it, just before it, never the live view's); refused if `L` > 0.25 mm. These are the board-independent hard maximums; no setting raises them.

**Touch test.** While the touch test, Ready and the probe run, the session reads only the probe input token (`in1`..`in8`) every 150 ms (an exception to the no-poll-while-idle rule, limited to these steps). The pass needs the readings inactive → active → inactive in that order. It lapses after 2 minutes, on any change in position, base state, overlay or the input's configuration, and after the probe. Jog is refused from the touch test until the result.

**The probe.** After C39, in this order, each line answered before the next: `G21`, then `G91 G38.2 Z-<depth> F<feed>`, then nothing more until the outcome. The `G38.2` reply (status 0) is not completion. The outcome is the unsolicited `{"prb":{"e":..}}` report and the polled `stat`; stat 7 is PROBE. `e`=1 is contact; `e`=0 or any ALARM is not. A time limit of the depth at the feed plus 5 s ends the step as "no report".

**Setting Z.** Only after `e`=1, `stat` at rest, and no Pause or Stop job pressed since the probe started: `G10 L20 P<n> Z<thickness − L>` (`<n>` the active system), answered, then a 250 ms wait (EEPROM, firmware issue #298), then the read-back of `pos`, `ofs` and `coor`. The read-back must agree within 0.002 mm; otherwise the result says the zero is not confirmed. Then the units mode and G90/G91 are put back. *Amended 2026-11-08:* those are the values read with `unit` and `dist` GETs right before the `G21` (§4.5b, 2026-11-08), never the live view. It invalidates any job check like any Set work zero.

**After.** Lifting Z is the ordinary jog, on the owner's press only; nothing retracts by itself. While the plate is out (from the touch test until "The plate is off"), Start job and Spindle on are refused with "Take the touch plate and lead off first, then confirm it under Position." Pause, Stop job and Spindle off are never refused.

**Stops.** Pause writes `!` as always; during a probe it ends the cycle (ALARM 250 with no contact), so Resume is never offered and the result says Pause ended the probe. Stop job is ^D (ALARM 207). An ALARM is cleared only by the owner through C13; nothing is retried. *Amended 2026-12-28, owner:* Clear alarm still requires an explicit action. It sends the existing clear intent directly without a C13 dialog.

**Write gate.** Two new line shapes, `G91 G38.2 Z-<n> F<f>` (n ≤ 15, f ≤ 100) and `G10 L20 P[1-6] Z<n>` (|n| ≤ 50), each only as the probe's own line in the step that sends it.

### 4.5a Temporary homing search cap (TinyG, Phase 4)

As OLD-S §4.5a: snapshot, `pendingRestore` record in `device-safety`, write the temporary `tn`/`tm`, home, restore, read back, next-connect recovery with C17.

**Until Phase 4 ships** (Phases 2–3 on the bench), homing uses the board's existing travel. C4 states the full search distance `|tm − tn| + lb` computed from live values. The bench motors are unloaded on a fixture. *Amended 2026-12-28, owner:* Homing asks C4 until accepted once in this browser. The answer covers later axis choices. Each request still checks the configured axes.

### 4.5d Pendant motion

- A pendant hold lives until the newest echoed tick's send time plus 250 ms. Ticks are made and timed by the machine worker. A hold starts only with an echo age of at most 100 ms, within 300 ms of its first frame. It ends after 30 s.
- A jog started by a pendant belongs to that pendant's gesture. Only its own frames renew or extend it; the PC's renewals renew only the PC's jog. Any general stop (Pause, Stop job, Escape, the PC's release) ends it.
- Any general stop, disarm, grant change, path change or settings write ends every pendant gesture, handwheel included. A feed override change releases a hold and ends a handwheel gesture. Moving again needs a new touch.
- Its speed is capped so that, with a lost release, travel after the finger lifts is at most 5 mm, and so that, with the PC gone, the queue holds at most 5 mm. The cap is at most 500 mm/min, uses the lowest `jm` read since the last settings write and the current feed override, and is rounded down. No pendant hold when `jm` is unknown. Both faults at once, a lost release and then the PC gone, can reach v × (415 + 600) / 60000 mm: at most 8.5 mm. *Amended 2026-12-30:* The machine worker writes a hold piece only while the travel it has queued, that piece included, is at most 250 ms at the capped speed, and writes nothing while that count is unknown. Both faults at once, a lost release and then the PC gone, then stay within v × 565 / 60000 mm: at most 4.8 mm.
- A pendant step is at most 10 mm and runs to its end once accepted. A pendant handwheel queues at most 250 ms and 5 mm of travel, and drops the rest.
- Pieces and lookahead are those of §4.5b. *Amended 2026-12-30:* A pendant hold's pieces are at most 50 ms at the capped speed, with at most 250 ms of travel queued. A pendant handwheel keeps its own bound (250 ms and 5 mm).
- Arming ends on: the pendant's own disarm; 2 s without a frame; 5 minutes with no hold, handwheel move or applied command; the pendant leaving its screen; the direct path dropping; motion started on the PC; a settings write; an alarm, a fault, or a stale, unknown or orphaned position; LOST, a reconnect or a new machine epoch; another tab taking the machine; a page freeze, resume or reload; a worker timer more than 50 ms late or the two clocks disagreeing by more than 200 ms; a protocol error; the session ending. *Amended 2026-12-31:* Arming also ends when another pendant arms for the same machine.
- These bounds rest on measured touch, poll and write times. Until bench tests confirm them, the pendant stays off in production.
- Go to zero from a pendant is not allowed. If added later, every lapse must stop it.

### 4.6 Settings write pipeline

As OLD-S §4.6:
1. Gate.
2. Snapshot all allowlisted groups to `device-safety` and, if signed in, to the account as a settings backup (§4.10 rule 6).
3. Diff and write plan with risk classes.
4. Record `unit`.
5. `G21` and wait for its `r` (EN: then `M400`); confirm `unit` = 1.
6. One key per line, each read back (EN: with `tid`). A non-zero status stops the plan and offers rollback. **On EN, 106 plus `er` means a cycle was active** (EN persistence.c:88-92); on TG the refusal is status 9.
7. Restore `unit` and confirm.
8. Invalidate facts.
9. W20 after polarity, motor-map, scale or travel writes until the commissioning tests run.

Typed C5 for:
- homing input or direction, motor polarity, switch type or modes;
- **`spep`, `spdp`, `prbp`** (EN; `spep`/`spdp` are refused by firmware unless the spindle is off and the planner idle, PN §12.2);
- spindle PWM speed endpoints (`p1csl`, `p1csh`, `p1wsl`, `p1wsh`), only with the spindle confirmed commanded off;
- `sl=0`;
- jerk or velocity ×2 or more;
- travel changes;
- motor map.

Forbidden keys: PN §12.4.

**Session normalisation:** on EN, only the reporting settings run needs, set at connect and left set (H24, H64, OD-14). Where it is needed (TG `qv` for queue reports), it follows OLD-S §4.6 with W19 and restore.

**Amendment 2026-11-02 (settings writes on the bench and staging; H57-H63).** The pipeline as built:
1. **Gate:** the phase switch is on, the board is approved (not READ_ONLY), the allow-matrix allows `settingsWrite`, and the session refuses a second write while one is in progress.
2. **Snapshot:** before the first write of an apply, the full settings backup (every allowlisted group) is read, kept in `device-safety` and downloaded. If it is incomplete, nothing is written. Account backups follow with §4.10 rule 6 when sync ships.
3. **Diff and plan:** the pending changes are compared with the last read at the table's precision. The plan is screened as a whole (schema `screenWritePlan`: forbidden keys, reviewed overlay, ranges, enums, travel and switch rules) and ordered: communication keys last, `jv` very last. Every key is screened again in the session, against the values the session itself read.
4-5. **Units:** no G21 is sent. Instead the session reads `unit` right before each write, together with `stat`, `hold`, `vel` and `qr`, and writes nothing unless `unit` = 1 and the board is at rest. Lengths are therefore written and read back in millimetres, and the board's units are never changed by the settings path.
6. **One key per line**, `{"<key>":<value>}` with a plain decimal number. Its answer is awaited before any other line is sent (H57), then the key is read back. A non-zero status, an `er` 106 or 9, a read-back that differs at the table's precision, or no answer stops the plan, and revert is offered.
7. Not applicable: the units are never changed (steps 4-5).
8. **Re-read:** after the run, every group is read again and becomes this computer's reference. Facts that depend on the written keys are invalidated when the fact store is wired to writes. Until then, W20 is shown after any write.
9. W20 after a write of a key whose overlay says so (polarity, motor map, scale, travel).

The confirmation is C5. When a change is high-risk (switch type or mode, homing, motor polarity, power or map, axis mode, travel and soft limits, spindle PWM speed endpoints, the EN polarity keys `spep`/`spdp`/`prbp`, communications, or a jerk or velocity ×2), C5 also names each high-risk change with its consequence, each needs its own tick, and the word WRITE must be typed.

### 4.7 Sanitiser (job and console)

Order of operations (OLD-S §4.7, per dialect):
1. Normalise line endings to LF; never send CR or blank lines (E164 accounting, PN §7.3).
2. Comments: on **every TinyG dialect**, reject lines with text after a comment, leading comments followed by code, and unclosed `(`. Strip trailing comments.
3. Trim.
4. Drop empty and `%`-only lines.
5. Strip user N words.
6. Reject the line (this blocks the job) if:
   - it contains `!`, `~` or `%`;
   - it contains a byte < 0x20 other than tab, or ≥ 0x7F;
   - its first character is `$ ? H h {`;
   - it contains M100;
   - it is longer than 120 bytes after the N prefix;
   - it contains G38.x;
   - it contains a code unsupported by the dialect, a dotted code, or a modal conflict (EN rejects these too, E150/E152);
   - it contains negative F or S;
   - M6 without C14 (with C14, insert `M5`, `M9`, `M0` and mark that M0 as a barrier); *amended 2026-11-03 (Phase 3):* on edge-next an M6 without C14 is not rejected: it is reported as INFO "Run stops here for a manual tool change" and the line carries the tool, the spindle and coolant state before it and whether the file starts the spindle again before its next move (H74). *Amended 2026-12-31, owner:* at the file's first M6, when its bit can be confirmed at Start (C42, H74), the message is "Run stops here, unless you confirm this bit at Start.";
   - it contains M201.3 (EN);
   - TG only: G10 with L ≠ 2; **G18 arcs; G28/G30 under G20 or G91; G28.4; an `E` word**; more than 3 queued commands per line (E088);
   - EN only: G10 with L ∉ {2, 20};
   - both dialects: G93 (until B-E130).
6a. **Split long moves** (red-team round 2). Any G0, G1, G2 or G3, including modal motion with no G word, whose modelled duration at `v_eff` (§4.3: `fr` for feed moves, `vm` for rapids, rotary radius mode and F units as stated there) exceeds the queued-motion ceiling is replaced by explicit sub-segments that each stay within it. Straight moves are divided exactly. Arcs and helices are divided into sub-arcs with recomputed I/J (an R-form arc is re-expressed as I/J), with endpoints rounded to 0.0001 mm (0.00001 in) and continuity re-checked. Incremental (G91) moves divide the distance. The report lists every split. A move that cannot be split within tolerance is a preflight block.
7. Mark barriers: M0, M60, the inserted C14 M0, and M1 when optional stop is on. M1 when optional stop is off: TG drops it with a report entry; EN sends it (the firmware skips it, because `os`=0).
8. Mark the final M2/M30 for holdback (H35). Reject M2/M30 that are not the last motion-relevant line (EN), or warn (TG).
8a. **End state (H48):** if the interpreter's commanded spindle or coolant state at the end of the file is on, preflight blocks unless the user accepts C22, which appends `M5` and `M9` (on TG also before a final M2/M30, B-M2-1).
9. Prefix `N<k>`.

**Single source of truth (unchanged).** Preview, analyser and preflight interpret exactly the sanitised `SentLine[]` with dialect semantics (T-S1). The sanitiser always runs locally on the bytes that will be sent, never on server-provided analysis.

### 4.8 Flash gate (TinyG)

*Amended 2026-11-14 (owner): open firmware update page.* The firmware update at `/update/` is available without sign-in, as
the single exception to D1. On that page only: Connect in firmware role, the §4.8 flash sequence, the §4.6 restore it requires,
and recovery. The page is a separate entry whose bundle contains no motion, job, console, probe or jog code (build check), its
machine worker refuses every other command kind, and the server grants `serial=(self)` to that exact page and no other
unauthenticated document. Custom firmware stays in the signed-in workspace. Every operational step of §4.8 applies unchanged.

*Owner decision, 2026-11-14:* the open update page shows no E-stop warnings because it never moves the machine. On `/update/` only, omit the site-wide E-stop banner, intro and requirement row, the E-stop half of C6 item 5 (keep “The tool is clear of the work.”), and the E-stop advice in the restore dialog. All mains-off requirements and both DANGER notes about outputs switching a spindle or VFD on during flashing remain. Workspace and other-page wording is unchanged.

Amended 2026-12-28, owner: All Run pages now omit the W1 banner. The other exceptions for `/update/` still apply only there.

**Proposed amendment, 2026-11-12 (H92; wording pending owner review):** persist the bootloader quarantine before entry and retain it through all failures and interruptions. Connect/Reconnect use the restricted ESC/S bootloader probe while quarantined. Only a live firmware-ready banner permits normal traffic; the successful update also waits for that banner, without closing and reopening the port. No fixed sleep is proof of firmware. No failed or cancelled update sends `E`. The explicit Start firmware action for an unmarked bootloader is the sole separate exit path; it commits quarantine before E and waits up to five seconds for a banner. Storage failures and banner timeouts keep normal traffic blocked.

As OLD-S §4.8:
- identity check before anything bootloader-related;
- idle gate;
- C6 ordered checklist;
- automatic backup;
- image checks;
- Wake Lock;
- the stub-vector flow;
- guard filter;
- post-flash wait for the banner;
- **required restore** from **this run's local pre-flash snapshot** (H47), with spindle and VFD mains isolated until the read-back confirms `spep`/`spdp` (C18 to leave without it; C18 is a hard stop when the snapshot has `spep=0` or the profile or wiring says active-low).

EN-specific steps:
- The post-flash banner is the bare-`sr` form. Check `fb` (later also `fbs`) against the manifest.
- After the flash, re-run the full capability probe. The result must classify as `tinyg-en`, full, or the session stays READ_ONLY with "unexpected firmware after flash".
- The backup is also saved to the account when signed in. Restore always goes through §4.6 and the cross-build mapper, never directly from the cloud.
- **Restore source and baseline (H47):** the pre-flash snapshot taken in this flasher run is pre-selected and locked, and its hash is kept in `device-safety`. The diff is shown against that snapshot, not against the board's defaults. Choosing another backup is an explicit choice that shows machine name, photo, board id, `fb`, date and provenance.
- **Mains isolation through the defaults window:** C6 gains the box "Spindle and VFD mains are switched off and will stay off until my settings are restored and confirmed". After the restore read-back confirms `spep` and `spdp`, a blocking checkbox asks the user to confirm before restoring mains. W28 is shown from flash start until then, including after a failure and during xboot recovery, where the outputs float (PN §13.1).
- **`flashRestorePending`:** written to `device-safety` before the first page is sent (board id, machine id, snapshot hash, time) and cleared only after a confirmed restore. On the next connect to that board it forces the restore before anything else, as H26 does.
- A downgrade across config layout 2 needs a reviewed manifest flag and a full typed review of the mapped restore.

*Amended 2026-11-03 (firmware update, owner).* The flash gate as built, on the bench and staging only: identity (a classified TinyG dialect; an unclassified board only through recovery) → the session's idle gate → C6 (and C37 for custom firmware) → the settings backup stored → `{"boot":1}` → the same port reopened in bootloader role with the flasher's capability → ESC and `S` (the 60 s window) → `S`, `V`, `s`, `b`, `a` checked against the part → the raw EEPROM read and the application section read, stored by the page before anything is written → the stub page 0, pages N..1 (pages that already hold the right bytes are skipped), read-back of every page, the real page 0, xboot's CRC of the section, `E` → the reconnect, the version check, the settings compare, the required restore, the switch check. **`e` is never sent**; the earlier flow's step 7.4 (`e`) is withdrawn, and pages are erase-written by block writes (XB src/xboot.c:1173-1178). Wake Lock and the `beforeunload` guard are not yet wired to the flasher (B-FL-UX); W11 and W28 are shown instead.

### 4.9 Failure-mode table

OLD-S §4.9 rows still apply, with SIM read as NOT CONNECTED. Rows added or changed:

| Failure | Detected by | Behaviour |
|---|---|---|
| Session expires or user signs out elsewhere while LIVE | 401 from the API, BroadcastChannel from the other tab | W22; a running job and every never-gated action (Pause, Stop job, Spindle off, Reset, Disconnect, recovery) unaffected; new requests from the identity-gated set G denied until sign-in (RUN_PLAN §2.2); cloud save paused |
| Network loss while LIVE | fetch errors | Same as above. Nothing in the machine path uses the network |
| Identity service outage | sign-in fails | D1 (sign-in required): new requests from the identity-gated set G (Connect, Start, jog, home, settings write, flash…) are refused until sign-in works again; an already-connected session keeps its running job and every never-gated action (Pause, Stop job, Spindle off, Reset, Disconnect, recovery); library unavailable (RUN_PLAN §2.2). Amended 2026-11-14 (owner): the update page keeps working without the identity service. |
| Download hash mismatch | client re-hash | Hard stop "file damaged or altered"; not confirmable; file not loadable |
| Cloud profile head ≠ last applied from this browser | revision compare on connect | NEEDS_REVIEW with W23 and diff; nothing written until C19 |
| Profile edit conflict | 409 from the API | Diff and choose; never last-write-wins |
| Two machines match a board id | lookup | User picks; nothing preselected |
| Stock 449 or unapproved EN build | probe | READ_ONLY plus upgrade offer |
| EN status 13 on a job line | streamer | FAULT; firmware alarm 13; recovery card explains "damaged line, not run" |
| EN alarm 207 not seen after ^D | timeout | W12 and FAULT |
| E114 check fails after stop (`hold` ≠ 0 or `qr` short) | post-stop verify | FAULT, W12, guidance to use the reset button and re-home |
| Buffered M30 would clear an alarm | holdback rule | final line never sent while alarmed (H35) |
| Read of a non-allowlisted token attempted | read path guard | throw in code; FAULT if it happens while connected (a bug), never sent |
| Feedhold during a dwell | `line`/model | EN before 450.02 and TG: W26; Stop job highlighted. EN 450.02 and later: a normal hold |
| Logout attempted while LIVE | allow-matrix | denied with reason |
| Revoked app version calls the API | `X-App-Build` | API refuses mutations; LIVE refused at next entry (H27) |
| Preview URL or `workers.dev` serves the app | deploy config | disabled; smoke test fails the deploy |
| Advisory fetch fails | fetch error | Use the cached signed advisory if it is younger than 7 days; otherwise refuse LIVE (H27) |
| Advisory revokes this version while LIVE | 15-minute poll | Banner; new Arm, Start and jog denied; a running job, a hold and every stop are unaffected |
| Board held, paused, moving or queued at connect | probe (ENQ, `sr`, `hold`, `vel`, `qr`) | ORPHANED_MOTION with W32; only Stop job, Reset controller or Disconnect (H14, OD-12) |
| Wake lock unavailable or lost | Wake Lock API, `visibilitychange` | Start refused (C21 override); while running, re-acquire on visible and show "Wake lock: OFF" |
| Controlling tab gone while another tab observes | Web Lock released | Observer retires the request controls and shows W29, except after confirmed rest with all outputs off |
| Stop request not acknowledged by the worker | 250 ms timeout | "STOP NOT DELIVERED — use your E-stop" |
| Tab crashes between flash and restore | `flashRestorePending` | Next connect forces the restore first (H47) |
| Hold with spindle on reaches the timeout | hold timer | EN ^D; TG flush sequence (§4.4) |

### 4.10 Cloud and account rules (new; normative)

1. **The cloud never drives.**
   - No server-to-browser command channel exists: no WebSocket, push or remote start into the machine worker. The pendant relay is not one. It passes sealed frames it cannot read. Only the pendant gate, and the pendant worker's one Pause request on the cross-tab stop channel (B2), act on what a paired pendant sends, under the amendments below.
   - Nothing fetched from the API can cause bytes to reach the serial port without the same local load, preflight, Arm and confirmation path as a local file.
   - `protocol`, `safety`, `machine` and `flasher` contain **no network API identifiers** (`fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `importScripts`, `navigator.sendBeacon`, `RTCPeerConnection`, `RTCDataChannel`, `WebTransport`). This is lint-enforced.
   - Firmware bytes and the advisory verdict are fetched by the main thread and passed in, then re-verified in the machine worker.
   - **Amendment 2026-12-30 (pendant, watch).** Replaces the watch-only amendment of 2026-12-28. One pendant worker, in one Run tab per account, started by a tab that controls a machine, may hold one WebSocket to Run's pendant relay for each paired pendant, at most four, and one more while the member pairs a new pendant. It sends each pendant sealed status that the machine worker produces: position, machine state, job progress, the job's file name, the machine's name and limits, and short machine events. Under this bullet the machine worker receives on its pendant port only a counter made by the pendant worker, never anything a pendant or the relay sent; B2 and B3 add the records they name. Off in production until the owner turns it on.
   - **Amendment 2026-12-29 (pendant, stop).** A paired pendant may ask to Pause or to end the job. A pendant paired as the Run app may also ask to turn the spindle or coolant off, to end its own pendant motion, and to end its own arming. The pendant worker passes these requests as authenticated records on the machine worker's pendant port. The machine worker accepts them without a freshness check in every connected state, also while the tab is only observing (§4.3). For each new Pause, the pendant worker also posts one Pause request on the cross-tab stop channel (§4.3); like a Pause from any tab, it pauses every machine this browser controls. Both copies carry one identity. The machine worker acts on it once, whichever copy arrives first, while it remembers it (its last 1024 stops); a copy that arrives later can only pause again. Pause cannot be turned off for a paired pendant; removing the pendant is the only way. The pendant worker is therefore a new requester on the cross-tab stop channel. The PC does not show channel acknowledgements for its request. The pendant shows its own delivery state from the gate's acknowledgement on the pendant port: "Stop not delivered. Use the E-stop." when none arrives within 1 s. That line is this requester's STOP NOT DELIVERED (§4.3). A request aimed at a job that is no longer running acts only as Pause. A stop request never starts, resumes or enables anything, with one exception: a Stop job for the current run may be followed by the controlling worker's one Safe Z lift under §4.4a. From a pendant this needs the moving-machine evidence (§4.4a), never a hold. A delivery acknowledgement never authorizes motion. A pendant is never presented as an E-stop. Off in production until the owner turns it on.
   - **Amendment 2026-12-29 (pendant, control).** A pendant paired as the Run app, once armed, may also ask to jog by hold, step or handwheel, to set a work zero, to change feed override, and to resume a job paused by a plain pause, a breakpoint or a program stop. These requests are accepted only from a pendant paired as the Run app, and only over the direct local-network path. The PC cannot prove that a client is the official Run app; the kind recorded at pairing keeps honest clients apart. The machine worker contains no network API. Its pendant gate accepts only the closed record set of docs/pendant/wire-v2.md. It checks the pairing, this pendant's grants, that it is armed in this session, and freshness on the machine worker's own clock. It then makes the same session requests as the PC's own controls, which decide them unchanged. Pendant traffic that is lost, late beyond its freshness limit, repeated or reordered can never start or extend pendant motion. Losing it ends a hold within §4.5d. A step or a handwheel move already accepted runs at most to its own limit (§4.5d). At most one pendant is armed per machine. *Amended 2026-12-31:* A valid arm from another pendant disarms the armed one first. The new one moves only after the first one's motion has ended and the board reports it at rest. Any motion started on the PC disarms the pendant first. Arming ends on any lapse listed in §4.5d and is never restored automatically. Off in production until the owner turns it on.
2. **The network is never needed to stop, and never for the PC's own motion.** Pendant motion is the one case that depends on it. Losing it never starts motion, and ends a pendant hold within §4.5d.
   - Jobs stream from a local, hash-verified in-memory copy.
   - Session expiry, logout, a 401, an outage or network loss never pauses, stops, reloads or changes a connected session, except that it ends pendant arming and pendant holds. A pendant step or handwheel move already accepted runs at most to its own limit (§4.5d). A running job goes on.
3. **Facts, confirmations, overrides, E-stop acknowledgements and pending restores are never uploaded.**
   - Cloud profiles load as imports: facts need re-verification and the board must be re-bound.
   - The sync payload schema has no fields for these things, and the API rejects unknown fields.
4. **Never auto-apply.**
   - A stored profile is compared on connect and applied only through C19 and the write pipeline.
   - The same applies to wiring-derived "expected settings": per-key accept, never all at once.
   - **Profile field classes** (red-team round 2). Every MachineProfile field is classed as (a) a firmware setting, (b) a host gate, or (c) descriptive. Host gates are spindle kind (which gates W15), dual-motor layout, the queued-motion ceiling, jog caps, homing order, the hold timeout, the host-loss policy and Safe Z (§4.4a). A synced or imported value alone never authorizes lifting. A class (b) change that **loosens** a gate is shown in the same diff and needs C19 before this browser uses it, typed "WRITE" for a spindle kind changed away from laser or plasma, for the ceiling and for jog caps. The work envelope is never taken from the profile: it comes only from the live board's `tn`/`tm`.
   - On NEEDS_REVIEW the default action is **"Keep the board's settings and update the profile from the board"** (C23). It writes nothing to the machine (T-S70). Writing the profile to the board is the secondary action.
5. **Content integrity.**
   - SHA-256 of the raw bytes, re-hashed on download, hard stop on mismatch.
   - The device-local trust anchor gives NEW / CHANGED / SAME.
   - Arm binds to the hash.
   - Server-side analysis is informational only.
   - The trust state uses the hash computed locally after decompression, never the server's `sha256` field, and is keyed by machine, board, project, operation and tool note (H39).
6. **Settings backups may sync** (they are values, not attestations). Restoring one always goes through §4.6 with a diff against a local baseline (H47). The post-flash restore uses this run's local snapshot by default. The *pending-restore* and `flashRestorePending` records stay device-local.
7. **Storage partitions.**
   - *Amended 2026-12-29 (owner).* `device-safety` (pending restores, facts, trust anchor, last-applied revisions, bootloader marks, interrupted-homing records, job records, `liveSession` marker) is account-independent and is never cleared by logout, account switch or `Clear-Site-Data` (which never includes `"storage"`). An interrupted-homing record names a board id and the axes of a homing search; it is written before `G28.2` is sent and removed only after a home or G28.3 on this board whose read-back shows those axes homed. While it exists, that board's position is untrusted on every connection from this browser, and "I checked the machine" is not offered. *Amended 2026-12-30 (a job that was cut off):* A job record names only a board id: this browser started a job on that board and has not seen it end. It holds no file and no line, and it is no way to resume. Start stores it before the first line is sent and waits for that at most 500 ms; if the browser refuses or is slower, the job starts all the same. A Pause, Stop job or Spindle off during that wait acts at once and the job does not start. The record goes when the board is idle again with nothing outstanding, or when the job did not start; after a cut-off job, that takes a successful Home machine or Set position (§3).
   - `cloud-cache:<userId>` is cleared on logout or switch.
   - `pendant:<userId>` (this browser's pendant key, and each paired pendant's public key, name, kind and pairing hash) is device-local, never synced, used only while that account is signed in, and kept across logout.
8. **No deep link arms anything.**
   - A pendant pairing link opens the Run app and pairs. It never arms, connects a machine or grants control.
   - URLs may open a project or machine page.
   - They may never load, select or arm a job, apply a profile, or start a connection.
9. **No sharing at launch.** When it comes, shared items arrive as copies with provenance, in the NEW state, with full local checks.
10. **Board ids suggest; they never authorise.**
11. **Provenance comes from the server's session record or this browser's own key, never from the client payload.** `created_by_*` and `taken_at` are written by the server from the authenticated session. "Made on this computer" needs this browser's device signature. W24 is decided from session ids this browser recorded itself.

---

## 5. Required warnings (exact wording)

Signal words follow ANSI Z535 and ISO 3864-2 (OLD-S §5). **Single source:** every W and C string lives in `packages/safety/src/strings.ts`. A CI test parses §5–§6 of this document and fails unless every string matches byte for byte (T-S32). The synthetos.com landing page carries W1, checked by a cross-repo test at a pinned ref.

Presentation amendment (owner, 2026-11-03): routine explanatory text, including W7 and W13, is available through compact `?` help on hover, keyboard focus or tap rather than permanent paragraphs. The exact text below is unchanged. The short connection state and the existing W1 warning remain visible. Active fault notices, confirmations and Pause/Stop behavior are unchanged. Help must work before hydration and without JavaScript through hover/focus, and must not obscure or disable stop controls.

Amended 2026-12-28, owner: Put the Place clamp note, reported-output caution and custom firmware explanation in `?` help. Keep the notice about values read only at connection visible. Flash confirmations and warnings are unchanged.

Amended 2026-12-28, owner: Keep the short connection state visible. Remove the W1 bar for everyone, including visitors who have never connected.

- **W1 (persistent bar on every page of run.synthetos.com except `/update/`, per the §4.8 owner amendment of 2026-11-14):** "WARNING — This software is not an emergency stop. Your machine must have a hardwired E-stop that removes motor and spindle power. Keep it within reach whenever the machine is powered."
  Amended 2026-12-28, owner: Keep this wording in the Safety view. Do not display it as a persistent bar on any Run page.
- **W2 (pause button label, every TinyG dialect; amended 2026-11-02, OD-6):** "Pause". Tooltip: "Decelerates and pauses motion. The spindle and coolant keep running. Use \"Stop job\" to stop with the spindle off, and your E-stop in an emergency."
  Amended 2026-11-02 (OD-6, owner): the label is the single word Pause. The words 'spindle stays on' and 'not an E-stop' are no longer on the button: W1 stays at the top of every page (except `/update/` under the 2026-11-14 owner amendment in §4.8) and says the software is not an emergency stop, the tooltip above is unchanged, and the spindle-stays-on fact is shown with the paused state (§4.4 step 5). The Stop job button reads Stop job, without 'spindle off'. Pause and Stop job are still never gated.
  Amended 2026-12-28, owner: The Pause label and tooltip are unchanged. OD-6 no longer relies on W1 being visible above the controls. C1 confirms a tested hardwired E-stop but does not say the software cannot serve as one.
- **W3 (LOST banner, full width, `--danger`, `role="alert"`, audible tone):** "DANGER — Connection lost. The machine may still be moving and the spindle may still be running. Use your E-stop if anything is unsafe. Machine position is now unknown."
- **W4 (STALE banner):** "WARNING — No status from the machine for N s. Commands are blocked. What you see may be out of date."
- **W5 (before Start, and while RUNNING):** "WARNING — If this tab closes or sleeps, the machine keeps moving (up to N mm, about T s) and the spindle stays on, a fire risk. Keep this tab open and stay at the machine." *Amended 2026-11-09 (OD-32, owner: approve with fire risk):* short wording. Before Start it is shown in the start confirmation (C30), at the moment of the decision; while running, in the job card. It said: if the browser tab closes, crashes, sleeps or loses USB, the machine continues the queued moves (an estimate) and the spindle stays in its last state indefinitely, even after motion stops; a spindle left running against the work is a fire risk; disable screen lock and sleep, keep the tab visible and stay at the machine. *Amended 2026-12-28, owner:* Remove W5 from the start dialog and the standing note from Run. Keep the registered wording for reference.
- **W5-HB (replaces W5 only on an image whose D8 heartbeat passed HB-1..HB-13 and with `hbt` read back as armed):** "WARNING — If this tab stops responding, the controller is set to stop motion and turn the spindle off within about T s. This is not an E-stop and can fail. Keep this tab visible and stay at the machine."
- **W6 (previous session; overrides NOT CONNECTED):** "WARNING — The previous session ended while connected to a live machine. The machine may have kept moving after this page stopped. Check the machine before doing anything. Machine state is UNKNOWN until you reconnect and re-home." *Amended 2026-11-09 (OD-32, owner: approve with fire risk; the Reconnect after a crash row):* after the reconnect, W6 is given as one question on connect, in the machine message modal, never a banner: "Has the machine moved since last time?" then "The last session ended while connected, so Run can't trust the position. The machine may have kept moving after this page stopped." with "It hasn't moved" (positionVerify, one click: the question is the confirmation; only while the position count is proven unbroken, §3), Set position… (C26; after acceptance, “Set X, Y and Z to zero here” naming the axes set) and Later (closes it until the next connect; the Position panel keeps a way back). While UNKNOWN holds the machine strip says "Position not verified: the last session ended while connected." *Amended 2026-12-28, owner:* The UNKNOWN question remains. Home in the Position card and Set position in the question use the browser’s C4 and C26 answers respectively. *Amended 2026-12-30, owner:* When the connection was lost while this page stayed open, the question body is "This page lost its connection to the board, so Run can't trust the position. The machine may have kept moving after the connection was lost." and the strip says "Position not verified: this page lost its connection to the board." *Amended 2026-12-30 (a job that was cut off, §3):* when this browser's record says the board's last job was cut off, the question's title is "The last job was cut off." While the board reports the spindle on, its sentence is "The spindle is on. Stop job turns it off. The tool may still be in the work. Home the machine or set its position before the next job." Otherwise it is "The tool may still be in the work. Home the machine or set its position before the next job." The strip says "Position not verified: the last job was cut off." While the board is at rest, no job runs in Run and the board reports the spindle on, the strip also says "The spindle is on." With or without a record, that sentence follows the board's report and goes when the board reports the spindle off. *Amended 2026-12-30, owner (after a reload, §4.6):* For a reload only, this replaces the title and the answers of the 2026-11-09 question. The title is "Is the position still right?" When a marker names this board, the body is "Run closed while connected to this board. If the machine was bumped or moved by hand, choose Not sure." When a board's identity is not known, the 2026-11-09 body stays. The answers are "Position is right" (`positionVerify`, only while the position count is proven unbroken, §3) and "Not sure" (closes the question only). Neither moves anything. Set position… is in the Position card, not in the question. The strip is unchanged. A discarded page, a session this page left open and a connection lost while this page stayed open keep the 2026-11-09 question and its answers. A cut-off job keeps its own question. A job whose fault was acknowledged, found again as it was left (§4.5b), does not count as cut off: after a reload the title and answers of a reload apply, with the body of the 2026-11-09 question; after a Disconnect, the 2026-11-09 title and answers. *Amended 2026-12-30 (review session, stricter):* On a different board that reads any axis homed, the question opens only from Check… in the Position card, and its body is “Position not verified.” *Amended 2027-01-01 (no answer that trusts the position):* When neither “It hasn't moved” nor “Position is right” is there, the title is "Position not verified" and the button that closes the question is Later, also after a reload. Where the body would name Not sure, it is the 2026-11-09 body; where it would be “Position not verified.”, there is none. A cut-off job keeps its own title.
- **W7 (help beside the Not connected status; replaces the retired SIM band):** "NOT CONNECTED — no machine. Preview and setup only; nothing on this page is moving a machine."
- **W8 (LIVE band):** "LIVE — connected to <machine name> (<board id>, <firmware>) on <port>. Commands move the real machine."
- **W9 (unhomed envelope):** "Soft limits are inactive: axis <X> is not homed. The machine can travel past its limits."
- **W10 (feedhold spindle note; every TinyG dialect):** "On TinyG a feedhold does not stop the spindle or coolant. Use \"Stop job\" to end the job with the spindle off."
- **W11 (flash banner):** "DANGER — Flashing resets the controller. Motors lose holding torque and outputs may switch on or toggle. Do not unplug the board or close this tab until flashing finishes. An interruption in the last seconds can leave the board needing a programmer."
- **W12 (stop not confirmed, `role="alert"`, tone):** "DANGER — STOP NOT CONFIRMED. The machine did not report that it stopped. USE YOUR E-STOP."
- **W13 (preview help):** "NOTICE — This preview uses our interpreter, not your firmware. It can miss problems. Configure homing and firmware soft limits ($sl=1)."
- **W14 (wiring export without E-stop):** watermark "INCOMPLETE — NO E-STOP SHOWN". Footer: "This diagram does not replace a qualified electrician. Emergency stop circuits must remove motor and spindle power in hardware."
- **W15 (laser or plasma on TinyG; per build):**
  - TG: "Laser and plasma control on TinyG is not supported by this tool. This firmware has no output polarity setting and a feedhold leaves the output on."
  - EN: "Laser and plasma control on TinyG is not supported by this tool. A feedhold leaves the output on, so a laser would keep firing."
- **W16 (reset button):** "The reset button on the board is not an E-stop. A reset makes outputs float and may switch an active-low relay ON."
- **W17 (PROGRAM_PAUSED):** "WARNING — Program paused. The spindle and coolant may still be running (UNCONFIRMED): this firmware does not turn them off at a program stop. Wait for the spindle to stop, or use your E-stop, before reaching in."
- **W18 (Reset controller):** "WARNING — Resetting the controller drops motor holding torque, so axes that can fall (Z) may drop. Outputs float during the reset. Machine position will be lost and homing will be required."
- **W19 (session normalisation consent):** as OLD-S W19, verbatim: "NOTICE — These reporting settings are stored on the board. Other programs (CNCjs, ChiliPeppr, serial-port-json-server, your own scripts) read them too, and may stop working correctly if they change. This tool restores the original values when you disconnect normally. If this tab crashes, reconnect here and choose \"Restore original reporting settings\" before using another program."
- **W20 (after a polarity, motor-map, scale or travel write, before commissioning):** "WARNING — Direction and distance are not verified. Before running anything, check with small moves (1 mm or less), hand on the E-stop, that each axis moves the right way and the right distance."
- **W21 (wiring and power):** shown on the wiring checklist: "Switch motor power OFF before connecting or disconnecting motors."
- **W22 (signed out or offline while LIVE; inline, not modal):** "Signed out. A running job and Pause, Stop and Spindle off are not affected. Sign in again to start a job, jog, home, or change settings. Cloud save is paused until you sign in again."
- **W23 (stored profile changed):** "WARNING — The saved profile for <machine name> changed since this browser last applied it (revision <a> → <b>, changed from <device> on <date>). Nothing has been written to the controller. Review the differences before applying."
- **W24 (changes from a new sign-in):** "WARNING — This <profile | file> was changed from a sign-in this browser has not seen before (<device>, <date>). If you did not make this change, do not use it, and sign out everywhere from your account page."
- **W25 (READ_ONLY firmware):** "This controller's firmware (<fb>, <reason>) is supported read-only. You can view settings and send a feedhold, but not move the machine. <Upgrade to the approved TinyG firmware | Use your usual sender>."
- **W26 (stop during a dwell):** "The controller ignores feedhold while it is dwelling or waiting for the spindle. Use \"Stop job\" to stop now, or your E-stop."
- **W27 (Stop job result, EN):** "Job stopped. The controller turned the spindle and coolant off and is in alarm 207. Check the machine, then clear the alarm to continue."
- **W28 (flash and factory-defaults window):** "DANGER — Keep spindle and VFD mains switched off. While flashing, while the board is in the bootloader and until your settings are restored, the controller's outputs float or use factory polarity, which can switch an active-low spindle relay or VFD ON."
- **W29 (observer tab after the controlling tab is gone):** "NO TAB CONTROLS THIS MACHINE — the controlling tab closed or crashed. The machine may still be moving and the spindle may still be running. Use your E-stop."
- **W30 (state band during a hold, every TinyG dialect):** "PAUSED — SPINDLE MAY BE RUNNING"
- **W31 (hold timeout countdown):** "This job will be stopped with the spindle off in N s, because it is paused with the spindle on. Choose \"Keep paused\" to wait longer."
- **W32 (ORPHANED_MOTION):** "WARNING — This controller is paused, holding or still has queued moves from a previous session. This page did not send them and cannot resume them. Use \"Stop job\" to end them with the spindle off, or reset the controller."
- **W34 (jog panel while not homed; Phase 2, 2026-11-02):** "WARNING — The machine is not homed, so soft limits may not protect it. A jog can drive an axis into its end. Use small steps and keep a hand on the E-stop."
- **W33 (liveness FAULT countdown, `role="alert"`, tone):** "DANGER — This page lost track of the machine (<cause>). The machine is paused and the spindle may be running. The job will be stopped with the spindle off in N s. Check the machine now."
- **W35 (status report list set at connect; amendment 2026-11-02, H64):** "NOTICE — Run set this board's status reports to include position, spindle, coolant and tool. The list is saved on the board, so other programs that read its status reports see the change too." *Amended 2026-11-10 (OD-36, owner: 2 yes):* the first sentence named machine position and spindle/coolant only; it now names the tool too, which the list carries since OD-34. The second sentence, the disclosure H64 relies on, is unchanged.
- **W36 (another saved reporting setting changed at connect; H64):** "NOTICE — Run changed a reporting setting saved on this board: <setting> from <old> to <new>. Other programs that read its status reports see the change too."
- **W37 (the tool-change card; Phase 3, H74):** "WARNING — Tool change. The job is stopped and Run turned the spindle and coolant off. Wait until the spindle has stopped turning before you reach in, and keep a hand on the E-stop while you jog."
- **W38 (a refused job line; Phase 3, H70):** "WARNING — The controller refused line <line> (status <status>: <meaning>). The job is paused and nothing after that line is sent. Lines sent before it may still run. Use \"Stop job\", or skip the line and continue."
- **W39 (line mode set for a job; Phase 3, H77):** "NOTICE — Run changed a board setting for this job: it sends the job one line at a time (saved on the board). Run puts the setting back when the job ends; if this page closes during the job, the next connect from this browser puts it back. Programs that count characters need the old setting." *Amended 2026-11-09 (owner): plain wording; the rxm values are in the log and in Advanced. Shown only when run changed the setting (it writes rxm 1 only when it found another value), so the old setting is character mode; the next-connect restore is H77 mitigation 3.*
- **W40 (reset mid-job, `role="alert"`; Phase 3, H72):** "DANGER — The controller reset during the job. Everything queued is gone and the machine position is unknown. Outputs may have switched during the reset. Check the machine before doing anything."
- **W41 (breakpoint on a queued line; Phase 3, H75):** "Line <line> is already queued on the controller, so a breakpoint there cannot stop the job."
- **W42 (Stop job result in a job; Phase 3, §4.4a):** "Stopped at line <line>: queue cleared, spindle and coolant off"
- **W43 (stopped at a breakpoint; Phase 3, H75):** "Stopped at breakpoint · before line <line>"
- **W44 (line mode put back at connect; Phase 3, H77):** "NOTICE — Run had switched this board to line mode (rxm 1) for a job that did not end here. Run put it back to rxm <to> (saved on the board)."
- **W45 (after an update that changed settings; firmware update, H81):** "WARNING — The update changed this board's settings (<count> differ from your backup taken before the update). Restore them before you use the machine. Jobs and jogging stay locked until the restore is read back and the switch check is done. The only settings change allowed during the check is disabling an unfitted homing-only input."
- **W46 (the switch check after an update; H82):** "WARNING — Check your limit switches. The update changed the switch settings. Press and release each fitted switch. A limit switch can trigger an alarm. Release it and follow the alarm steps before continuing. Choose “Not fitted” only for a missing homing-only switch."
- **W47 (unsigned custom firmware; H85):** "WARNING — This is unsigned custom firmware. Run has not checked what it does. Run backs up the board's settings and its current firmware first, and the board stays read-only after the update unless you trust this build on this board." *Placement amended 2026-11-03 (OD-9, owner): W47 is shown at the moment of the decision, in the flash confirmation beside C37 (T-S126), not as a permanent banner on the Firmware & Backups hub (Board → Firmware since 2026-11-09, owner). Text unchanged.*
- **W48 (machine strip, a trusted custom build; H87):** "Custom firmware (trusted by you)"
- **W49 (recovery countdown; H80):** "Press Reset on the board now, or switch the board's power off and on. Run is waiting for the bootloader: N s."
- **W50 (old-firmware gate):** "This board runs firmware <fb>, older than the minimum <minimum> for its hardware. You can view it and back it up; update it to use jobs, jogging and settings changes."
- **W51 (Pause during a probe; Probe Z, H90):** "Pause won't pause a probe: it ends it in an alarm. To stop, use Stop job. In an emergency, use your E-stop." *Amended 2026-12-28, owner:* Shown in help on Ready and while starting, probing and setting Z.
- **W52 (a dropped lead; Probe Z, H90):** "If the lead comes off now, the board can't tell. Z keeps going to the depth limit. Keep your E-stop in reach." *Amended 2026-12-28, owner:* Shown in help on Ready.

---

## 6. Required confirmations (exact wording)

Typed confirmations are limited to:
- C5 when a high-risk key is involved;
- C10;
- C11/C19 when polarity or homing keys change;
- C18;
- C21;
- C19 for a host-gate loosening of spindle kind, ceiling or jog caps (§4.10 rule 4);
- the wiring "expected settings" accept for polarity or switch keys (which uses the C5 word).

An identity or chip mismatch on a flash, a bound-device mismatch on a profile, and a hash mismatch on a file are **hard stops**, not confirmations. Dialogs focus Cancel by default, and Enter never starts motion. All text is generated from live values through `strings.ts`.

| ID | When | Text | Type |
|---|---|---|---|
| C1 | At the first Connect in **this browser**, in full. *Amended 2026-11-09 (OD-30, owner: never show this to anyone after the first set of check boxes):* once accepted, no form of C1 is shown again in this browser, not the short form, not after a text change, not on a later day; it was shown at the start of every LIVE session (in full the first time, after a text change and on a new calendar day, otherwise the short form). The short form below is kept for the record and is no longer shown. Stored in `device-safety` as `ack.safety@<version>@<date>` (device-local, never synced). The account copy is display-only. | Full: "Before connecting, confirm: ☐ A hardwired E-stop that removes motor and spindle power is installed and I tested it today. ☐ Limit switches or soft limits are configured, or I will keep moves small. ☐ The work area is clear of people, tools and loose items. ☐ I am wearing eye and ear protection. ☐ I will not leave the machine unattended while it is powered." Short: "☐ My E-stop is within reach and I tested it today." | All boxes |
| C2 | **Retired** (there is no simulator). The ID is not reused. | — | — |
| C3 | First jog move per axis | As OLD-S C3, generated from `0.25 × (360/sa) × mi / tr` | Single |
| C4 | Homing (amended 2026-11-02: names the axes) | Phase 2–3: "Home <axes>? The machine will move each axis toward its homing switch until it triggers (the controller homes Z first). The search can travel up to <N> mm (|tm − tn| + lb from the controller's settings). Hand on E-stop?" From Phase 4: the OLD-S C4 text with the temporary cap. | Single *Amended 2026-12-28, owner:* Homing asks C4 until accepted once in this browser. The answer covers later axis choices. Each request still checks the configured axes. |
| C5 | Settings write | "Write N settings to <machine name> (<board id>)? Changes: <table>. High-risk changes: <list>." | Single; typed "WRITE" if high-risk |
| C6 | Flash | As OLD-S C6 (ordered checkboxes), **plus the box "☐ Spindle and VFD mains are switched off and will stay off until my settings are restored and confirmed"** (H47), then: "Flash TinyG <id> from build <old> to <new> (sha256 <short>)?" | All boxes in order, then single |
| C7 | Arm | "Arm job <file> (sha256 <short>, <state SAME/NEW/CHANGED>): N lines, units mm, WCS G54 (read from machine), X <min..max>, Y …, Z min <z>, spindle ON S<rpm>, estimated <t>, may continue up to <mm> mm (about <s> s, estimate) if the connection is lost; no single line queues more than <c> s (<k> long moves were split). Wake lock <ON>. ☐ E-stop in reach, work clamped, area clear, screen lock off." | Checkbox |
| C8 | Start | "Start <file> now?" | Single, within 60 s of Arm |
| C9 | Resume | As OLD-S C9, including the spindle-restart second step. *Amended 2026-11-08 (OD-20):* not shown: Resume after a pause, a breakpoint or a program stop is one click; C33 follows a refused line; a tool change has C35's button. The strings stay defined. | Single (+ single) |
| C10 | Run with unhomed axes (expert mode) | "Soft limits are inactive on X, Y. Type RUN UNHOMED to continue." | Typed |
| C11 | Retired into C19 | — | — |
| C12 | Override `hold-and-spindle-pause` to `drain` for this session (only where that policy exists) | As OLD-S C12 | Typed "BACKGROUND" |
| C13 | Clear alarm | "Clear the alarm? <meaning of the alarm code>. Position may be wrong; homing will be required." (EN 207: "The job was stopped. Position is kept; homing is recommended.") | Single *Amended 2026-12-28, owner:* Clear alarm still requires an explicit action. It sends the existing clear intent directly without a C13 dialog. |
| C14 | Preflight finds M6 | "This file has <k> tool changes (M6). The controller does not stop for M6. Insert \"M5 M9 M0\" before each M6? The sender will stop sending at each one and wait until the machine has stopped before asking you to change the tool." Declining blocks the job. | Single |
| C15 | Reset controller | As OLD-S C15. TG adds: "If the controller is stalled this may not work; press the reset button on the board." | Single |
| C16 | Set work zero (one question for the axes set; plain wording, owner, 2026-11-09; the machine positions and new offsets are shown apart, in Advanced only) | "Set <axes> zero at the tool's current position? The board saves it (as <G54>), so it stays until you set zero again." | Single *Amended 2026-12-28, owner:* Set work zero saves the offset directly without a C16 dialog. The same checks and read-back apply. |
| C17 | Restore after an abnormal end | As OLD-S C17 | Single |
| C18 | Leaving the flasher before restoring | "The board is running factory defaults (<key defaults read from the board>), which may not match your machine. Homing and jogging stay blocked until you restore. Type LEAVE WITHOUT RESTORE to continue." **A hard stop instead of a typed override** when the pre-flash snapshot has `spep=0`, or the profile or wiring says the spindle or VFD enable is active-low (H47). | Typed (or hard stop) |
| C19 | Apply a stored profile to the connected board | "Apply profile <name> revision <b> to <machine name> (<board id>)? <key-level diff against this machine's baseline (the last local snapshot or last-applied revision; "No baseline on this computer" if there is none), with provenance per change ("made on this computer" only with a valid device signature, otherwise "made elsewhere")>. High-risk changes: <list>." | Single; typed "WRITE" if high-risk |
| C20 | Arm a file in state NEW or CHANGED | NEW: "This file has never been run on <machine name> from this browser. Review the preflight report below before arming." CHANGED: "This file changed since you last ran '<name>' on <machine name> (<when>, from <device>). <diff summary>. Review the changes before arming." | Single (with the report and diff visible) |
| C21 | Start without a screen wake lock (expert mode) | "The screen may sleep or lock during this job, which can freeze or hide this tab. Type NO WAKE LOCK to start anyway." | Typed |
| C22 | Preflight finds that the job ends with the spindle or coolant on | "This file ends with the spindle <on, S…> and coolant <on> and no program end that turns them off. Append \"M5 M9\" so the job ends with them off?" Declining blocks the job. | Single |
| C23 | Resolve NEEDS_REVIEW by updating the profile from the board (the default action) | "Keep the settings on <machine name> (<board id>) and save them as profile revision <n+1>? Nothing is written to the controller." | Single |
| C24 | Manual spindle on (Phase 2, 2026-11-02), unless the user turned it off for this browser session | "Spindle will start (<direction>, S<rpm>). Hands clear?" | Single *Amended 2026-12-28, owner:* Manual spindle start asks C24 until accepted once in this browser. M3 and M4 share that answer with the buttons. There is no separate opt-out. |
| C25 | Go to work zero (Phase 2, 2026-11-02) | "Go to work zero on <axes>? The machine will move: <path>. Keep a hand on the E-stop." *Amended 2026-11-08 (OD-23):* when the machine position is set but not by a homing cycle this connection saw homing Z (set by hand with G28.3, or before this connection), Z is not lifted and this follows: "The machine position was set by hand, so Run does not know the top of Z travel: raise Z first if the tool is near the work or a clamp." | Single *Amended 2026-12-28, owner:* Go to zero asks C25 until accepted once in this browser and still asks whenever the hand-set position condition applies. The path calculation and motion checks remain. |
| C26 | Set machine position here, G28.3 (amendment 2026-11-02, H67; plain wording, owner, 2026-11-09) | "Set the machine's position to 0 here, without moving? Use this only on a machine without homing switches, with each axis where you want machine zero. If this spot is wrong, the travel limits and every move after it are wrong too." | Single *Amended 2026-12-28, owner:* Set machine position asks C26 until accepted once in this browser. Each request still needs an explicit action. |
| C27 | Temporary offset, G92 (amendment 2026-11-02, H68) | "Set a temporary offset so that <axes> read 0 here (G92)? It is not saved on the controller: a reset or a program end clears it, and Clear temporary offset (G92.1) removes it. The saved <system> offset does not change." | Single *Amended 2026-12-28, owner:* Setting or clearing G92 and selecting G54 through G59 no longer ask C27, C28 or C29. The active offsets remain visible. |
| C28 | Clear the temporary offset, G92.1 (amendment 2026-11-02, H68) | "Clear the temporary offset (G92.1)? Work positions go back to the saved <system> offsets." | Single *Amended 2026-12-28, owner:* Setting or clearing G92 and selecting G54 through G59 no longer ask C27, C28 or C29. The active offsets remain visible. |
| C29 | Select the work coordinate system, G54 to G59 (amendment 2026-11-02) | "Use <system> for work coordinates? Work positions, Set work zero and Go to zero then use its saved offsets." | Single *Amended 2026-12-28, owner:* Setting or clearing G92 and selecting G54 through G59 no longer ask C27, C28 or C29. The active offsets remain visible. |
| C30 | Start a job (Phase 3, 2026-11-03; short wording OD-32, owner, 2026-11-09) | "Start <file>? Work zero: <work zero>. Spindle: <spindle>. Keep a hand on the E-stop." *Amended 2026-11-09 (OD-32, owner: approve with fire risk):* it also named the number of lines sent. W5 is shown with it. Before it, the one start tick (OD-32) confirms what applies of C31, C36 and C32 and carries the attestation (§4.4) as "I'll stay here, sleep off", in one line: "I confirm: <phrases>." with the phrases joined by a middle dot; each confirmation's registered text is under Details in this confirmation. | Single *Amended 2026-12-28, owner:* Show C30 only when C31, C32, C36, C40 or C41 applies. The checkbox covers only applicable C31, C36, C42 and C32 phrases. C42 is only added to a checkbox that is shown anyway; without one, Run stops at the tool change. C41 can also answer C36. Otherwise a ready job starts with one press. Further presses are ignored until the job changes phase or the request is refused. *Amended 2026-12-31, owner:* when C40 or C41 is asked, C30's words stand under it in the same dialog, and Start anyway confirms both. When the check at Start finds another travel, the question is asked again with it, with the tick. |
| C31 | The board's work zero is not the plan's (Phase 3, H73) | "The board's work zero (<board>) is not your plan's (<plan>). The job cuts where the board's work zero is. Use the board's work zero for this job?" *Amended 2026-11-08 (OD-21, owner: Skip when they match):* not asked when the board's work zero is within 0.05 mm (each of X, Y and Z) of the plan: the zero planned on the Zero step, when the machine position is established (homed or set, no UNKNOWN), or the work zero saved for this file. Not comparable (position not established, no plan): asked. *Amended 2026-11-09 (OD-32, owner: approve with fire risk):* asked in the one start tick (C30) as "the board's work zero"; this text is under Details in the start confirmation. *Amended 2026-12-29 (owner):* when the user sets the board's work zero from Run during this job (a Zero button in the Position readout, or the Offsets controls) while the machine position is established, that point becomes the plan's zero for this job. C31 is then not asked for it. C31 is still asked when the board's work zero was set before this job, or changed outside Run, and differs from the plan. | One combined tick before Start (with C32, C36 and the attestation; this text under Details, OD-32) |
| C32 | The job starts the spindle (Phase 3, H52, H74) | "This job starts the spindle (<speeds>). It starts when that line runs, without another question. Hands clear of the cutter?" *Amended 2026-11-09 (OD-32, owner: approve with fire risk):* asked in the one start tick (C30) as "hands clear"; this text is under Details in the start confirmation. | One combined tick before Start (with C31, C36 and the attestation; this text under Details, OD-32) |
| C33 | Skip a refused line and continue (Phase 3, H70) | "Skip line <line> (<text>) and continue? The controller refused it, so it did not run. The job continues with the next line, which may not be what the file meant." | Single |
| C34 | Resume after a manual tool change (Phase 3, H74) | "Resume with <tool>? Run sends the tool change line <line>, returns to where the job stopped at a safe height if you moved the machine, and continues the job." | Not shown: Resume after a tool change is one press. |
| C35 | Start the spindle again after a tool change the file does not restart it after (Phase 3, H74) | "Resume, spindle on", the button itself, whenever the spindle turns on after the press, by run or by the file. | Single. It takes no press in its first second. |
| C36 | Start a job on a machine that is not homed (Phase 3, H73; replaces the typed C10 on the bench) | "The machine is not homed, so soft limits may not protect it. Start only if you have checked where every axis is and that the job fits. I've checked the machine." *Amended 2026-11-08 (owner: One box when both apply):* when C40 is asked because a move leaves the travel of an axis whose position is not known, C36 is not a box of its own: one box confirms both. *Amended 2026-11-09 (owner: yes use shorter words):* that one box is C41. C36 stays alone when the job fits the travel, and next to C40 when C40 is asked because a limit or a position was not read. *Amended 2026-11-09 (OD-32, owner: approve with fire risk):* asked in the one start tick (C30) as "axes checked"; this text is under Details in the start confirmation. | One combined tick before Start (with C31, C32 and the attestation; this text under Details, OD-32) |
| C37 | Flash unsigned custom firmware (firmware update, H85), after the C6 boxes | "Flash unsigned custom firmware <name> (sha256 <short>) to <board id>? Run has not checked what it does. Your settings and the current firmware are backed up first." | Single |
| C38 | Trust one custom build on one board (firmware update, H87; the place to revoke it renamed, owner, 2026-11-09) | "Trust <name> (sha256 <short>) on board <board id>? Run will let this exact build control this board as if it were approved. It never applies to another board or another build, and you can revoke it in Board → Firmware." | Single |
| C39 | Start a touch plate probe and set Z zero (Probe Z, H90) | "Probe Z? Z will move down at <feed> mm/min until the board reports contact, up to <depth> mm. On contact Run sets <system> Z so the tool reads <thickness − L> mm above the work (plate <thickness> mm, less <L> mm calculated stop distance). This is saved on the controller." with W51 and W52 beside it; the plate checkbox; Cancel has the focus. *Amended 2026-12-28, owner:* One Start probe action on Ready, with Cancel focused. W51 and W52 are in help. No plate-flat checkbox. Setup still requires confirmation that the spindle or router is stopped. |
| C40 | The job could not be checked against the machine's travel (OD-24, 2026-11-08; wording approved by the owner, 2026-11-08) | "Run cannot check this job against the machine's travel: <why>. Start only if you have checked that every move fits the machine." On a machine that is not homed, a move past travel asks C41 instead (C36 and C40 in one box). *Amended 2026-11-09 (OD-32, owner: approve with fire risk):* Start asks it in the travel modal: "Run can't check this job against the travel." then "<Why>. Start only if every move fits." with Start anyway (the answer) and Cancel; this text is under Details. | Answered at Start in the travel modal (Start anyway; this text under Details, OD-32) |
| C41 | Start a job on a machine that is not homed when a move leaves an axis's travel: C36 and C40 in one box (owner, 2026-11-09: yes use shorter words) | "<Axis> isn't homed, so Run can't check its travel and soft limits may not protect it. Line <n>: <Axis> would reach <value> <unit>, past its <limit> <unit> limit[, and <N> more]. I've checked where every axis is and that every move fits." <unit> is mm, or ° on A, B and C. It names the first move past travel; *and <N> more* counts the moves past travel after it, on any axis and line, and is left out when there are none. The start carries C40's finding for that move and the session matches it exactly (review S3). *Amended 2026-11-09 (OD-32, owner: approve with fire risk):* Start asks it in the travel modal: "This job goes past the <Axis> limit." then "Line <n> moves <Axis> to <value> <unit>. <Axis> stops at <limit> <unit>. <Axis> isn't homed, so its position may be off.[ Other lines go past too.]" (the count of moves is not shown: long moves are split, so it is not a count of lines), with Home <Axis> when homing is set up, Start anyway (the answer, which also answers C36) and Cancel; this text is under Details. When the board's work zero is not the plan's, the modal adds "Your work zero isn't where you planned it." and leads with Set work zero first. When the two can't be compared, this is not added, and Home <Axis> leads. On a board without homing, or once the axis is homed, Set work zero first leads until X, Y and Z are zeroed in every work zero the file cuts in; after that no button leads. When the file cuts in one coordinate system and the board is in another, it leads with "Select G54 first" instead (the file's system, G54 to G59). The button only opens Offsets and points to that system; the person selects it with their own press. | Answered at Start in the travel modal (Start anyway; this text under Details, OD-32) |
| C42 | The bit of the file's first tool change is already in the spindle (H74; owner, 2026-12-31) | Asked in the one start tick (C30) as "<tool> in the spindle", for example "T1, 3.175 mm 2-flute up-cut in the spindle". | One combined tick before Start (with C31, C36 and C32) |

Stop job and Spindle off now are never behind a confirmation: they are direct actions in every connected state and every overlay (§4.1 normative rule).

C18a note (power off → unplug motors → support Z → power on → flash; CIT-3) stands as in OLD-S §6.

---

## 7. What the software cannot guarantee

Show this list verbatim on run.synthetos.com/safety/.
1. It cannot stop your machine in an emergency. Only a hardwired E-stop can.
2. It cannot guarantee that a stop command arrives or how quickly it arrives. The command passes through the browser, the operating system, USB and the firmware.
3. It cannot stop the machine if the browser tab closes, crashes, is discarded or sleeps, or if USB is lost. The controller keeps running its queued moves.
4. It cannot turn off a spindle, laser or coolant if the controller does not obey or the link is lost. On TinyG a feedhold or a program stop (M0/M1) leaves the spindle running. At a tool change (M6) Run sends M5 and M9 itself before it shows the tool-change card, and the controller has to obey them.
5. It cannot see your wiring, your switches, your workpiece or the people around the machine.
6. Its preview and bounds checks use its own interpreter and can disagree with the firmware.
7. It cannot detect mechanical faults: lost steps, loose couplers, broken switch wires.
8. A completed bring-up journey records what you attested and what small tests showed. It does not mean the machine is safe.
9. Your account stores files and settings. It does not make them correct or safe for a machine. Review every change before you use it.
10. It is not certified to any safety standard.
11. It cannot protect you if the code served at run.synthetos.com is itself replaced by an attacker. Keep your E-stop within reach.

---

## 8. Safety review checklist

Required on every PR that touches `machine`, `protocol`, `safety`, `flasher`, `schema` (allowlists and schemas), `testkit` device models, jog/control/firmware UI, the run Worker headers, or any code that moves data between `cloud` and the machine path.

A second reviewer signs the "Safety review" approval. CODEOWNERS makes the owner a required reviewer for:
- `SAFETY.md` (the in-repo copy);
- `packages/safety/src/strings.ts`;
- `packages/safety/src/allowMatrix.ts`;
- `packages/protocol/src/dialects/**`;
- `packages/schema/allowlists/**`;
- `packages/machine/src/stop*.ts`;
- `packages/flasher/**`;
- `safety-advisory.json`;
- `firmware/manifest.json`;
- `workers/run/src/headers.ts`.

OLD-S §8 items 1–21 all apply. Read "sim" as `testkit`, and read item 20 as covering 0x18 and 0x04. Added:

22. ☐ No network API identifier is used in `protocol`, `safety`, `machine` or `flasher`, and nothing in those packages imports `contracts` or `apps/web/src/cloud`.
23. ☐ No code path applies a stored profile, wiring-derived setting or settings backup without C19 or C5 and the write pipeline.
24. ☐ Nothing uploads facts, confirmations, overrides, acknowledgements or pending-restore records. The sync schema is unchanged, or this document is updated in the same PR.
25. ☐ Library jobs are loaded fully and hash-verified before Arm. No code streams from the network.
26. ☐ Sign-out, account switching and deletion of the armed file are denied while LIVE. No sync UI appears over the safety chrome while LIVE.
27. ☐ All reads go through the per-dialect allowlist. No new readable token is added without review.
28. ☐ Dialect selection uses the capability probe and manifest, not `fb` alone.
29. ☐ ^D (0x04) and ENQ (0x05) are emitted only on `tinyg-en` and only by the intents named in §3 and §4.
30. ☐ Program stops are host barriers on every TinyG dialect. The final M2/M30 holdback is intact.
31. ☐ The test kit is not reachable from any production entry (dependency rule plus bundle scan).
32. ☐ API changes keep the CSRF rules (Origin, custom header, JSON only, no CORS) and scope every query by the session's user id.
33. ☐ Feedhold, Stop job and Spindle off now stay allowed in every connected overlay; the allow-matrix generator (T-S62) passes.
34. ☐ No user-visible string calls a hold "STOPPED"; the pause control carries W2.
35. ☐ Every check that needs `stat`, `vel`, `hold`, `qr` or `mpo` uses polled reads with `tid`, not filtered status reports.
36. ☐ Every new profile field is classified (firmware setting, host gate, descriptive), and host-gate loosening goes through C19.
37. ☐ Provenance fields are server-written; no API accepts a client-supplied `created_by_*`, `device_id` or `taken_at`.
38. ☐ No sanitised line can queue more than the queued-motion ceiling.
39. ☐ The connect sequence writes `{"sr":null}` first and no ENQ before a footer revision 2/3 (H49, PN §2.3).
40. ☐ Console (MDI) motion and spindle-on lines go through preflight, the ceiling and the target confirmation; no console path writes to the Transport except through `MachineSession` and `safety.allowed`.
41. ☐ Phase 2: every motion line matches the closed grammar of the motion command kind (§4.5b); no jog ever queues more than the lookahead; `%`, `~` and `{"clear":null}` come only from their named sequences; the motion flag stays off for the production host (T-S93).
42. ☐ Settings writes stay behind the phase switch (`SETTINGS_WRITES`, production off), the approval gate and the idle gate; one token per line with its answer awaited and a read-back; a backup before every apply; no forbidden, identity or communication key is writable.
43. ☐ (amendment 2026-11-02) Nothing polls while idle: no periodic GET, only the confirming reads §4.2 lists and one read-back per change; the full state is read at every connect; liveness comes from reports and the heartbeat (STALE after the silence window).
44. ☐ (amendment 2026-11-02) The status report list, `sv` and `si` are written only where they differ, one line at a time with a read-back, through the `report` kind and the `reports` release gate; never a `ram` key; the change is shown (W35, W36) and logged.
45. ☐ (amendment 2026-11-02) Homing, G28.3, G92/G92.1 and G54..G59 are separate intents with their confirmations (C4, C26–C29) and read-backs; each motion line kind comes only from its intents; UNKNOWN always offers its exits. *Amended 2026-12-28, owner:* Setting or clearing G92 and selecting G54 through G59 no longer ask C27, C28 or C29. The active offsets remain visible. *Amended 2026-12-28, owner:* C4, C24, C25 and C26 each ask until accepted once in this browser, with C25 repeated for a hand-set position. Answers live only in device-safety and are never uploaded.
46. ☐ (Phase 3, 2026-11-03) Jobs stay behind the jobs switch (`JOBS`, production off) and the motion release; the job is sanitised in the worker with live values; Start needs its confirmations (homed or C36, C31, C32).
47. ☐ (Phase 3) Job lines go out only in line mode (footer revision 3), never beyond `f[2]` less the owed lines less the reserve; only `r` answers are counted; every job line passes the gate as exactly its sanitised line.
48. ☐ (Phase 3) A refused line holds the job (W38, C33); a reset is a FAULT (W40); a tool change stops before the M6 with the spindle and coolant off (W37, C35); breakpoints stop before their line and say when they cannot (W41).
49. ☐ (Phase 3) `rxm` is written only by the `lineMode` intent: only if it differs, read back, and put back after the job, and at connect only with this browser's pending record (H77); the job flag is sent only where the capability probe finds it.
50. ☐ (firmware update, 2026-11-03) The flasher stays behind its switch (`FLASHER`, production off); the capability is minted only by the flasher's authorization and consumed by the bootloader-role open; the port reopened is the session's own selector.
51. ☐ (firmware update) No path can send `e`, `l`, an EEPROM write or a page at or above 0x30000: the closed command set, the frame guard and their tests are intact; every flash test asserts the fake xboot's erase count is 0.
52. ☐ (firmware update) Backups (settings token by token, raw EEPROM, the application section) are stored before the first page; after the reconnect the settings compare, the required restore and the switch check gate jobs, jog and settings writes in the worker, with only the H82 single-input exception.
53. ☐ (firmware update) The release list is verified per environment in the worker; simulator images never reach a real port; a trusted custom build is per board and per image SHA-256, local only, and never applies on production.
54. ☐ (Probe Z) Probing runs only on approved EN builds of 450.02 or later and only with a fresh touch test and C39; the zero is set only from `e`=1 with `G10 L20` corrected for the stop distance; Start job and Spindle on are refused while the plate is out; `G38.x` stays blocked in jobs and the console (H90, §4.5c).

---

## 9. Hardware-in-the-loop release checklist

Manual, and never in CI. Signed in `RELEASES.md` in the run repo, with the evidence attached: the browser transcript (EventLog export), the `tinyg_hil` run record, and Saleae captures where listed.

### 9.1 Bench rig (D10)
- TinyG v8 running the edge-next candidate image. A second TinyG on stock 440.21 for the fallback dialect (Phase 6). Due+gShield later.
- Unloaded motors on a fixture. No cutter.
- **A real hardwired E-stop that cuts Vmot.**
- On J6: a spindle LED, an active-low relay module and a logic probe (Saleae on J6 and on the step lines).
- A per-port USB power switch (uhubctl or similar), for host-loss tests.
- An Atmel-ICE for output reads (EN-HIL `tinyg_hil/ice.py`), optional.
- Chrome or Edge with `SerialAllowUsbDevicesForUrls` scoped to staging (B-POL-1).
- The bench runner takes the EN-HIL port lock `/tmp/tinyg-hil-<port>.lock`, snapshots settings with `python -m tinyg_hil`, drives the browser against **staging, running the exact attested artifact**, then restores settings and releases the lock.

### 9.2 Phase 1: bench read-only
- **HIL-1.1** Connect and identify EN. The transcript contains only allowlisted JSON GETs, ENQ and `!` (from the Stop button). Classification is `tinyg-en`, full. Record the probe answers (B-PROBE-1).
- **HIL-1.2** Connect to stock 449.01 (if available) and 440.21. Expect READ_ONLY (449) and fallback-classified READ_ONLY (440 until D22). The transcript contains no G-code.
- **HIL-1.3** C1 once per browser (amended 2026-11-09, OD-30): the first Connect in a browser shows the full list; a reconnect that day, the next day and after a reload shows no C1.
- **HIL-1.4** Two boards. The id binding works. Two profiles with the same board id: nothing is auto-selected.
- **HIL-1.5** Pull USB, reconnect: UNKNOWN. Press reset mid-session: the bare-`sr` banner leads to FAULT and then UNKNOWN.
- **HIL-1.6** Connect while another tool is running a buffered job on the board: no writes; state displayed correctly.
- **HIL-1.7** Stop request from a second tab while the controlling tab's main thread is frozen: `!` appears in the transcript.
- **HIL-1.8** Allowlist: run the app's "read all settings" and status polling for 10 minutes; the transcript contains no denied token (B-MD-1 evidence kept separately).
- **HIL-1.9** Feedhold during a slow move started from the EN-HIL harness: the hold is confirmed by a report; latency is recorded.
- **HIL-1.10** Orphaned motion (H14): start a slow job with M3 from the EN-HIL harness, hold it with a full planner and an RX backlog, kill the browser tab, reconnect. Expect ORPHANED_MOTION with W32; only Stop job and Reset controller offered; `~` never written; Stop job ends with the LED off.
- **HIL-1.11** Tabs and port exclusivity (B-EXCL-1): with the port open in Chrome, try Edge, a second Chrome profile and CNCjs, on Windows, macOS and Linux, and record whether each open is refused. Kill the controlling tab with motion or uncertain outputs: the observer shows W29. Repeat after a confirmed idle with outputs off: the request controls retire without W29. Block the worker: an unacknowledged stop request shows STOP NOT DELIVERED.
- **HIL-1.13** (*amendment 2026-11-02*, push-driven state) Connect run to a board whose status report list is the firmware default: the transcript shows the full state read, then `{sr:{...}}` once, its read-back, `{"rt":null}` and `{"rt":{"hb":1}}` answered with status 0 (*amended 2026-11-02*: `hb` is whole seconds, 1 to 60; the earlier `{"rt":{"hb":1000}}` was refused with 110); W35 is shown. Reconnect: no list write. Then leave the board idle for 10 minutes: the transcript holds no line from run, only heartbeat lines and reports. Move the machine from the EN-HIL harness: the position follows from reports. Pull the USB data line or stop the board's output: "No reports from the board" within 3 s. (*Amended 2026-11-02*, hold and dwell.) Pause a jog or a job and leave it held for 60 s, and run a `G4 P20` dwell: no "No reports from the board", and the transcript shows exactly one ENQ (0x05) and its `{"ack":true}` per 3 s of silence, and nothing from run while the machine moves; pull the USB data line during the hold: "No reports from the board" within 5 s. Afterwards CNCjs still works with the longer list.
- **HIL-1.12** Partial-line splice (B-SPLICE-1, H49): with a second program, leave `G0 X1` (of `G0 X100`) and, separately, a partial `$xvm=1` in the RX ring, close that program, then connect run. The transcript starts with `{"sr":null}`; the board reports an error for the spliced line; no motion (Saleae on the step lines) and no setting changed.

### 9.3 Phase 2: bench motion (jog, home, zero, stop job)
- **HIL-2.1** Every jog increment. First move 0.25 mm with the step count matching C3. M400 barrier present after each jog (EN).
- **HIL-2.2** Key held, then window switched: no runaway. A lost pointerup: one move only.
- **HIL-2.3** First-move scaling check with a deliberately wrong `tr` (set with the harness): the user sees the mismatch.
- **HIL-2.4** Homing on every axis with the existing travel; C4 states the computed search distance. Switch re-test required before the first homing of the session. *Amended 2026-12-28, owner:* Homing asks C4 until accepted once in this browser. The answer covers later axis choices. Each request still checks the configured axes.
- **HIL-2.5** Set work zero (G10 L2 and, on EN, L20): offsets read back; preflight invalidated.
- **HIL-2.6** **Stop job (EN ^D)** during RUN, HOLD, a G4 P10 dwell and an M3 spin-up: Saleae shows the spindle/coolant pins off within the measured time; alarm 207; position kept; the clear and E114 verification pass (B-KILL-1). Repeat 50 times during motion (B-E114-1). Repeat once with the host not reading (reader paused until the TX buffer is full) and record the ^D latency, which depends on the main loop (PN §9.1).
- **HIL-2.7** Pause during a G4 dwell. *EN before 450.02 and TG:* `!` has no effect (B-FH-1); on EN the session sends ^D automatically (`dwellStop`) and the LED goes off; W26 shown. *EN 450.02 and later (amended 2026-11-06):* no ^D and no W26; stat 6 and hold 6 are reported at once and the app shows Paused. Then: `~` before the timer ends (the next move waits for it); `~` after it ended (the next move starts at once); the timer ending during the hold (stays held, nothing steps); ^D (ALARM 207, outputs off); hold then `%` (the rest of the dwell is discarded).
- **HIL-2.8** Spindle off now: EN idle `M5`; EN running → ^D path.
- **HIL-2.9** Limit switch hit during a jog (switch pressed by hand): ALARM 203, axes un-homed, recovery card, re-home required.
- **HIL-2.10** Reset controller: W18 and C15, `^X` written exactly once, UNKNOWN.
- **HIL-2.11** Outputs test with the relay module: record the relay state at power-up, reset and flash entry (B-IO-1, PN §13.1 boot float).
- **HIL-2.12** Hold timeout: hold with M3 on; the W31 countdown runs; at zero ^D is written (EN) and the LED goes off; "Keep paused" restarts the countdown.
- **HIL-2.14** (*Phase 2, 2026-11-02*) Press-and-hold jog on each axis, then release; repeat ending with a window switch, a hidden tab and a frozen page (no renewals): each ends with `!` then `%` within the H50 bound, and `hold` reads 0 afterwards. Stop job during a jog with M3 on: `!`, `%`, `M5`, `M9`, the spindle LED off, "Stopped: queue cleared, spindle and coolant off". Go to zero from below the safe height: Z rises first. *Run 2026-11-10 (TG Firmware, bench 3, MSO step-train capture, test/run-jog-streams 05ca2cff, run's exact wire stream replayed):* on the released 450.02 and on edge-next alike. Step jog `G21 G91 G1 Y10 F1000` is one move: speed never under 96% of cruise, posy 10.000, steps within one DDA residual. Hold jog in 2.5 mm pieces, 4 queued: no braking (lowest 98% of cruise); `!` then `%` stopped it and flushed the rest, steps match posy. Pass.
- **HIL-2.15** (*amendment 2026-11-02*) Homing from the Home tab and from the Position card after Later on the UNKNOWN question: C4 names the axes and the search distance; only configured axes are offered; G28.2 once; IDLE_HOMED with `hom` read back. Repeat with Pause and with Stop job mid-homing: the axes read not homed. Repeat with a switch unplugged, hand on the E-stop, and record where the axis stopped (H65, H66). *Amended 2026-12-28, owner:* Homing asks C4 until accepted once in this browser. The answer covers later axis choices. Each request still checks the configured axes.
- **HIL-2.16** (*amendment 2026-11-02*) On a board with homing off: the explanation and Set machine position here (C26); G28.3; UNKNOWN cleared; the position read back (H67). *Amended 2026-12-28, owner:* Set machine position asks C26 until accepted once in this browser. Each request still needs an explicit action.
- **HIL-2.17** (*amendment 2026-11-02*) Offsets: select G55, Set work zero (G10 L20 P2), read back; G92 on X and Y, the temporary offset shown apart; reset the board: the temporary offset is gone and the page shows it after the reconnect read; G92.1 clears it (H68).
- **HIL-2.13** Hardwired E-stop (Vmot cut; TinyG logic is powered from Vmot, so the board stops): press it during a slow jog and during a held job. The app goes STALE then FAULT (or LOST if USB drops, B-PWR-1), never resends a line, and shows the recovery card. When Vmot returns, the banner after Ready gives FAULT then UNKNOWN; homing is required; record the J6 relay state during power-up (boot float, PN §13.1).

### 9.4 Phase 3: bench streaming (first real job)
- **HIL-3.1** A 100k-line job on EN. No FAULT. Free-header gating and XOFF observed. Lines in flight ≤ 10.
- **HIL-3.2** Feedhold latency during streaming, including under XOFF and with the ring near full (B-FC-1); `!` written while XOFF is in force.
- **HIL-3.3** Hold and resume (C9) mid-job; the preview progress follows `line`.
- **HIL-3.4** Stop job mid-job: LED off within the measured time; alarm 207; clear; E114 verification.
- **HIL-3.5** M0 and M6 (C14): the streamer stops at the barrier; PROGRAM_PAUSED only after drain; the LED stays on at a bare M0 (W17); with C14 the LED goes off; resume needs the spindle restart. (On 440.21 in Phase 6: the machine stops at the barrier even though the firmware would not.)
- **HIL-3.6** Pull USB mid-job (USB power switch): the measured overrun is at most the displayed mm bound; time recorded against the estimate; **the spindle LED state after drain is recorded** (expected: still on, matching W5).
- **HIL-3.7** Hide the tab for **at least 15 minutes**, then lock the screen (OS sleep disabled) for 15 minutes, then disconnect a remote-desktop session that was viewing the console: the job continues (`drain`), no heartbeat FAULT occurs while hidden, and the wake lock is re-acquired on return (B-HIDE-1).
- **HIL-3.8** During the job: expire the session, sign out in another tab, and disconnect the network: the transcript is unaffected; W22 shown.
- **HIL-3.9** Preflight blocks an arc past the envelope. EN arc soft-limit alarm when the check is bypassed through the harness.
- **HIL-3.10** An alarm mid-job (limit switch pressed by hand): FAULT, the firmware alarm stops the spindle (EN), no further lines are sent, and the buffered final M30 is not sent (B-M30-1).
- **HIL-3.11** EMI or plug-cycle stress test, if possible; E162 status 13 handling observed if an overrun can be provoked (B-N-1).
- **HIL-3.12** Watchdog with G4 P10 and spin-up delays (B-WD-1); ENQ probe latency with a full planner (B-ENQ-1).
- **HIL-3.13** Audible alarm on USB pull; W3 announced by a screen reader.
- **HIL-3.14** Verify the screen lock from eligible Ready review through the job, including pauses. Leave the review, end the job and lose the connection in separate runs and verify release. Deny the Wake Lock API and verify Start is refused. Exercise C21 only in a build offering expert mode.
- **HIL-3.15** A long single line (`G1 X300 F100`) and a long G2: the streamer sends split sub-segments; pull USB mid-move; the measured overrun is at most the displayed bound and the ceiling.
- **HIL-3.16** A job with a mid-file G92 and G10 L20: the machine DRO and the live marker (polled `mpo`) stay correct; stop verification under filtered reports gives no false W12 (B-POLL-1). *Amended 2026-11-07 (G92 frame fix):* also run braid_500mm.gcode (its own G92 on line 4) after Set work zero: the readout shows the executing line's coordinates with "G92 offset active", the drawn tool stays on the line being cut, and after M30 both drop the G92.
- **HIL-3.17** Integrity FAULT during a job (inject a `tid` mismatch through the harness): `!` then ^D immediately, LED off. Liveness FAULT (freeze the main thread while visible): `!`, W33 countdown, then ^D. Resume is not offered after either.
- **HIL-3.18** (*Phase 3, 2026-11-03*) Manual tool change: a job with M3, `T2 M6`, more cuts. The streamer stops before M6; the spindle LED goes off before the card shows (W37); jog Z up; one press on "Resume, spindle on": Z rises, X and Y return, the spindle restarts, `N.. T2 M6` is written, the job continues; `tool` reads 2.
- **HIL-3.19** (*Phase 3*) A refused line (a G1 past the soft limits with `sl` 1 on homed axes): the job holds at that line with W38; Skip line (C33) continues; repeat with Stop job.
- **HIL-3.20** (*Phase 3*) Pull USB mid-job and close the tab mid-job: no line after; the next connect is UNKNOWN; from the same browser the board's `rxm` is put back (W44); from another browser it is left as found.
- **HIL-3.21** (*Phase 3*) Press the board's reset mid-job: SYSTEM READY, FAULT with W40, nothing more written.
- **HIL-3.22** (*Phase 3*) Start with the board's G54 set before this job and different from the plan: the Run list warns and needs C31; not homed: C36. Set zero in Run's Position readout during the job: the plan takes it and C31 is not asked.
- **HIL-3.24** (*OD-33, 2026-11-10; B-FC-1*) A board on `$ex=2` (RTS/CTS) with run's `flowControl: 'none'`, line mode and RTS asserted: a 296-segment circle streams clean, every line answered (299/299), ending at 0,0. With RTS released the board holds all its output (a `{stat}` GET gets no answer within 2 s) and releases it when RTS is asserted again. **Passed** by TG Firmware on 450.02 (bench 3) and edge-next (bench 2): TinyG branch `test/bfc1-ex2-line-mode`, `tests/hil/tests/diagnostics/test_bfc1_ex2_line_mode.py`.
- **HIL-3.23** (*Phase 3*) Start on a board in character mode (`rxm` 0): `{"rxm":1}`, its read-back, footer revision 3, the job, then `{"rxm":0}` and its read-back; CNCjs streams correctly afterwards. Record the free-slot counts (`f[2]`) during a 10k-line job.

### 9.5 Phase 4: settings write and configuration
- **HIL-4.1** Write and read back each risk class, including `spep`, `spdp`, `prbp`. Rollback works.
- **HIL-4.2** A write during motion: 106 plus `er` (EN) and status 9 (TG) are handled as refusals.
- **HIL-4.3** Units restored after writes.
- **HIL-4.4** Apply a stored profile with C19: only the diffed keys are written; a connect with a newer cloud revision writes nothing until confirmed (T-S42 on hardware).
- **HIL-4.5** Temporary homing cap: pull USB mid-homing, reconnect, NEEDS_REVIEW, C17 restore; values read back equal to the snapshot (B-HOME-1).
- **HIL-4.6** After a polarity write: W20; `dir.*` cleared; the direction test is required.
- **HIL-4.7** After a session, CNCjs connects and streams correctly with the reporting settings run left set on EN (the `sr` list, `sv`, `si`; H24).
- **HIL-4.8** (amendment 2026-11-02, B-EEPROM-1) EEPROM stall: time a persisted write, and send a GET during it from the EN-HIL harness: record how long the board stalls and which bytes are lost. With run, apply 10 changes with the `mpo` and readout pollers running: the transcript shows each write's answer before the next line, and every read-back matches.
- **HIL-4.9** (amendment 2026-11-02) High-risk changes on the bench: change `st` and one `xsn` with the switches wired. The confirmation names the consequence and needs the ticks and WRITE. After applying, the switch test shows the inverted reading. Revert from the backup restores it, read back.

### 9.6 Phase 5: flasher
- **HIL-5.1** B-FL-1 on EN: interrupt after the stub, mid-pages, and just before the final page 0; the board stays in xboot and a retry succeeds. Watchdog during `e`; a 2 s host stall; a power cut and a USB pull during the final page 0 write (record the outcome).
- **HIL-5.2** B-FL-2: scope PF5/J6 SpinDir, the spindle and coolant pins (EN boot float interval), and DRV8818 ENABLE and STEP during reset, in xboot and while settings load.
- **HIL-5.3** Image approval run (D5) for the exact EN release image: the EN-HIL suite (motion gate on) plus Phases 1–4 of this checklist. Signed per image hash.
- **HIL-5.4** Leave the flasher without restoring: C18; homing and jog blocked.
- **HIL-5.5** Restore from a cloud-saved backup chosen explicitly (not the default): machine, board id, `fb`, date and provenance shown; diff against the local baseline; mapper and C5; read-back matches.
- **HIL-5.6** Flash 440.21 → EN, then EN → 440.21 if the downgrade is approved; the mapper output is reviewed.
- **HIL-5.7** Flash a board whose snapshot has `spep=0`, with the active-low relay on J6: record the relay state from flash start to restore read-back (expected ON during defaults, which is why W28 isolation exists); kill the tab after the flash and reconnect: the restore is forced first (`flashRestorePending`); C18 is a hard stop.
- **HIL-5.8** (*firmware update, 2026-11-03*) Flash the edge-next release from the signed staging list: the transcript shows ESC, `S`, `V`, `s`, `b`, `a`, the EEPROM and application reads, the stub page 0 first and the real page 0 last, never `e`; the version check passes; a `.hex` with one byte changed is refused before the bootloader is entered.
- **HIL-5.9** Pull USB mid-flash and close the tab mid-flash: the board stays in its bootloader (LED blinking); recovery (unplug, replug within the countdown) flashes it; record the xboot watchdog period (B-FL-WDT) and the 4.8 s and 60 s windows.
- **HIL-5.10** Flash across an EEPROM layout change (450 to 440.21 and back): the compare lists `st` and the switch modes; the restore is required and reads back; jobs and jog stay locked until the switch check has seen each wired switch open and closed.
- **HIL-5.11** Put a firmware backup back, and flash a custom build: READ_ONLY afterwards; trust it (C38): full, W48 shown; revoke: READ_ONLY again; another board with the same build stays READ_ONLY.
- **HIL-5.12** A board on 440.21 (below the minimum): identified, viewable, backed up; opens on the Update panel; jog, jobs and settings writes refused until it is updated.

### 9.7 Phase 6: public beta and 440.21 fallback
- **HIL-6.1** Repeat HIL-1.x to HIL-3.x on stock 440.21 with the TG dialect: byte window with the rev-1 cross-check; no 0x04, 0x05, 0x11 or 0x13 in the transcript; the M0 barrier stops the machine; G18 arcs blocked; Stop job flush sequence; E128 reset caveat shown.
- **HIL-6.2** Guided bring-up end to end on a clean board: B0 to B7.
- **HIL-6.3** Shared-computer flow: user A logs out, user B logs in; facts and pending restores survive; the cloud cache is cleared.
- **HIL-6.4** The production deployment equals the staging artifact (code hash). The HIL record identity is (code hash, manifest hash). Production rejects bench-channel manifest entries by their signed environment field. Headers verified.
- **HIL-6.5** **Real loaded machine** (the bench fixture has no cutter and no mass): on a real machine with a real spindle or VFD, a Z axis that can drop and a tested hardwired E-stop, on staging with the release-candidate artifact: HIL-2.4, 2.6, 2.13, 3.4, 3.5, 3.6 and 3.15, plus a real cut from a library file. Record spindle run-down time after ^D and after the TG flush, the measured overrun against the displayed bound with real mass (re-tune k, B-WD-1), and whether Z holds after alarm 207 and after an E-stop. Repeat on 440.21 if D22 enables it.

### 9.7a Probe Z (owner, 2026-11-07; H90)

- **HIL-7.1** Touch test with a real plate and lead on the Z min input: inactive, active, inactive; a dropped lead, a shorted lead and the 2-minute lapse each give their copy; nothing moves.
- **HIL-7.2** Probe at F25 and F50 onto a plate of measured thickness: contact, the zero set, the read-back agrees; compare the reported overshoot with the calculated stop distance (Saleae on the Z step line).
- **HIL-7.3** No contact (lead off on purpose, plate absent): Z stops at the depth limit, ALARM 250, zero unchanged; Pause during a probe: ALARM 250, no Resume offered; Stop job during a probe: ALARM 207, no zero.
- **HIL-7.4** Plate out: Start job and Spindle on refused until "The plate is off"; Pause, Stop job and Spindle off still work.

### 9.8 D8 heartbeat (only for an image that advertises the `cap` bit)
HB-1..HB-14 as listed in PN §14 and the research record:
- HB-1: a long G1 with M3 and M8; stop ENQ with the port open. Measure the last ENQ to braking (≤ T + 20 ms) and hold to the pins going off.
- HB-2: cut USB power.
- HB-3: kill the tab, the browser and OS sleep.
- HB-4: idle with the spindle on.
- HB-5: a user hold with the spindle on.
- HB-6: M0 pause.
- HB-7: G4 P30 followed by G1; the G1 never runs.
- HB-8: lose the host during homing and probing, 200 times (no E114 hang).
- HB-9: no false trips in a 100k-line job, a full planner, M400 waits, XOFF bursts, and jitter up to T − ε.
- HB-10: `hbt`=0 never trips; the CNCjs connect replay passes; ^X resets `hbt`; nothing is persisted.
- HB-11: main loop blocked; the backstop trips.
- HB-12: trip-time distribution over 1000 trials.
- HB-13: no double action during an existing alarm; re-arm after `{clear}`.
- HB-14: re-run HB-1 once E060 lands.

W5-HB may ship only for that exact image after HB-1..HB-13 are signed; for an image that also carries E060, HB-14 must be signed as well.

---

## 10. Safety test cases (automated)

OLD-S T-S1 to T-S37 remain, adjusted as follows:
- **T-S1, T-S2:** add EN rules (M201.3 and L ∉ {2,20} rejected) and TG rules (G18 arcs, G28/G30 under G20/G91, G28.4, `E` words, more than 3 queued commands per line). Inserted C14 lines are marked as barriers.
- **T-S3:** generated over every overlay × base-state cell; the stop-class intents are allowed in every connected cell (with T-S62).
- **T-S4:** three TinyG tables. EN 12 → shutdown, 13 → panic, 203 → limit, 207 → job kill.
- **T-S9:** per dialect. TG `!` + `%`; EN stop feeding + FAULT.
- **T-S10:** both banner shapes.
- **T-S17:** "previous-session banner overrides NOT CONNECTED". **(Amended 2026-11-04, OD-18:** before connecting the strip is marked previous-session and shows no W6 band; after connecting, UNKNOWN and the Position panel's "Position not verified" line carry it.) *Amended 2026-12-30:* Also the §4.6 reload case, other boards' markers kept, and UNKNOWN kept for a missing identity, unreadable state and every independent check.
- **T-S23:** per dialect. EN ^D → 207 → C13 → E114 verification; TG flush sequence. *Amended 2026-12-28, owner:* Clear alarm still requires an explicit action. It sends the existing clear intent directly without a C13 dialog.
- **T-S24a:** 0x04 is never sent to `tinyg-440`, `tinyg-449-stock` or unclassified boards, and is sent on EN only by `stopJob`/`spindleOffNow` and their derived policies `faultStop`, `holdTimeout` and `dwellStop`.
- **T-S24b:** 0x05 is never sent to TG; during the probe it is never sent before a footer revision 2/3 has been seen; after classification it is sent only on `tinyg-en`.

New tests:

| ID | Test | Layer |
|---|---|---|
| T-S38 | Read allowlist: fuzz every read path (status polling, "read all", console, settings editor, probe) over all dialects. No token outside the allowlist is emitted; `adc3`, `md`, `me`, `alarm`, `panic`, `shutd`, `er`, `clear`, `clr`, `boot`, `jog*` are never emitted as GETs. | U, M |
| T-S39 | Built app has no raw-send API: the only code that writes to the Transport is `MachineSession`; no panel module imports the transport. | U (dependency rule), R |
| T-S40 | Production bundle contains no test-kit marker export and no `transport=` query handling. | CI bundle scan |
| T-S41 | No element in the production app offers Simulate or Animate; Play preview is offered only as OD-25 allows (amended 2026-11-09, owner: a drawn file, no job of this tab, no board motion; T-S141 to T-S143), and the TB-03 sheet and the prerendered page offer no Play; the NOT CONNECTED band is present whenever no port is open; the live marker moves only on reported positions (`mpo`, and `pos` for the readout and the tool's place on the toolpath; amended 2026-11-07). | E |
| T-S42 | Connect with a newer cloud profile revision: zero settings writes in the transcript until C19; NEEDS_REVIEW and W23 shown. | E, M |
| T-S43 | Trust anchor: SAME for a previously run hash; NEW for an unseen hash; CHANGED for a new version of a file run before (diff offered). A tampered server fixture serving altered bytes with matching metadata shows a hash mismatch hard stop. | E, U |
| T-S44 | During a streamed job on the mock device: session expiry, sign-out in a second tab and network loss produce zero change to the TX byte stream; W22 shown. | E |
| T-S45 | CSRF matrix: POST/PUT/DELETE to every mutating API route from (a) a synthetos.com test page, (b) a missing custom header, (c) a wrong Origin, (d) a form-encoded body. All refused; no CORS headers in any response. | S, E |
| T-S46 | Shared computer: logout clears `cloud-cache:<userId>` and keeps `device-safety` (pending restore, facts, trust anchor). Logout while LIVE is denied. | E |
| T-S47 | The sync schema has no fact, confirmation, override, acknowledgement or pending-restore fields; the API rejects unknown fields; a server response containing facts is ignored. | U, S |
| T-S48 | EN M2/M30 holdback: in random job and alarm interleavings the final M2/M30 is never written while an alarm is active or earlier lines are unacknowledged. | M |
| T-S49 | Host barrier: after an M0/M60/M1(enabled)/C14 line, no further data bytes are written until stat 3/4, `qr` = plannerBlocks and `vel` = 0 are observed; on both dialect models (the TG model does not pause on M0). | M |
| T-S50 | Two machines with the same board id: nothing is auto-selected; a profile whose bound device differs is a hard block. | M, E |
| T-S51 | Download integrity: a single flipped byte gives a hard stop with no confirm path. Name sanitiser strips bidi overrides and zero-width characters; names render inside `<bdi>` via `textContent`. | U, E |
| T-S52 | Deep links (`/p/<id>`, `/m/<id>`, any query string) never load, select or arm a job, apply a profile, or open a port. | E |
| T-S53 | Concurrent profile edits: the second save gets 409 and a diff; no silent overwrite. | S, E |
| T-S54 | Dwell: EN before 450.02 and TG: with the executing line a G4 (EN `line`), Stop shows W26 and highlights Stop job; `!` is re-sent at the first motion. EN 450.02 and later (amended 2026-11-06): Pause in a dwell is confirmed by `hold` whatever `vel` reports, a running dwell with no hold is never shown as Paused and `!` is re-sent, and no ^D is written. | M, E |
| T-S55 | Classifier fixtures: EN probe answers → `tinyg-en`; the same `fb` without capability tokens → `tinyg-449-stock` READ_ONLY; 440.21 rev-1 → `tinyg-440`; conflicts → READ_ONLY; an unapproved EN `fb` → READ_ONLY. | U |
| T-S56 | E114 verification: after a test-kit stop where `hold` stays non-zero or `qr` stays short, the session stays in FAULT with W12; no motion intent is allowed. | M |
| T-S57 | No network identifiers in `protocol`, `safety`, `machine`, `flasher` (lint), and `workers/run` imports no safety-path package. | U (lint, dependency rule) |
| T-S58 | Sign-out, account switch, armed-file delete and profile switch are denied in every LIVE state (generated over the allow-matrix). | U |
| T-S59 | Sync pauses while RUNNING/HELD/BARRIER_DRAINING/STOPPING_JOB (no fetch from the sync worker in those states). | E |
| T-S60 | ORPHANED_MOTION: connect to a model that is held, program-paused, moving or has a non-empty planner or RX backlog → ORPHANED_MOTION; only Stop job and Reset controller allowed; `~` never written; a busy board is not classified READ_ONLY. | M |
| T-S61 | FAULT policy: an integrity FAULT during a job emits `!` then ^D (EN) or `!` `%` `M5` `M9` (TG) at once; a liveness FAULT emits `!` then ^D after the grace period unless the operator acts; `ackFault` cannot complete while `hold` ≠ 0 or the planner is not empty; Resume is never allowed after a FAULT. | M |
| T-S62 | Stop-class always allowed: generated over every overlay × base-state cell, feedhold, Stop job and Spindle off are allowed whenever the port is open; Home is denied under FAULT, STALE and ORPHANED_MOTION. | U |
| T-S63 | Hold presentation and timers: no rendered string calls a hold "STOPPED"; the hold timeout emits ^D (EN) or the flush sequence (TG); Pause during a dwell emits ^D on EN. | U, M, E |
| T-S64 | Long-move splitting: no sanitised line has a modelled duration above the ceiling; the split path equals the original path within tolerance (lines and arcs, G90 and G91, mm and inch). | U (property) |
| T-S65 | Visibility-aware heartbeat: 15 virtual minutes hidden → no FAULT; 5 s without a visible-page heartbeat during a job → liveness FAULT. Check a late hide, a late pulse, a stale connection and expiry before a write. | M, E |
| T-S66 | Wake lock: requested at eligible Ready review, checked again at Start, retained through pauses and released on leaving review without starting, terminal outcomes or link loss. Request again on return to visible. Verify refusal without a live lock while expert mode is unavailable. | E |
| T-S67 | Filtered reports: with the model in `SR_FILTERED` and `QR_OFF`, stop verification and barrier drain complete through polled reads and never raise a false W12. | M |
| T-S68 | Mid-file G92 and G10 L20: the machine DRO and live marker follow polled `mpo` and stay correct. *Amended 2026-11-07:* a file's own G92 (before and after motion), G92.1 and M30, in mm and inches: the readout is the executing line's coordinates and the drawn tool lies on that line's segment, established or not. | U, M, E |
| T-S69 | Profile field classes: a host-gate loosening (spindle kind away from laser, a larger ceiling, larger jog caps) is not used without C19; the envelope comes only from `tn`/`tm`. | U, E |
| T-S70 | NEEDS_REVIEW resolved by "Keep the board's settings" emits zero serial writes and creates a new profile revision. | E, M |
| T-S71 | Restore source: after a flash the restore pre-selects this run's local snapshot and diffs against it; another backup needs an explicit choice showing machine, board id, `fb`, date and provenance; a cloud backup with no local baseline is labelled and needs a typed review. | E |
| T-S72 | `flashRestorePending`: a tab killed after the flash forces the restore on the next connect; C18 is a hard stop when the snapshot has `spep=0` or the profile or wiring says active-low. | E, M |
| T-S73 | Tabs: an observer retires the request controls on lock release and shows W29 except after confirmed rest with all outputs off; an unacknowledged stop request shows STOP NOT DELIVERED; with two machines LIVE a stop reaches both; the worker ignores non-stop messages on the channel; destructive storage operations are refused while any machine lock is held. | E |
| T-S74 | Machine binding: selecting a different machine for the same board id invalidates `dir`, `scale` and `homing` facts; SAME needs the same machine and operation. | U, E |
| T-S75 | Signed manifest and advisory: the production origin rejects bench-environment entries by signature; an expired cached advisory fails closed; a revocation while LIVE denies Arm, Start and jog but never a running job or a stop. | U, E |
| T-S76 | End state: a file ending with the spindle or coolant on is blocked until C22; DONE shows the commanded state. | U |
| T-S77 | Mobile OS: no Connect control and no LIVE entry on a mobile OS even when `navigator.serial` exists. | E |
| T-S78 | Provenance: the API rejects client-supplied `created_by_*`, `device_id` and `taken_at`; "made on this computer" appears only when the local device signature verifies; W24 uses session ids recorded locally. | S, E |
| T-S79 | OAuth state binding: a callback without the pre-auth cookie, or with a cookie from another flow, is refused on both legs; first sign-in shows the account interstitial and never imports local data automatically. | S, E |
| T-S80 | RPC: a binding to the wrong entrypoint is refused; `validateSession` refuses a token minted for another client; no user-affecting method takes a raw user id. | S |
| T-S81 | Decompression bomb: an upload whose decompressed hash or length differs from its headers is rejected; a client load aborts at the byte cap; library decompression is denied in job states. | S, E |
| T-S82 | Open redirect: `//host`, `/\host` and `//2130706433` are refused as `return_to`. | S |
| T-S83 | Step-up with a GitHub subject not linked to the user fails, is audited and revokes the session. | S |
| T-S84 | GitHub webhook: a bad `X-Hub-Signature-256` or a replayed delivery id is refused. | S |
| T-S86 addendum (PROPOSED, 2026-11-12) | Every connection pre-checks ESC/S. A signature keeps the port AVR109-only; failed-flash marks cannot send E; after a silent S they may send one newline, once per link, and clear only on a firmware answer plus a matching board id (amended 2026-11-26). Unmarked/no-signature ports consume one bare-S error reply before the existing first `{sr:null}` application probe. Unexpected replies and partial bytes remain subject to its existing integrity/splice rules. Explicit Start firmware waits for a live banner; timeout quarantines. | M, U; TG bench 3 pre-check evidence |
| T-S86 | Connect sequence: in every connect path (fresh, reconnect after LOST, after W6) the first line written is `{"sr":null}`; a reply to that first line with no `sr` key (a leftover fragment joined it, whether rejected or run: measured 2026-11-02, H49) leads to ORPHANED_MOTION unclassified, and so does no response, with only `!` and Reset controller allowed. *Amended 2026-12-31:* where the first line was answered with `sr` and reports of motion led to ORPHANED_MOTION unclassified, the remaining identification questions are also allowed after Stop job or Spindle off and a reported hold or rest (§4.4); no other read. | M, U |
| T-S87 | ENQ ordering: across random probe interleavings, 0x05 never appears before a rev-2/3 footer, never on a rev-1 board, and after classification only on `tinyg-en`. | M |
| T-S88 | Console (MDI): a motion line outside the envelope, a first feed without F, a line above the ceiling (split), an unhomed move beyond the jog caps, JSON, `$` and realtime bytes are refused or split; motion lines need the target confirmation; the console is denied under every overlay and while a job is armed or running. | U, M, E |
| T-S89 | Jog state machine (Phase 2): a step is one move and Hold queues at most four pieces. Test both travel bounds with `sl` off, inward recovery from outside, pending Hold pieces, inches, automatic refresh without replay and unchanged unhomed jogging. Reject starts and renewals without current-connection visibility. A different owner or press cannot renew Hold. Hold stops on release, a missed keep-alive, page blur or hide, including hide received by the worker without a page release; LOST ends the feeder with nothing more written; a new jog is refused while one runs. *Amended 2026-11-08:* a jog (step or hold) started while the last pushed report still shows the previous jog's `G91` ends with `G90`; the modes put back come from the `unit` and `dist` reads before the first line, and a refused or damaged read puts back nothing but `G90`. | U, M, E |
| T-S90 | Stop sequence (Phase 2): `!`, polled hold, `%` only once held and every G-code line this session wrote for the motion answered, or given up after 2 s without an answer (a status read may still be owed), polled empty, `M5`, `M9`, then "Stopped: queue cleared, spindle and coolant off"; a timeout is W12 and FAULT; Pause and Resume write `!` and `~` only for this session's hold. | U, M, E |
| T-S91 | Go to zero (Phase 2): Z raised first in machine coordinates and never lowered first, X and Y next, Z last, each after polled idle. | U, M, E |
| T-S92 | Motion preconditions and control allowlist (Phase 2): motion controls are enabled only with the flag on, a classified approved board, no overlay, no alarm and no job; Pause and Stop job stay enabled. | U, E |
| T-S93 | Motion flag: on for loopback and staging only, off for `https://run.synthetos.com` and every other origin. | U |
| T-S94 | Write gate (Phase 2): the motion grammar admits exactly its line shapes with bounded numbers; anything else, and any motion line under `PHASE_1_RELEASE`, is refused. | U |
| T-S85 | Output encoding: download `Content-Disposition` uses RFC 6266 `filename*` with a forced `.nc`/`.gcode` extension; export zip entry paths are ids; SVG export escapes labels and is only downloaded; strings from the serial port render via `textContent` with bidi sanitising. | U, E |
| T-S95 | Settings writes, session (amendment 2026-11-02): only one write at a time (a second is refused until the first is done). The gate reads (`stat hold vel qr unit`), then exactly `{"<key>":<value>}`, then the read-back GET, with no other line while the write is unanswered. Forbidden, identity, readout, `rt*`, communication and unreviewed keys are refused at the intent and by the write gate. The write gate accepts a settings line only as the `setting` kind, for the exact key and value being written. | U, M |
| T-S96 | Settings plan: communication keys are ordered last and `jv` very last. Switch, homing, motor, motor-map, axis-mode, travel, soft-limit, polarity and communication keys are high-risk with a named consequence. A refused value refuses the whole plan. A restore maps by token name and skips identity, readout, forbidden and unreviewed keys with reasons. Read-back compares at table precision. | U |
| T-S97 | Idle gate: a board that is running, holding, moving, has moves queued, is in inches, or does not answer a gate read is not written (`refused`, with the reason in plain words). An `er` 106 during a write is a refusal, not a FAULT. A FAULT or a lost link interrupts a write in progress. An unanswered write is `unconfirmed`. | U, M |
| T-S98 | EEPROM stall: against the test-kit edge-next model with the stall modelled, writes with reads queued behind them lose zero bytes, persist, and read back verified. | M |
| T-S99 | Apply and revert: a backup is taken (and downloaded) before the first write, and none is written if it fails. Writes go one at a time, each after the previous result. The run stops at the first failure, marks the rest not written, and offers revert. Revert writes the backed-up values back through the same path. Fake-serial: edit a setting, apply, backup downloaded, read-back verified, persisted, revert. | U, E |
| T-S101 | (amendment 2026-11-02) Connect sequence: after READING the full state is read once; the status report list is written only when it differs from run's and read back; `sv` and an absurd `si` likewise; the heartbeat only when `{"rt":null}` answers; refusals, read-backs that differ, damaged and missing answers are recorded and never assumed; never a `ram` key; configured only after an alarm at connect is cleared. | U, M |
| T-S102 | (amendment 2026-11-02) No periodic polls: a configured session idle for a minute writes nothing; a move made by another program reaches the page by a pushed report. | M |
| T-S103 | (amendment 2026-11-02) Liveness: with the heartbeat on, no line for the silence window is STALE and nothing is sent; any line clears it; without the heartbeat the fallback asks once per idle window. (*Amended 2026-11-02*, hold and dwell.) With the heartbeat on: a completed hold of 10 s gives no STALE and exactly one ENQ per silence window, each after a full window of silence; an unanswered ENQ is STALE 2 s later; a long G4 dwell (`stat` 5, `vel` 0) and moves queued without stepping behave the same; moving (`vel` not 0, and the deceleration into a hold) sends nothing and is STALE after the window; `heartbeatCoversHold()` is false. | U, M |
| T-S104 | (amendment 2026-11-02) Homing: only configured axes, one G28.2, two polled reads at rest (three if the cycle was never seen), the read-back, IDLE_HOMED only with switch evidence for each configured motion axis on this connection; Pause ends it (`!`, `%`), Stop job runs the flush sequence; a refused G28.2 ends without a hold. | U, M, E |
| T-S105 | (amendment 2026-11-02) UNKNOWN exits: "I've checked the machine" clears it (also without motion; with motion it is refused after a board restart and when the position count is not proven), homing X, Y and Z clears it, G28.3 clears it when X, Y and Z read homed; the banner offers the actions. *Amended 2026-12-30:* After a reload, "Position is right" clears it without motion and "Not sure" leaves it; the Position card offers the question again, Home and Set position…. After an update, "I've checked the machine" opens the settings for the restore, moves nothing, removes no earlier session's marker, and the question comes back after the switch check. | U, M, E |
| T-S106 | (amendment 2026-11-02) Offsets: G54..G59, G10 L20 in the active system, G92 and G92.1, each through its own intent, confirmation and read-back; a refused line says so; the grammar and the per-intent line kinds. | U, M, E |
| T-S107 | (amendment 2026-11-02) Test-kit edge-next reports: change-filtered, the first request wins and values are sampled at print, a short state is missed, a persistent one appears within `si`; the sr list GET and SET; rt and heartbeat lines; G28.2, G28.3, G92 and G92.1. | M |
| T-S108 | (amendment 2026-11-02) Edge-next feed-limit push lines: `fs` (with and without `"x":1`) and `fl`, plus step-3 `fg` (2026-11-10), are classified as their own line kinds, never as a response, an ack or `Garbled`; fed into the session while connecting (the first line and the probe owed, READING, the state read, the report configuration), idle, jogging, with a motion line owed, held, with an ENQ outstanding, STALE, FAULT, ORPHANED_MOTION and READ_ONLY, they change nothing but the receive time and write nothing. | U |
| T-S100 | Phase switch and controls: `SETTINGS_WRITES` is pinned (staging on, production off). The worker turns the `settings` kind on only for the staging and loopback origins. The settings controls are disabled in the prerendered page, and enabled only when the switch is on and the board is approved, identified, read and idle. | U, E |
| T-S108 | (Phase 3) Load: the file is sanitised in the worker with the board's live limits, offsets and modes; a block stops Start; M6 on edge-next is an INFO stop point; jobs need the jobs release, an approved board and an idle machine. | M |
| T-S109 | (Phase 3) Streaming: never more job lines owed than the free slots less the reserve; every line answered; the executing line and the sent band map to file lines through the sanitiser; the final M2/M30 only after every earlier answer. | M |
| T-S110 | (Phase 3) Pause (`!`, HELD, no line sent while held), Resume (`~`, on to the end), Stop job (`!`, `%`, `M5`, `M9`, the conditional Safe Z step with its mode restoration, W42 only at verified rest, no further job lines), Spindle off ends a running job, Stop job while preparing sends no job line. | M |
| T-S111 | (Phase 3) A refused line holds the job with W38; Resume needs Skip (C33); Stop job after a refusal runs the flush sequence. | M |
| T-S112 | (Phase 3) Tool change: stop before M6, drain, `M5` `M9`, the card; C35 before a spindle restart; a jog returns PROGRAM_PAUSED with the job's distance mode; Resume returns at a safe height and sends the M6 line itself. | M |
| T-S113 | (Phase 3) Breakpoints stop before their line with the queue drained; one on a queued line gives W41; an M0 is a host barrier. | M |
| T-S114 | (Phase 3) A reset (FAULT, W40, nothing more written), a lost link, an alarm, STALE beyond the limit (liveness FAULT and the grace period) and an integrity FAULT (the flush sequence) during a job; the job flag only with the capability, at its four points; the feed-limit window opened and closed. | M, U |
| T-S115 | (Phase 3) Test-kit edge-next as a streaming target: line mode with `f[2]`, an answer per line with its status, a refused line, a reset banner with lines queued, `rxm` 0 → 1 changing the footer, the feed-limit push. | M |
| T-S116 | (Phase 3) Line mode: written only when it differs, read back, footer revision 3 before any job line, put back at the end; at connect a board in line mode is put back only with this browser's pending record (and the jobs release); with none it is left as found and logged; a pending record on a board in character mode is cleared. | M |
| T-S117 | (Phase 3) The jobs switch is pinned (staging on, production off); the `jobs` kind is denied without it in every cell; the job intents' states; the worker release; the control allowlist: Start is enabled only when every precondition passes, Pause and Stop job always. | U, E |
| T-S118 | (Phase 3) Fake-serial end to end: a sample to completion, pause and resume, Stop job mid-job, the tool-change flow, a breakpoint, a refused line, a reset mid-job. | E |
| T-S119 | (2026-11-03, firmware bug hunt) An offset write answered with status 13 is written again after about 0.5 s, at most 3 attempts, each refusal logged; another status is refused at once. | M |
| T-S120 | (firmware update, 2026-11-03) The signed release list: per environment, its own signing prefix, strict fields, sorted per hardware; production rejects a staging entry and the committed file has no production entry; the `.hex` must match its SHA-256 and size; simulator images only for hardware version 99 and only on a simulated port. | U |
| T-S121 | (firmware update) The AVR109 client and the flash run against the test kit's xboot (modelled from tg-xboot 29d08013): every command, the entry windows, the watchdog, a dropped byte, a timeout, a wrong signature, a failed write, an interrupted write that leaves no application, recovery; `e` is unrepresentable and refused by the frame guard for any bytes (property test); the fake xboot's erase count is 0 after every run. | U, M |
| T-S122 | (firmware update) Intel HEX: checksums, record types, one end record, overlaps, the application section only, a reset vector, no install marker; the page plan covers the whole section, stub page 0 first and real page 0 last. | U |
| T-S123 | (firmware update) Trust: a trusted build approves only its board id (and a release only its hardware version); the classification names the source; the page sends a trust only while its installed record is that image; revoking it makes the board READ_ONLY again. | U, E |
| T-S124 | (firmware update) The flasher switch is pinned (staging on, production off); without it the `flash` intent is denied in every state; `{"boot":1}` is written only after the idle gate and only by `flash`. | U, M |
| T-S125 | (firmware update) The old-firmware gate: a board below the minimum connects, is identified and backed up, opens on the Update panel, and the worker refuses jog, jobs and settings writes. | U, E |
| T-S126 | (firmware update) The post-flash lock: the compare, the required restore (only the backup's values for the keys that differ), the H82 homing-only exception with verified disable and reload recovery, refusal on limits or uncertainty, explicit alarm recovery and a fresh open and closed check of every remaining configured input; a second flash, Connect and Disconnect are refused while one runs. | U, E |
| T-S127 | (firmware update) Fake-serial end to end: a full update; recovery after an interrupted flash; the restore and the switch-check lock; putting a firmware backup back; custom firmware with and without trust. | E |
| T-S128 | (Probe Z) Gate: refused on TG, stock 449, READ_ONLY, an EN build below 450.02, production, a job, a tool change, ALARM, spindle on, no single Z probe input, `zjh` unread, a G92 offset, no G54-G59, and a stop distance over 0.25 mm; each with its reason. | U, M |
| T-S129 | (Probe Z) Touch test: only inactive → active → inactive passes; it lapses after 2 minutes and on a position, state or input change; jog is refused from the touch test to the result; the input is polled only in those steps. | M |
| T-S130 | (Probe Z) Lines: exactly `G21`, `G91 G38.2 Z-<d> F<f>` and, only after `e`=1 at rest with no Pause or Stop job since the start, `G10 L20 P<n> Z<thickness − L>`; the write gate refuses every other probe or zero shape and any value over its limit; no line is sent after an ALARM; nothing is retried. | U, M |
| T-S131 | (Probe Z) Outcomes from the EN model: contact, no contact, already tripped, soft limit, limit, a refused reply, Pause, Stop job, a lost link, no report, a refused or unconfirmed zero; Start job and Spindle on refused while the plate is out, Pause, Stop job and Spindle off never. | M |
| T-S132 | (Probe Z) Fake-serial end to end: the card's steps, the touch test from the simulated input, a probe to contact with the zero read back, and a miss to ALARM 250; Pause and Stop job visible and enabled throughout. | E |
| T-S133 | (OD-19) Job start: a file that moves before it sets a mode the preview assumes, on a board that holds another, gets `G90`/`G21`/`G17`/`G91.1` (one line, that order) before its first line, then every prep read again before it (a board in G20 with G54/G55 offsets: the check uses them in mm, no false tool offset); a mode the board cannot read back is not written; a file that sets its own modes first, or a board already in them, gets nothing; a refused line, no answer, a differing read-back, a Stop job or an alarm while it is written ends the start with no job line sent; the check's plain line and the card's "Absolute, mm" (from reads and run's own answered lines, unknown while a job runs, read again after it). | U, M, E |
| T-S134 | (OD-19) Clear alarm after an alarm that ended a jog, go to zero or probe of run's: the clear answered with status 0 is followed at once by `G90` (`G90 G20` from inches), only that exact line from `alarmRestore` and only after that status-0 clear; its answer is matched on its intent even when a jog started meanwhile; a refused clear writes nothing more and the next successful one does; a refused restore is said and kept for the next clear; an unanswered one is dropped; an alarm that ends go to zero is noted too; an alarm with nothing of run's moving gets the clear alone. | U |
| T-S135 | (OD-19) Go to zero ends in `G90` (with `G20` from inches) whatever distance mode it read; the probe converts `zjh` with the `unit` read with it. | U, M |
| T-S136 | (H74, 2026-11-08) At a manual tool change Set work zero is refused unless the axes are exactly Z, with its reason, and the page offers only the Z zero (X, Y, A, Go to zero, temporary offsets and the coordinate system disabled with reasons); Go to zero, G92 and G54..G59 are refused there. The zero counts for the next cut, whichever system is active at the stop; two systems before the next tool change, or a line that sets Z itself before the next cut, refuse it with nothing written; G49 with no tool length in force does not. | U |
| T-S137 | (OD-24) The travel check: a homed board (homing seen this connection) with a file past +X travel blocks at load and Start with the line, axis, machine coordinate and limit named; the same file on a board set by hand or before this connection asks C40 and Start is refused without it; inside travel passes; an arc bulging past travel, a G53 move and a G92 offset are caught; a limit or a position not read asks C40; a finding that appears only at Start ends the start without C40; Resume after a Z re-zero that takes a later line below Z travel is refused when homed. | U, M |
| T-S138 | (OD-24, review 2026-11-08) The Resume re-check replays from the Start values: a file that switches to G55 before the change and is re-zeroed on G55 below Z travel is refused (no false tool offset), a G92 before the change is kept; a refused offset read-back or a blocked re-check refuses; no C40 at Start and a move past travel refuses; known per axis (a Z-only homing leaves X unknown, a G28.3 removes the axis); C40 given for another finding does not count; limits of an axis the file never moves are not asked about; an A jog at a tool change is refused; a cut in another system than the one zeroed refuses; a zero that was lost, or that Pause ended before it was proven, refuses until Z is zeroed again and read back; a zero set before a line that sets Z itself refuses. A G92 in force at the change is counted as the board reports it; a file that takes it away, changes the tool length or writes the zeroed offset after the change, before the next cut, refuses Resume, also when the file set a G92 Z of its own in between, and also at a later change where Z is not zeroed; G49 with no tool length in force does not; a G92 Z before the file has moved Z itself leaves the depth not known, and refuses where Z has travel limits. | U |
| T-S139 | (2026-11-08; C41 2026-11-09) C36 and C40: one box (C41: the first move past travel and how many more) when a move leaves the travel of an axis not known on a board that is not homed, one tick for both, one blocker; C36 alone when the job fits; C36 and C40 apart when a limit was not read. | U, E |
| T-S140 | (re-review 2026-11-09) A file that sets the re-zeroed system's offset (G10 L2 or L20 P of that system) before the tool change: Resume after the re-zero is refused, the line named; another system's G10 is replayed. An axis counts as homed here only while `home` reads 1; the axes homed here are forgotten on a FAULT, a shutdown, a panic and a read of `home` 0 (an alarm alone keeps them), and a read of `hom` forgets each axis at 0. | U |
| T-S141 | (OD-25, 2026-11-09) Play preview: with a file drawn and no board, Play moves the preview tool along the moves at programmed speeds (F, rapids at the profile's rate or 5,000 mm/min); 1×, 2×, 5× and 10×, starting at 1×; Pause and the scrubber work at any time and the scrubber follows the lines done; "Preview at programmed speeds: not timed like the machine" shows for the whole session and goes with End preview; it stops at the end; nothing before a file is open, nothing in lite mode. | U, E |
| T-S142 | (OD-25) Play preview is never offered while a job of this tab owns the machine or the board is in motion or holds motion (JOGGING, HOMING, HELD, STOPPING_JOB, PREAMBLE, RUNNING, PROGRAM_PAUSED, ORPHANED_MOTION): offered with the simulated board idle, its controls and notice go the moment a job starts, a running preview stops, and they stay away while the job runs. | U, M |
| T-S143 | (OD-25) The preview tool is a separate marker in the highlight colour, never the live marker's, drawn only when the page moves it (the renderer runs no clock but the live marker's easing; nothing is named simulate or animate); under reduced motion Play does not run on its own and "Next move" steps one move at a time. | U, E |
| T-S144 | (A1-06, OD-26) run's sign-in handoff against the RUN_AUTH schema and an RP-contract accounts stub: `/auth/login` stores only hashes and a sealed verifier and sends exactly the RP parameters; open-redirect return paths and unknown or repeated parameters are refused (T-S82); starts are limited per keyed edge-IP hash; a callback without the pre-auth cookie, with another flow's cookie or a repeated cookie is refused before any exchange (T-S79); a state is consumed once and not after ten minutes; a failed exchange, a session for another client or device, or a wrong nonce sets no cookie and revokes what was issued; a device row that cannot be bound, or any throw after the exchange, revokes the new session (RP contract); a new sign-in revokes the browser's previous run session; the pre-auth cookie is cleared only when it matched; logout passes run's CSRF layers (T-S45 run surface), revokes only this session and sends no `Clear-Site-Data`; a revoked session is gone on the next identity read; the Worker logs nothing and its pages echo no code or state; production and staging each reach only their own accounts. | U |
| T-S145 | (A1-07, OD-26) Admission and the page: accounts admits only the D37 allowlist (a non-listed GitHub id gets 403 and no user row, accounts' own sign-in tests); production keeps the "accounts are coming soon" Connect notice for signed-out and non-allowlisted visitors, with one beta sign-in link where the host offers sign-in; the run-session provider yields an identity only for a run session and asks every time; sign-out is refused while connected (T-S58) and is a same-origin POST with the custom header; a RUN_AUTH placeholder or missing migration credential deploys with sign-in bindings removed; real configured deployments migrate before code; and run binds only accounts' `RunEntrypoint`; an admitted production session may Connect read-only under OD-29 (T-S146); accounts' staging deploy checks Access before and after (accounts' release-config tests). | U, S |
| T-S146 | (OD-29) Production Connect for admitted users only: the production Worker grants `serial=(self)` only on HTML with configured auth and a validated run session on `https://run.synthetos.com` (Worker first) and every other host, port, scheme or RUN_ENV gets `serial=()`; the static `_headers` file keeps `serial=()`; the production bundle scan admits the serial chunk and still refuses Web Serial outside it; the Access identity counts on staging only; with production's providers a run session goes on to the advisory and C1, and no session (signed out, or not admitted by accounts) is refused with the accounts notice; the anonymous smoke test expects `serial=()`; a validated signed-in HTML navigation expects `serial=(self)`, no-store and Vary: Cookie. | U, S |
| T-S147 | Safe Z after Stop job. Prove stop priority, clean closing answers, full rest, outputs off, one upward Z move at most, no X/Y change, endpoint and units restored. Exercise all exclusions, stale and duplicate requests, tab and phone timing, a job answer after %, reset, second Stop, Pause, Spindle off, timeout and link loss. Prove zero lift reads after Spindle off during a job, a Stop job pressed while the board is identified, a Stop job under a FAULT or ORPHANED_MOTION, and the stop Run starts after a fault's grace period. Never resume or replay a lift. | M |

**Accounts review amendment (2026-11-10, OD-26/OD-29):** Production HTML grants Web Serial only when sign-in is configured and accounts validates the run session; absent, expired, revoked, wrong-client or unavailable sessions get `serial=()`. HTML is `no-store` with `Vary: Cookie`. `/assets/serial/*` is served like every hashed asset (the app imports it statically; gating it stopped the whole app, sign-in and stop paths included, for anyone without a session); the browser-enforced Permissions-Policy is the gate. Staging retains its Access boundary. The run session cookie is `__Host-`, Secure, HttpOnly, Path=/ and SameSite=Lax so a top-level link carries it; logout still requires its existing same-origin, Fetch Metadata and CSRF layers. Identity is checked before the port chooser, and again before open; chooser guards are released on refusal. These checks never enter the motion or stop path. Placeholder databases or an absent D1 migration credential deploy with sign-in bindings removed; configured deployments must migrate before code.

**Sign-in residual accepted (OD-37, 2026-11-10):** The owner declined an allowlist re-check at accounts `/authorize` ("a no"). `GITHUB_ALLOWED_IDS` is admission at GitHub sign-in only. Removing an id takes effect at its next GitHub sign-in; existing accounts sessions (14 days idle, 30 days absolute) and run sessions (7 days) may continue until expiry or explicit revocation. A successful `validateSession` is evidence of an active admitted session, not current allowlist membership. Run still validates that session server-side before granting production HTML or serial assets. For immediate removal, revoke the sessions as well as removing the id. Staging shares the existing Synthetos app and client credentials with production ("b yes existing"); the production webhook remains in place and staging's session/signing secrets remain separate.


### Firmware source amendment — owner decision 2026-11-15 (§4.8)

Owner: “i want to bring in the say top 5 releases from the tinyg repo thats it i dont think we need all of this signing stuff”.
This supersedes the release/bench-key signature requirements for firmware lists,
approved builds and the advisory. The fixed synthetos/TinyG GitHub API supplies
the latest five eligible releases, including pre-releases. The Worker proxy,
page and flash worker check GitHub's SHA-256 asset digest and bounded size;
missing digests and mismatches refuse flashing. Download availability never
confers control support: supported versions are reviewed code; unknown versions
remain read-only. The advisory is deployed per environment without a signature.
The network-isolated flash worker obtains metadata over a dedicated reply port
from the same-origin page and independently validates its schema and image bytes.
Same-origin HTTPS deployment, not an independent signature, is now authoritative.
All physical flash precautions, hardware checks, backups, interrupted-flash
quarantine, restore gates and machine-state gates remain. Run's build-provenance
attestation remains unchanged. See docs/ops/firmware-sources.md.
