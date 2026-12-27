# Rehearse recovery of one Run account

**Small-account drill only. The selected account must have at most 94 rows
across all five tables.** The encoded batch must also fit within 1 MiB.

**Production sync stays off until a staging drill passes.** The current
[database recovery workflow](../../.github/workflows/database-restore.yml)
targets whole production databases. Neither mode accepts a staging account.
Do not dispatch it for this drill. Use [Restore one staging account](../../.github/workflows/restore-staging-account.yml)
from protected main. Provision both environments first. Run the drill through CI only.
Do not run Wrangler locally, use local credentials, download databases or edit
buckets manually. The sole exception for manual bucket edits is the trusted
publisher filling the staging-only mirror in step 3.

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
   Require owner review and disable bypass in both. While the owner is the
   only maintainer, leave “Prevent self-review” **off**. The owner dispatches
   and approves preview and, if requested, promotion separately. Turn it **on**
   in both environments when a second maintainer joins. Then have the other
   maintainer dispatch for owner approval. Verify these controls before use.
3. Provision a private staging mirror named `run-restore-source-staging`.
   A trusted publisher must copy the selected staging SQL pair and A's
   `staging/files/u/<user_id>/<sha256>-<token>` objects with unchanged keys.
   Enforce seven-day expiry or earlier removal. Neither job needs access to
   the shared backup bucket. Mirror publication is an external prerequisite.
   The plan job has no credentials and cannot count rows. Preview checks
   the selected account, including archived records and all revisions.
   More than 94 rows or a batch over 1 MiB fails with
   `PREVIEW:BATCH_PLAN` before copying any files or inserting account rows.
4. Set the environment variable `CLOUDFLARE_ACCOUNT_ID` in both restore
   environments. Give each the bucket-only read secret `STAGING_MIRROR_READ`
   and the secret `RESTORE_CATALOG`. Use the same JSON array in both.
   Each entry has a non-identifying `alias`, `ticket`
   (e.g. `OPS-123`), A's `subject`, B's `control`, the approved compressed
   SHA-256 hex `digest`, and `sql` and `files` objects copied from the
   successful staging backup logs. Require one exact match. Check SQL
   `rows`, `key`, `database`, `status` and `consistency` against the selected
   snapshot. Require single-batch SQL and both file scans complete.
5. Only promotion gets the environment variable `RUN_DATA_STAGING_DATABASE_ID` and
   secret `STAGING_RESTORE_TOKEN`. The pinned Wrangler remote bindings need
   database discovery and a remote preview session with D1 and R2 access
   to `run-data-staging` and `run-files-staging`. Verify the token cannot
   access production. If the shared Cloudflare account cannot enforce this,
   leave promotion disabled pending isolated credentials. Never substitute
   the normal deployment token.

## Run and verify

Use a non-identifying alias matching `^[a-z][a-z0-9-]{0,39}$` (e.g. `drill-a`)
and a ticket matching `^[A-Z]+-[0-9]{1,10}$` (e.g. `OPS-123`). Enter the
snapshot's exact UTC minute as `YYYY-MM-DDTHH:MM:00.000Z`. It must be less
than seven days old and cannot be in the future. Leave promotion off for
the first drill. In Actions, open **Restore one staging account**,
select the run and open **Summary**. Read the **plan** job summary before
approving preview. Check the alias, ticket, snapshot and commit.

The workflow intentionally suppresses stdout and stderr for all three CLI
steps, including failures. Use the job status and step summaries.
GitHub prints step environment values in the log. The Cloudflare account ID,
staging database ID, alias, ticket and snapshot name are visible. None is a
credential. GitHub variables are unmasked. Keep user IDs, SQL, object paths,
credentials and payloads out of dispatch inputs, logs, summaries and artifacts.

- CI checks the archive age, digest, sidecar and table counts. It parses
  data without executing archive SQL. It selects A independently in
  account_storage, records, record_revisions, changes and files. It requires
  records and files, a complete parent chain through revision 1 for each
  head (including archived heads), matching content hashes and sizes, valid
  references, ready objects and exact quota usage. Run uses revision 1 for
  creation time and tool ordering.
