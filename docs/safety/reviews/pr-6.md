# Independent safety review: PR #6

- PR: 6
- Reviewed commit: 6dfa55208bf1b50c180f42bea811f6a71af42c49
- Reviewer: syn-run (Claude Code session, independent of the author codex-synsite)
- Verdict: approve
- Open findings: none

## Safety paths reviewed

- tools/gates/modularity-baseline.json

## Notes

Five commits by codex-synsite on base c82ed1ea split
apps/web/src/workspace/views/MachinesView.ts into MachinesView.ts (179
lines), MyMachine.ts (74), TinygMapping.ts (192) and mappingRows.ts (71). The
first commit adds apps/web/test/machineMapping.test.ts, which pins axis
mapping, derived step values and comparison tolerances and passed on the old
code.

The only safety-review path is the modularity baseline. The change only
removes the five MachinesView.ts allowances (complexity 18, 24 and 18;
functions of 103 and 136 lines). No allowance is added or raised, so the gate
is strictly tighter. No machine, protocol, safety, flasher, cloud, CSP or
header code changes.

Re-run by the reviewer in the branch worktree: `pnpm typecheck` clean;
`pnpm lint` (eslint with the tightened baseline) exit 0; apps/web tests 1,878
of 1,879 passed. The one failure was the million-move analysis timing test
(1.64 s against a 1.5 s limit on a loaded machine), in code this branch does
not touch; run alone, it and machineMapping.test.ts pass (18/18).

Merge of origin/main (76dc8b7c): PR #4 had removed the neighbouring
LibraryViews.ts block, so the baseline conflicted. The resolution keeps both
removals and adds nothing; against origin/main the baseline diff is only the
five MachinesView.ts lines. After the merge, `pnpm lint` exit 0 and
`pnpm typecheck` clean.

Second merge of origin/main (6dfa5520, 2026-12-26): PR #17 had removed the
neighbouring JobViews.ts block. The resolution again keeps both removals and
adds nothing (0 lines added to the baseline against origin/main); the JSON
parses. After the merge: apps/web typecheck clean, ESLint on
apps/web/src/workspace/views clean, machineMapping and machineDrawings tests
11/11 passed. No code outside the baseline changed in the merge resolution.
