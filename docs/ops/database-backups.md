# Database backups and recovery

Cloudflare runs private scheduled Workers. The normal nightly path uses
Worker bindings and needs no nightly GitHub approval. **Check each database
and the files log separately.** A successful site deployment alone does not
prove that backups ran. The [workspace sync policy](library-sync.md) also
matters for recovery. These backups cannot recover browser-only work.
For local data, follow [Back up your work](../help/projects-zip.md).
For a single account, see the [staging restore drill](account-data-restore.md).
The production restore workflow targets a whole database.

## Provisioning and nightly operation

Each repository builds its backup Worker into the same twice-built,
compared and attested archive as its application Worker. The deploy jobs
use that verified artifact in staging and then production. Confirm the
production environment's approval requirements in GitHub. The backup
configuration excludes routes, custom domains, workers.dev and preview
URLs. The Workers have a cron handler and a fetch handler returning 404.

| Repo | Production / staging Worker | Source D1 | UTC cron |
| --- | --- | --- | --- |
| accounts | accounts-backup / accounts-backup-staging | identity / identity-staging | 07:45 production / 07:30 staging daily |
| run | run-backup / run-backup-staging | run-auth + run-data / run-auth-staging + run-data-staging | 07:50 production / 07:35 staging daily |

In Run, `.github/workflows/ci.yml` deploys on pushes to `main` when
`RUN_DEPLOY_ENABLED` is `true`. Backup provisioning follows the site smoke
test and asset retention step in each environment. Check **Provision private
backup resources** and **Deploy attested private backup Worker**. If either
fails, the job reports failure without undoing the site deployment. Production
depends on a successful staging job.

The provisioning script looks up D1 databases by name. If none exists it
reports “Backups not deployed yet”, sets `ready=false` and skips deployment
without creating scratch or bucket resources. Without the D1 token the other
API token must be able to list D1 databases to establish absence. Lookup
errors fail the step. With any source present, Run requires the D1 credential
and `run-auth` for that environment. The script omits `SOURCE_DATA` if
`run-data` is absent. Both databases are configured now. Investigate a missing
source or skipped deployment. After a resource appears, another successful
provision and deploy is needed to bind it.

The source databases are read-only **by code**, using SELECT (including schema
metadata queries). D1 bindings themselves do not enforce read-only access. Scratch
restores receive only the separate SCRATCH binding. Source and scratch IDs must
differ. No source writes are issued by the cron path. Run-data is listed alongside run-auth in `workers/backup/src/sources.ts` and both
reviewed templates. Provisioning, exact gates and the cron consume that same list;
no new credential or separate database backup engine is needed.

**File bytes are copied nightly** by the same run-backup cron (07:50 UTC production,
07:35 UTC staging), from the first night after deployment with the source bucket.
Provisioning optionally binds `SOURCE_FILES` to `run-files` or `run-files-staging`.
A missing bucket is logged and skipped. The cron then reports
`component: files`, `status: skipped`, `reason: source-bucket-absent` until
a deployment binds that bucket. Permission and lookup failures remain errors.
No source bucket is created by backup provisioning. The source binding is read-only
**by code**, not an R2 permission boundary: its interface exposes only list/head/get.
There are no source writes or deletes, and no delete operation on the destination.
D1 and file-copy results are logged separately; a database failure still allows the
file-copy attempt and a file failure marks the invocation failed.

### File copy, checkpoints and retention

Production copies use `files/<original-key>` in `synthetos-db-backups`; staging uses
`staging/files/<original-key>`. Original account-file keys are
`u/<user-id>/<sha256>-<upload-token>`. The copy preserves them, including the token
needed to reconcile restored database rows. It compares source etag and size with
saved destination metadata, skipping unchanged objects and replacing a changed
version at the same backup key using a conditional put. These are current object
copies, not a version history of an overwritten key. Normal account uploads use
immutable content-addressed keys with a new upload token.

