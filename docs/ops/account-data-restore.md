# Rehearse recovery of one Run account

**Production sync stays off until a staging drill passes.** The current
[database recovery workflow](../../.github/workflows/database-restore.yml)
targets whole production databases. Neither mode accepts a staging account.
Do not dispatch it for this drill. Use [Restore one staging account](../../.github/workflows/restore-staging-account.yml)
from protected main. Provision both environments first. No local Wrangler, credentials,
database downloads or manual bucket edits are needed or permitted for this drill.

## What can be recovered

The Run Worker passes the session's account to the internal
[run-data service](../../workers/run-data/src/index.ts). Its [bindings](../../workers/run-data/wrangler.jsonc)
are D1 and R2. No Durable Object holds this library.

- D1 holds record heads and archive times, immutable revisions, change history,
  quota usage and file metadata. See [migrations](../../workers/run-data/migrations/).
  Run backs up auth separately. Restoring a library should leave sessions and
  Accounts identity alone.
- The nightly Worker runs at 07:35 UTC on staging and 07:50 in production.
  Look for compressed SQL and its SHA-256 sidecar under
  `staging/run/run-data-staging/` or `run/run-data/` in `synthetos-db-backups`.
  SQL expires after seven days on staging and 30 in production.
- The separate [file pass](../../workers/backup/src/files-scheduled.ts) copies
  R2 objects to `staging/files/` or `files/` with the original key appended.
  Staging copies expire after seven days. Production file copies have no
  configured expiry. Zeus skips staging. Copies may lag the SQL snapshot by
  several nights. Bytes deleted before copying can be lost. No version history
  exists for an overwritten key.
- On UTC day one the Worker imports SQL into scratch, compares table counts
  and drops the tables. The file check samples up to five objects. Neither
  demonstrates a complete account restore. See [backup limits and logs](database-backups.md).
- [Browser-only work](library-sync.md), pending writes, drafts and copy
  mappings never reach these backups unless their content has synced.
  Keep the original browser profile intact and offline during recovery.

## Before dispatch

1. Use approved synthetic subjects A and B. Record their inventory privately.
   Include an archived record with multiple revisions and a file shared by
   hash. Give B a ready file on staging. Close clients, drain pending queues
   and freeze writes and deployments for the drill. CI does not lock out apps.
   Promotion requires A to be absent from all five tables and its entire R2
   prefix. Never empty an account to satisfy this check.
2. Protect GitHub environments `restore-staging-preview` and
   `restore-staging-promote` separately. Restrict both to protected main.
   Require owner review, prevent self-review and disable bypass. Use
   environment secrets only. Do not dispatch until these controls are verified.
3. Provision a private staging mirror named `run-restore-source-staging`.
   A trusted publisher must copy the selected staging SQL pair and A's
   `staging/files/u/<user_id>/<sha256>-<token>` objects with unchanged keys.
   Enforce seven-day expiry or earlier removal. Neither job needs access to
   the shared backup bucket. Mirror publication is an external prerequisite.
4. In both environments set `CLOUDFLARE_ACCOUNT_ID` and the bucket-only
   read secret `STAGING_MIRROR_READ`. Supply identical `RESTORE_CATALOG`
   secrets as JSON arrays. Each entry has a non-identifying `alias`, `ticket`
   (e.g. `OPS-123`), A's `subject`, B's `control`, the approved compressed
   SHA-256 hex `digest`, and `sql` and `files` objects copied from the
   successful staging backup logs. Require one exact match. Check SQL
   `rows`, `key`, `database`, `status` and `consistency` against the selected
   snapshot. Require single-batch SQL and both file scans complete.
5. Only promotion gets the variable `RUN_DATA_STAGING_DATABASE_ID` and
   secret `STAGING_RESTORE_TOKEN`. The pinned Wrangler remote bindings need
   database discovery and a remote preview session with D1 and R2 access
   to `run-data-staging` and `run-files-staging`. Verify the token cannot
   access production. If the shared Cloudflare account cannot enforce this,
   leave promotion disabled pending isolated credentials. Never substitute
   the normal deployment token.

## Run and verify

Dispatch with the alias, ticket and exact UTC snapshot minute in the form
`YYYY-MM-DDTHH:MM:00.000Z`. Leave promotion off for the first drill. Check
the plan and commit before approving preview. No SQL, private IDs, file
paths, credentials or payloads belong in inputs, summaries or artifacts.

- CI checks the archive age, digest, sidecar and table counts. It parses
  data without executing archive SQL. It selects A independently in
  account_storage, records, record_revisions, changes and files. It requires
  records and files, a complete parent chain through revision 1 for each
  head (including archived heads), matching content hashes and sizes, valid
  references, ready objects and exact quota usage. Run uses revision 1 for
  creation time and tool ordering.
- Each rehearsal uses fresh runner-local Miniflare D1 and R2 with the
  checked-in migrations. No remote preview resources persist. CI verifies
  every file before copying, reads it back and lists the whole preview bucket.
  It reruns the consistency checker and compares canonical full rows with
  the selected snapshot. An extra subject or key fails verification. CI
  disposes of the preview before returning a receipt.
- For recovery, dispatch again with promotion selected. Check the counts
  against the private inventory before granting the second approval. Confirm
  writes are still frozen. The new runner repeats verification and must match
  the receipt for this attempt, commit, account, control and snapshot. Rerun
  the whole workflow if an attempt changes.
- CI checks B's rows and every file before and after. It creates A's objects
  conditionally and checks their hashes before publishing metadata. A single
  D1 batch drops and recreates the three revision and quota insert triggers
  around bound inserts. This avoids replaying audit events or double charging
  quota. The batch must roll back together on failure. CI verifies trigger
  definitions, every restored row and every file again.
- After success, use a fresh staging browser to check A's setup, archived
  library, projects and downloads. Confirm B sees only B's data. Keep machines
  disconnected. Record counts, commit, ticket, run ID and pass/fail only.

**On failure keep writes frozen.** R2 and D1 have no shared transaction.
A failed or cancelled promotion may leave orphan objects or a committed
batch awaiting verification. Have the owner reconcile the approved snapshot
against A and B through protected CI before resuming. Never blindly retry,
delete a prefix or roll back the whole database. Existing rows or objects
block another promotion. There is no automatic live rollback.

## Browser recovery

For work that never synced, use the [library and project backups](../help/projects-zip.md)
from the original browser. Test the imports in a fresh, isolated profile.
These files cannot restore account revision history or pending queues.

## Local evidence

Run `node --test tools/backups/test/worker.test.mjs` with the repository's
Node version. The library fixture uses real migrations, SQLite, synthetic
record payloads and mock buckets. It exercises dump, gzip, checksum readback,
scratch restore, exact row comparison and file copy with byte verification.
It tests whole-archive fidelity. It cannot certify a selective restore,
live bindings or actual backup coverage.

Use the [local consistency checker](../../tools/backups/check-account-data.md)
with synthetic fixtures only. Run `node --test tools/backups/test/check-account-data.test.mjs`
from the repository root. It checks revision chains, active project links,
quota totals and possible cross-account references. Supply a matching key
manifest to compare object keys with file rows. Without it, `objectsChecked`
is false. Even a complete key list cannot verify file bytes.

## Remaining gaps

1. Provision the mirror, restricted credentials and approval rules. Rehearse
   against real staging before relying on the remote binding path.
2. Paged snapshots, incomplete file copies and expired archives cannot qualify.
3. Recovery into populated accounts, reconciliation of newer edits and repair
   after a partial promotion still require separate review.