- Before any R2 writes in preview or promotion, CI checks the entire D1
  batch. Allow at most 100 statements including six trigger statements
  (three drops and three creates), leaving room for 94 row inserts. The JSON
  array of `{sql, params}` objects must encode to at most 1 MiB in UTF-8.
  These conservative local limits do not guarantee Cloudflare will accept
  the batch. An oversized batch fails without splitting the transaction.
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

## Failure codes

When the CLI catches a failure and can write the step summary, it reports
the last checkpoint and a valid alias only. A cancellation or setup failure
may leave no code. Check the failed job and step before investigating.

| Code | Check |
| --- | --- |
| `DISPATCH` | Manual dispatch on main |
| `INPUT` | Alias, ticket, snapshot time and mode |
| `CATALOG` | Exactly one matching catalog entry |
| `ARCHIVE` | Mirror read, archive validation and account selection |
| `RECEIPT` | Rebuilt preview differs from the approved receipt |
| `OUTPUT` | Plan summary |

These codes precede staging. A missing summary path stops the CLI without
output. A `PREVIEW:` prefix always means the failure was in the disposable
preview, even during promotion. For example, `PREVIEW:D1_INSERT` leaves
staging untouched. Preview uses the checks below except `VERIFY_CONTROL`.
Its `OUTPUT` step writes the receipt and summary.

For a `STAGING:` prefix, use the last column to guide reconciliation.
It describes writes by this attempt only.

| Code | Check | Possible staging state |
| --- | --- | --- |
| `STAGING:SETUP` | Database identity and proxy setup | No writes |
| `STAGING:ACCOUNT` | Selected account and distinct control | No writes |
| `STAGING:SCHEMA` | Migrations, tables and triggers | No writes |
| `STAGING:BATCH_PLAN` | Column mapping and batch limits | No writes |
| `STAGING:TARGET_EMPTY` | Destination rows and object prefix | No writes |
| `STAGING:CONTROL_BEFORE` | Control inventory and hashes | No writes |
| `STAGING:SOURCE_BYTES` | Source file read and hash | Earlier objects may remain. No rows inserted. |
| `STAGING:R2_CREATE` | Create-only write | Earlier objects and possibly this object remain. No rows inserted. |
| `STAGING:R2_READBACK` | Stored file read and hash | Earlier objects and the current unverified object may remain. No rows inserted. |
| `STAGING:D1_INSERT` | Transactional insert | All objects copied. Check whether the batch committed. |
| `STAGING:VERIFY_ACCOUNT` | Restored schema, rows and files | Objects copied and batch returned success. Account verification incomplete. |
| `STAGING:VERIFY_CONTROL` | Unchanged control | Restored account verified. Control state uncertain. |
| `STAGING:DISPOSE` | Proxy cleanup | Restored account and control verified. Check cleanup. |
| `STAGING:OUTPUT` | Step summary | Verified restore remains in place. |

## Browser recovery

For work that never synced, use the [library and project backups](../help/projects-zip.md)
from the original browser. Test the imports in a fresh, isolated profile.
These files cannot restore account revision history or pending queues.

## Local evidence

From the repository root, install the pinned toolchain and run the synthetic
account tests. Without the toolchain, `account-preview.test.mjs` skips the
Miniflare rehearsal locally and fails for any nonempty `CI` value. Check the skip count before recording a pass.
The CLI keeps logs silent on purpose to protect private data. Check the exit
status and the job summary. Never print the catalog or credentials.

```sh
corepack pnpm --dir ci/deploy-toolchain install --frozen-lockfile --ignore-scripts
node --test tools/backups/test/account-source.test.mjs \
  tools/backups/test/account-stage.test.mjs \
  tools/backups/test/account-preview.test.mjs \
  tools/backups/test/account-command.test.mjs
```

These tests cover source selection, account isolation, the Miniflare restore,
the CLI and the staging adapter. They cannot verify live permissions or bindings.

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
