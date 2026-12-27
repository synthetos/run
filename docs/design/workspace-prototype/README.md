# Clickable workspace study

Increment 2. A static design study outside the app build and the shipping
source graph. No credentials, serial permissions or board are needed, and it
never opens a port. Serve the repository on loopback:

```sh
node docs/design/workspace-prototype/prepare.mjs
python3 -m http.server 8766 --bind 127.0.0.1
```

Open <http://127.0.0.1:8766/docs/design/workspace-prototype/>. Views: `#run`,
`#setup`, `#tools`, `#configure`, `#machines`, `#projects`, `#analyze`. States:
`#disconnected`, `#identified`, `#idle`, `#outdated`, `#running`,
`#toolchange`, `#held`, `#lost`, `#orphaned` (or use the dashed Preview
picker in the header, a review tool, not a product control). Everything is
simulated and resets on reload.

What it covers: the 3D setup and preview with material removal (bed, DXF/SVG
fixture, clamps, block/round/sheet stock, eight materials), the Job card,
jog, spindle and coolant, overrides, the live job console and timeline, the
manual tool-change card, the tool library, the feeds and speeds advisor, the
machine catalogue drawings, the avatar account menu, and Board: wiring,
firmware (gate and update panel) and backups. The product spec and data model
are in [WORKSPACE_FEATURES.md](../WORKSPACE_FEATURES.md).

| File | Role |
| --- | --- |
| `index.template.html` → `index.html` | Markup. `prepare.mjs` fills W1, the W2 tooltip and W13 from `packages/safety/src/strings.ts`; `--check` detects stale copy. |
| `prototype.css` | Layout and components on the app's theme and safety tokens and self-hosted IBM Plex. |
| `prototype.mjs` | Boots the study and coordinates navigation, playback, job checks and dialogs. |
| `prototypeState.mjs` | Shared preview state, scenes, scenarios and DOM helpers. |
| `prototypeMachine.mjs` | Machine strip, position, spindle and overrides. |
| `prototypeJob.mjs` | Timeline, G-code, transcript and live job console. |
| `prototypePanels.mjs` | Setup, tool library and advisor interactions. |
| `prototypeFixtures.mjs` | DXF and SVG fixture parsers. |
| `prototypeBoard.mjs` | Wiring drafts, firmware list and backups. |
| `telemetry.mjs` | **The seam.** Every live value comes from here. Mocked firmware features (spindle report, overrides, tool table) are tagged `mock: 'firmware pending'`. |
| `job.mjs` | Sample setup, materials, tools, the three-operation file, the advisor rules. |
| `library.mjs` | Increment 3 data, not yet wired into the views: tool and material records in the MACHINING_ASSISTANT.md §2-§3 shape (purchases, datasheets, per-material cutting data with sources, tool life, safety notes, stock forms, forks), and the http(s)-only link sanitiser. Placeholder values, not advice. |
| `scene.mjs` | Canvas 2D scene with a heightfield for material removal. |
| `machines.mjs` | Hidden-line blueprint drawings of the catalogue machines. |
| `capture.mjs` | Screenshots and checks with the repository's Playwright. |

Spindle speeds are always the commanded S: TinyG has no spindle speed sensor
(MACHINING_ASSISTANT.md §6.1).

Labels follow OD-6: "Pause" and "Stop job", W1 on top, and the paused state
reads "Paused · spindle still on". SAFETY.md W2 is not yet amended, so the
button label is set in the template while the tooltip stays canonical.

With the loopback server running, check SVG import, tool changes and simulated
update recovery with `node docs/design/workspace-prototype/interactions.test.mjs`.

Capture the review set (152 screenshots: 19 views, 1280, 1440, 1920 and 390
wide, light and dark) while the server runs:

```sh
node docs/design/workspace-prototype/capture.mjs --output /absolute/path
```

Every capture checks: no document scroll; the warning, Pause and Stop visible,
enabled and labelled; Pause and Escape never fake a state; the document never
reloads; no workers, external requests, page errors or CSP violations. It also
exercises the DXF import, tool selection, motor arithmetic, backup diff,
machine copy (which never retargets the connection), the advisor and Back.
`review.html` in the output folder is the gallery.

The prototype's own CSP forbids network connections, workers, inline styles
and HTML sinks. Nothing here changes production CSP, gates or safety strings.
Serving the repository is for local review only, never deployment. Do not use
the board illustration as a wiring reference.
