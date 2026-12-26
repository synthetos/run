# Independent safety review: PR #3

- PR: 3
- Reviewed commit: f9622907c9879b9b19c34e1eb3128071478ee30b
- Reviewer: syn-run (Claude Code session, independent of the author codex-synsite)
- Verdict: approve
- Open findings: none

## Safety paths reviewed

- apps/web/src/cloud/filesClient.ts

## Notes

The branch has three commits by codex-synsite on base cd7baced: b70fef56
(inventory paging and lookup by digest), 6372045c (reclaim expired uploads
and unfinished deletes before retrying a quota refusal), f9622907 (retire
uncertain bucket writes before releasing their reservations). I read the whole
diff across nine files.

filesClient.ts, the only safety-review path: list() takes an optional digest,
validates it, and pages with `?after=<createdAt>.<sha256>`. It refuses a page
whose cursor does not match its last entry or does not advance, and it
validates every entry (64-hex digest, safe non-negative size and time). No
request goes anywhere new: same origin, same-origin credentials, no-store,
redirect refused, and the custom header on non-GET requests are unchanged. No
data moves between the cloud client and the machine path; no machine, protocol,
safety, flasher or transport code changes.

Server side: the digest lookup reads one row scoped to the actor and returns it
only when ready. The page query is scoped by user id, ordered by
(created_at, sha256) and capped at 1,000. The route accepts exactly one of
`sha256` or `after`, with strict formats, and refuses anything else with 400.
Quota recovery runs only after a quota refusal, takes at most four rows, claims
each with a conditional update on token, state, age and lease before touching
the bucket, and keeps the charge until the object delete is confirmed. Only the
exact R2 checksum refusal releases a reservation without cleanup; any other
error retires the row, the conservative path. No migration.

Re-run by the reviewer in the branch worktree: workers/run-data
test/files.test.ts 21/21, workers/run test/files.test.ts 13/13, apps/web
test/syncReviewIsolation.test.ts 11/11, `pnpm typecheck` clean,
`git diff --check` clean. With the five source files restored to cd7baced and
the new tests kept, 9 tests fail (7, 1 and 1), so each fix is covered by a test
that fails without it. Live storage was not exercised.
