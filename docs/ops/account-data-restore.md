# Rehearse recovery of one Run account

**Production sync stays off until a staging drill passes.** The current
[database recovery workflow](../../.github/workflows/database-restore.yml)
targets whole production databases. Neither mode accepts a staging account.
Do not dispatch it for this drill. The procedure below describes the required
protected CI job. That job does not exist yet. No local Wrangler, credentials,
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

## Staging drill and acceptance criteria

1. **Prepare disposable data.** Use two staging accounts, A and B. In A save
   a tool, material, machine, setup progress and a project with G-code and an
   image. Edit a record twice and archive a tool. Include a shared file digest
   in B. Wait for both queues to drain. Retain the original bytes. Close other
   tabs and prevent changes during capture. Never use a production archive.
2. **CI captures a reference.** Record the staging build, UTC window and
   schema version. In restricted storage keep a per-user manifest of the five
   tables below and all ready file hashes. Keep B as the isolation control.
   Never print identifiers, content, object keys or SQL in CI logs.
3. **Wait for backup evidence.** Check run-backup-staging logs for
   `run-data-staging` with `status=ok`, matching counts and `single-batch`.
   Reject `paged-rowid-not-atomic` for this drill. The file phase needs
   `status=ok` and both scans complete. A skipped, partial or failed pass
   cannot qualify. Confirm every required key still exists before expiry.
4. **Owner approves in CI only.** Review the staging-only source, snapshot,
   test subject and fresh isolated destination. Reject production bindings,
   shared live targets and scheduled scratch databases. CI verifies the
   compressed archive against its sidecar and imports it into private,
   disposable D1. Compare full table counts with the backup log.
5. **CI reconstructs A.** Select by exact `user_id` in every table. Reject
   pending or deleting file rows until reconciled. For each ready row fetch
   `staging/files/u/<user_id>/<sha256>-<token>`. Verify byte count and SHA-256
   from the body. Write to an empty isolated R2 bucket under the original
   `u/<user_id>/<sha256>-<token>` key. Read back and hash again. Stop on any
   mismatch or missing object. Never substitute B's file or another token.
6. **CI builds a fresh staging clone for A only.** Use the archive's schema,
   load the selected rows unchanged, then install indexes and triggers in
   [dump order](../../workers/backup/src/dump.ts). Replaying revisions through
   live triggers would regenerate history and double-count storage. Keep
   the clone inaccessible until the checks below pass. Never truncate staging.
7. **Verify independently.** Compare every selected row with the reference,
   including IDs, timestamps and actor fields. Require exact counts and
   values. Require zero rows or objects for B in the clone and unchanged
   source manifests for both users.

   | Table | Additional checks |
   | --- | --- |
   | records | Compare active and archived counts per kind, IDs, head revisions and archive times. |
   | record_revisions | Match each head to its revision. Check every parent link, UTF-8 byte length and SHA-256 of stored JSON. |
   | changes | Compare event IDs, targets, revision pairs and undo links. |
   | files | Match state, token, size and digest. Resolve every live project file and image reference to a ready row and verified object. |
   | account_storage | Match the limit and usage. Sum all revision bytes, including archived history, plus all file row bytes. |

8. **Exercise reads and clean up.** In an isolated staging preview with a
   fresh profile, sign in as A. Page through every kind including archived
   rows, check setup, open every project and compare downloads with originals.
   Confirm B cannot read A's data. Do not connect a machine. CI must destroy
   both disposable databases, copied objects and private manifests even on
   failure. Retain only the run ID, build, counts, timings, comparison results
   and cleanup status. The owner reviews the evidence before approving sync.
   A failed check or incomplete cleanup blocks approval.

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

1. No protected staging job captures a reference or restores one subject into
   an isolated preview. No supported per-account merge into a live database exists.
2. D1 and R2 have no common snapshot. The 4 MiB estimated row threshold can
   force paged reads. SQL above 16 MiB fails. Measure headroom and file lag.
3. The local checker has no protected restore integration. Verify recovered
   bytes and account isolation separately in the staging drill.
4. Rehearse stopping writes from old tabs and reconciling newer edits and
   pending queues before any live cutover. A successful clone alone cannot
   settle conflicts or recover unsynced work.