R2's binding API has no server-side CopyObject operation, so the Worker passes the
R2 body stream directly to the destination without buffering the object. R2 checks
the SHA-256 from a content-addressed key during the put; zero-byte files use an empty
byte array. See the [R2 Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/).

Each trigger checks at most 40 source objects, with pages of at most 10 and a 200 MiB
copy-byte budget (reserving room for one maximum-sized object). Each object is at
most 50 MiB. A two-minute soft deadline is checked between operations; an in-flight
object operation can finish after it. Backup inventory uses at most 20 pages of 500
keys per trigger. The files path uses fewer than 350 R2 operations with these budgets,
in addition to the existing D1 archive work. Monthly verification reads at most five
50 MiB samples, streamed separately; it does not consume the copy-byte budget.

The small `backup-state/run-files.json` record (under `staging/` for staging)
checkpoints each completed source and inventory page. If a run dies mid-page, the
next trigger replays that page and skips already committed copies. Failed pages
are never advanced. Monthly verification checkpoints each verified sample. A
completed scan restarts on the next trigger, so keys added behind a listing cursor
are discovered on the next scan. A large backlog can take several nights; this is
not an atomic bucket/database snapshot or a guarantee that every new object reaches
the backup on its first night.

Cursor writes are spaced by at least one second within a trigger, matching the
[R2 same-key write limit](https://developers.cloudflare.com/r2/platform/limits/).
A throttled write gets at most three attempts, with one- then two-second backoff,
only while the soft deadline permits. If the next wait/write cannot start in time,
the run stops with `checkpointDeferred: true` and leaves the last durable checkpoint
for replay. Unchanged checkpoints are not rewritten; there is no redundant final save.
Other write failures still fail the run visibly.

The cursor also records which phase gets the next first turn: copying or maintenance
(inventory and any due restore check). That turn is committed before the work starts,
so copying that consumes an entire invocation cannot repeatedly run ahead of maintenance.
Both phases run when time remains. Old cursors without this field start with copying.
Counts reflect the point at which each scan ran; maintenance-first counts can precede
new copies made later in the same trigger. As with copying, a large inventory/check
continues from its last durable checkpoint over later triggers.

The files log reports `copied`, `skipped`, `examined`, `failed`, `bytes`
and elapsed time for the invocation. Only `sourceObjects` and
`backupObjects` accumulate across pages of their respective scans.
`sourceComplete` and `backupComplete` distinguish completed counts from
partial ones. The two scans can finish on different triggers. A `partial`
status means another trigger is needed. Counts on failure may be incomplete.

Source deletion leaves saved copies in place. The configured bucket lifecycle
expires `staging/` objects after seven days, including staging files and
the cursor. The 30-day production rules cover only `accounts/` and `run/`
SQL archives. **Production `files/` has no automatic expiry in these rules.**
The Zeus pull script retains existing cold copies.

Accounts provisions `synthetos-db-backups` idempotently during deploy, with no public
r2.dev access or custom domain. Existing public configuration fails closed. It
sets and reads back disjoint 30-day production and 7-day staging lifecycle rules;
it never deletes the bucket. Run verifies privacy before deploying. Deploy accounts
before run's first backup deployment. Existing CI credentials keep their existing
roles: `CLOUDFLARE_API_TOKEN` needs **Workers R2 Storage: Edit** and Worker deployment
permission; `CLOUDFLARE_D1_API_TOKEN` needs **D1: Edit** for scratch provisioning.
Those credentials stay in approved CI jobs and are never installed in the Workers.

The scheduled GitHub backup workflow was removed, including its secret-bearing
exception. There is no on-demand backup endpoint/workflow. Normal nights run under
Cloudflare cron without approval. Manual production **restore** remains a separate
protected workflow requiring approval, described below.

## Dump format, consistency and limits

Keys remain `<repo>/<database>/<YYYY-MM-DD>/<database>-<YYYY-MM-DDTHHMMZ>.sql.gz`,
with `<file>.sql.gz.sha256` beside each archive. Production uses `accounts/identity/`,
`run/run-auth/` and `run/run-data/`. Staging adds `staging/` and uses the
database name with its `-staging` suffix in both the directory and filename.
For example, a staging data archive starts with `staging/run/run-data-staging/`.
Sidecars contain `<hex>  <file name>\n` with two spaces. Scheduled SQL
uploads use conditional puts to refuse existing keys. The Worker reads
both objects back and verifies the digest and decompressed SQL.

The dump reads tables, indexes and triggers from sqlite_master, excludes system
objects, and emits table definitions, rows, then indexes/triggers (so restoring
rows cannot replay trigger effects). Text and blobs are encoded as hex, preserving
quotes, newlines and NULs. Integers are converted to text inside SQLite so even
64-bit values never pass through a JavaScript number. Reals keep round-trip precision.
Gzip uses CompressionStream; checksums use crypto.subtle. The pure key, quoting and
checksum validation module and SQL parser are shared with the protected CI restore.

At or below a 4 MiB estimated encoded row budget, schema and all table reads
are in one D1 batch/transaction, giving one consistent view. Above that threshold,
reads page by rowid; the log explicitly says `paged-rowid-not-atomic`. Concurrent
writes can then produce a cross-page/cross-table inconsistent snapshot. A rowid-less
or fully shadowed-rowid large table fails closed. Schema changes detected during
planning/paging also fail the run. SQL output is capped at 16 MiB to stay inside
Worker memory. Exceeding it fails the backup. The monthly scratch restore
binds large text and blob values to keep D1 statements small.

The binding-based dump does not invoke the D1 export API's exclusive export step.
Read batches still consume database capacity and can delay other requests while
they execute. There is no measured production pause duration yet; monitor elapsed
milliseconds and D1 query latency on staging. Cloudflare's current limits include
a 50 MB query-result cap and finite Worker memory/runtime; the lower local budget
is intentional. See [D1 limits](https://developers.cloudflare.com/d1/platform/limits/)
and [query-result limit](https://developers.cloudflare.com/changelog/post/2026-10-30-query-result-size-limit/).

## Monthly recovery proof and failure visibility

On UTC day 1 the cron restores the newest archive it just wrote and verified into
its own environment’s scratch database: production uses `restore-test-<repo>` and
staging uses `restore-test-<repo>-staging`. Each Worker binds only its own scratch. Import,
verification SELECTs and table removal execute in one D1 batch transaction. The
returned counts are compared with the dump afterward. Staging runs 15 minutes before
production; separate scratch databases keep the environments isolated. Empty
application tables are preserved and valid. The same SQL
parser handles this restore and protected CI recovery. Cleanup runs in finally,
including partial imports and count failures. Runner termination or an API outage
can prevent cleanup; verify the next successful monthly cleanup or recover through
an owner-reviewed CI operation. Scratch must not host unrelated data.

On UTC day 1, the files job marks a restore check due. It keeps a reservoir sample
of up to five random backup objects across the paginated inventory, then reads each
sample back, counts bytes and checks the SHA-256 embedded in the key where present.
Hashing uses [Workers DigestStream](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/),
so samples are not buffered whole. Corrupt or missing bytes fail the invocation.
If inventory or verification exceeds the budget, the pending check resumes on a
later trigger. Copying and maintenance alternate first turns. Check
`restore` separately from `status` until it reports `passed`. A pending
check can coexist with completed scans. Sampling checks only the selected
objects. It does not restore objects into the live files bucket.

Check for a success entry for **each expected database** on each scheduled
night. Run processes `run-auth` first, then `run-data` if bound. A database
failure stops that loop. The file job still runs in `finally`, so a successful
file copy can accompany a missing data archive. A successful database log
includes the database, key, bytes, rows per table, elapsedMs, consistency
and restore result. On day 1 look for `restore: passed-and-emptied` for
each database. A failure entry identifies the database, key, elapsed time
and stage. The Worker throws a sanitized exception without logging SQL,
row values or the original D1 exception.

In Cloudflare dashboard → Workers & Pages → `accounts-backup` or `run-backup`
(select the staging Worker when applicable), open **Observability / Logs** and filter
scheduled invocations. Check the structured `status`, `restore` and `consistency`
fields, and the failed invocation/error metrics. In the Worker's **Triggers / Cron
Triggers** view confirm the cron is configured and inspect recent runs. An absence
of a successful log for a night is also a backup failure, even if no log was emitted
by a terminated invocation. Observability is enabled with full head sampling on
these dedicated Workers only; normal application logging is unchanged. See
[Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/).

## Owner-approved recovery

Before approval, stop application writes and record the current database ID
and the recovery point. Coordinate a quiet window away from deploys and the
scheduled Worker, especially the day 1 scratch check. The 30-minute restore
job serializes with other Run restores in `run-database-backups`. Deploys use
a different group. The workflow does not stop traffic, deploys or cron.
Do not proceed until the write freeze is verified.

In Run, choose Actions → **database-restore** → **Run workflow** on `main`.
Select one production database and enter its exact confirmation.

| Database | Confirmation | Recovery scope |
| --- | --- | --- |
| `run-auth` | `RESTORE run-auth` | Run auth requests, devices and login rate records |
| `run-data` | `RESTORE run-data` | Account storage, records, revisions, changes and file metadata |

Accounts identity recovery belongs to the separate accounts repository.
Review the inputs and approve the **production** job. Both Run modes use
`CLOUDFLARE_ACCOUNT_ID`, check `synthetos-db-backups` privacy with
`CLOUDFLARE_API_TOKEN` and access D1 with `CLOUDFLARE_D1_API_TOKEN`. Neither mode restores R2 file
bytes. Keep writes stopped until the checks below pass.

### Recent damage: Time Travel

Choose `mode=time-travel`, the database, and `timestamp=YYYY-MM-DDTHH:MM:SSZ` in UTC;
leave `key` empty. Check the account's available recovery window and
the intended recovery point before approval. This mode requires the existing
database. The wrapper resolves its ID and runs pinned Wrangler with a private
`BACKUP_DB` binding. It suppresses child output and returns after the Time
Travel command. It does not take the SQL path's safety export or run its
scratch and row-count checks. Verify the result separately.
See [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/).

### Older recovery or a lost database: SQL archive

Choose `mode=sql` and the exact production `.sql.gz` object key; leave timestamp
empty. The wrapper refuses staging, another repository or a path traversal key.
For an archive older than R2 retention, copy the preserved NAS archive **and its
sidecar**, unchanged, back to the same private R2 key through an owner-reviewed
CI recovery step with the existing R2 write credential. The NAS credential cannot
upload. Never attach SQL to an issue, public artifact or workflow log.

The protected workflow executes `node tools/backups/restore-cli.mjs`.

1. Pinned Wrangler downloads the selected archive and its `.sha256` sidecar.
   The wrapper checks the digest, decompresses the archive with a 512 MiB
   output limit and loads it into in-memory SQLite. It requires the tables
   listed in `tools/backups/config.mjs` and counts all non-system tables.
2. The wrapper clears `restore-test-run`, imports the SQL there, verifies the
   table list and counts, then attempts cleanup in `finally`. This manual
   check uses separate commands. The scheduled Worker's single-batch
   guarantee applies only to its own monthly check.
3. The wrapper resolves the production database by name and creates it if
   missing. If user tables exist, it exports and verifies a safety backup
   before clearing them. A damaged database that cannot pass the export
   checks requires separate incident review. Never bypass the safety check.
4. It drops the selected database's user tables, imports the verified SQL
   with remote Wrangler and checks the table list and each row count.
   Keep writes stopped after any failure. Inspect recovery state before
   retrying because a failed import can leave partial data.

### Checks before reopening writes

- Check the target database ID against `RUN_AUTH` in
  `workers/run/wrangler.jsonc` or `RUN_DATA_DB` in
  `workers/run-data/wrangler.jsonc`. For a replacement database,
  **production-provision** on `main` can create missing resources and print
  IDs. It does not edit bindings or deploy. Submit the replacement ID in a
  reviewed configuration change and verify the subsequent migration and
  deployment, including the backup Worker bindings.
- Check the migration ledger against the application version. Scheduled
  dumps include `d1_migrations` when present. Neither restore mode runs
  migrations. The normal CI deployment applies outstanding migrations.
- Verify sign-in and the expected application records. For `run-data`,
  [reconcile file bytes](#recovering-account-file-bytes) before allowing
  writes. A passing workflow alone cannot establish that files are readable.

## Zeus cold storage

Verify the owner-managed nightly schedule on Zeus (`192.168.1.221`, planned
for **03:30 America/New_York**) and check the latest successful pull. The
repository copy at `tools/backups/zeus-db-pull.sh` requires separate installation.
It copies into `/mnt/storage/coldstorage/synthetos-db/`, preserving bucket
paths and skipping `staging/` and `backup-state/`. It never deletes or
overwrites cold copies. Check `pull.log` and `rclone-errors.log` there.

The owner creates an R2 API token with **Object Read only**, **Apply to specific
buckets only**, selecting only `synthetos-db-backups`. Write its credentials as an
rclone config on zeus at `~/.config/synthetos-db-backups/rclone.conf` with remote
name **r2**, type `s3`, provider **Cloudflare**, region `auto`, and the endpoint from
R2. Keep the config private (mode 600); never commit or print its keys. This is an
S3 credential, not the CI Cloudflare REST token. See
[R2 token permissions](https://developers.cloudflare.com/r2/api/tokens/).

Until that config exists, the installed script logs “not configured” and exits
successfully. Once configured, it copies new SQL archives and `files/` objects,
verifies each new archive against its sidecar and each new file against its key digest,
and records verified paths in `.verified`. Already verified files are retained
without rechecking on every pull. An overlapping pull is skipped under a lock.
Check the exit status and the failed count, even on a summary starting
with `ok:`. Missing checksums or mismatches produce a nonzero exit. A
skipped or unconfigured pull exits zero without copying anything.

Backups write each checksum as `<hex>  <file name>` (two spaces, terminating
newline) in `<file>.sql.gz.sha256` next to `<file>.sql.gz`, matching the installed
script. Bucket name and staging prefix remain unchanged. R2 expiry never deletes
the cold copy. An interrupted two-object upload may need a later pull once its
checksum arrives; investigate mismatches rather than replacing a cold copy.
Wait for the prior job to finish and the minute to change before retrying.
The manual safety export checks existing keys before writing. Its uploads
are unconditional, so keep it separate from other writers.

## Recovering account file bytes

Keep application writes stopped while reconciling a run-data SQL recovery. For each
`files` row with `state='ready'`, use the restored `user_id`, `sha256` and
`token` to find `files/u/<user-id>/<sha256>-<token>` in the backup bucket
and verify its size and SHA-256 before copying it back to the same original key in
the private production bucket `run-files` under `u/<user-id>/<sha256>-<token>`.
Use a separately owner-reviewed recovery operation with approved write credentials.
The restore workflow does not perform this step. Investigate pending or deleting
rows separately. Check every file referenced by restored
projects before reopening writes. A row whose bytes never reached backup cannot
be recovered by restoring SQL alone. Retained orphan objects can be left in backup.

If the R2 copy is missing, look for the identical key in Zeus cold storage. The NAS
credential is read-only and cannot upload; restoration requires the owner-reviewed
write path. Zeus's never-overwrite rule retains the first cold copy if an R2 key is
later replaced. Validate that cold content against the desired row; never silently
replace a mismatched cold copy. For a damaged cursor, investigate logs first, then
reset only that environment's cursor via an owner-reviewed operation to restart
scanning; replay is safe and does not delete existing copies.
