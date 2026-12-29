# Account library sync

## Where it runs

The workspace enables account sync for a signed-in Run session on
`staging.run.synthetos.com`, `localhost`, `127.0.0.1` and `[::1]`.
Production at `run.synthetos.com` saves workspace changes in that browser.
The production Worker configuration already includes the `RUN_DATA` service,
`run-data` D1 and `run-files` bucket. Deploying those bindings alone does
not enable the workspace client. Check `apps/web/src/workspace/cloud/syncHost.ts`
and `mount.ts` before diagnosing a missing sync request.

On supported hosts the page uses same-origin `/api/records` and `/api/files`
requests. The server derives the account from the Run session. The page checks
the safety matrix's `cloudSync` decision before sending work. During preamble,
running, hold request, hold, barrier drain, end holdback or stopping, it pauses
sync and aborts active requests. Pending work resumes when allowed. Motion and
Stop do not depend on a network request.

## What is stored

- Tools, materials and machine profiles use the storage bindings `tools.v2`,
  `materials.v2`, `materials.own.v1` and `machines`. Setup wizard progress
  has one account record. Browser-only machines and projects can still appear
  beside account records.
- The account cache in localStorage, `run.cloud-cache.<subject>`, holds server
  revisions, pending writes, copy mappings and any pending file deletions.
  Run reads the cache before refreshing records. IndexedDB holds project
  bytes and drafts under account-specific keys as well as local originals.
  Signing out stops sync and restores the browser view. It does not erase
  stored data. Avoid clearing site data to fix sync problems.
- Project records include file and image references. Before publishing a
  record Run verifies and uploads its available bytes or confirms matching
  account files. Listing projects reads metadata. Opening a remote project
  downloads and verifies missing bytes.

## Backups and pending uploads

[Back up your work](../help/projects-zip.md) before clearing storage or
changing profiles. The library JSON and project ZIP are separate downloads.
The export date is local to the browser and storage scope. A download
does not confirm an account upload.

With pending projects, setup shows **Project sync pending**. Check the
account menu for names under **Not saved to your account yet**. Sign-out
warns about pending uploads. Cancel to keep syncing, or sign back in to the
same account in this profile to retry. Keep the original files.

## Copy existing browser work

Only work saved locally under the signed-in account is listed. Signed-out and
pre-account records stay separate. On the same host and in the
same browser profile, open the account menu and select **Work in this browser**.
The library status line also opens this list when browser work is flagged.
It can surface local tools and materials hidden by account records. Local
machines or projects can keep the shortcut visible even after a copy.
Check the destination account. Use **Copy to account** on one row, or **Copy all**
followed by **Confirm copy**. A project copy includes its files and images.
Each copy gets a new ID. The originals remain in the browser.

Run prepares the selection and saves the complete queue and copy mappings
together before sending the copies. If interrupted before that save, reopen
the list and select the items again. After the save, pending writes can resume
on reload for the same account. An item disappears from the list while its
copy is queued or active in the account. This alone does not prove upload
success. Run identifies a copy by record kind and the SHA-256 of canonical
content, including the original ID. A changed original can appear again.

Unchanged seed tools and built-in materials are omitted. A changed T number
counts as an edit. Tool records carry the number in `firmwareSlot.t` and keep
the existing length offset or use zero. Store SKUs stay in the browser.
Account tools take precedence over bundled tools when assigning display
numbers. Run resolves clashes deterministically. This does not write board
settings. Material forks travel as full records with `forkOf`. Run reconstructs
edits against the matching built-in parent version when available. Otherwise
the material remains editable as an own record.

## Troubleshooting

| Signal | What to check |
| --- | --- |
| Session expired (401) | Sign in again with the same account. |
| Account sync unavailable (503) | Reload Run when the service returns. Check the environment's data binding if this persists. |
| Storage full (413) | Review the listed pending items, free account space and select **Try again**. |
| File verification or upload refusal (422 from the files queue) | Check the named original file, then select **Try again**. |
| Could not save the queue | Check browser storage permissions and space. Reopen the list and retry the copy. |
| File upload failed (502) | Keep the original profile. Check for a successful retry. If failures persist, check the data Worker and R2. See [file upload handling](ci.md#records-and-files-api). |
| Other transient failures | Keep the tab open. Automatic retry delays increase from one second to one minute. |

A 401 or 503 in the sync runner stops that session's queue and restores local
library bindings. Pending account edits remain separate from shared browser
work. In-flight project writes can finish locally, and pending project drafts
can remain visible for that account. A project download failure on open has
its own notice. For a 401, sign in again and reopen the project. For a 503,
reopen it when the service returns.

### Edits in two tabs

Within one browser profile, Run rereads the account cache before saving
and listens for storage changes from other tabs. If it sees two different
pending edits to the same tool, material, machine or project, it can queue
the earlier edit as a separate “(from this browser)” copy. Setup progress
has no second record. Where Web Locks are available, Run locks
`run.cloud-cache.<subject>` around the read, merge and write. A rejected
lock fails the save. Without Web Locks the steps can race. Avoid simultaneous
offline edits there. Check both versions before deleting either.

### Server conflicts

Writes carry `parent_rev`. On a 409, matching active content can confirm a
previous successful write. For conflicting valid edits to tools, materials,
machines or projects, Run keeps the account version and queues a new copy
named “(from this browser)”. Compare both versions. The single setup record
keeps the account's progress. Deletions and seed cleanup follow separate
rules. Deleting a new tool during its PUT queues an archive after acknowledgement.

Deleting a seed tool in the account creates its record if necessary and then
archives it. Requests include `include_archived=1` so the adapter can suppress
deleted defaults. Other archived records stay hidden. Browser deletions
are not copied on sign-in.

## Local validation

Under `apps/web/test/`, see `cloudLibrary.test.ts`, `cloudLibraryLifecycle.test.ts`,
`mergeTabEdits.test.ts`, `cacheLock.test.ts`, `pendingProjects.test.ts`, `setupSync.test.ts`,
`projectSync.test.ts`, `browserWork.test.ts`, `browserWorkRows.test.ts` and
`copyLocalProject.test.ts`. Run the upload regression test from the repository root with
`pnpm --dir workers/run-data exec vitest run test/files.test.ts`. It checks
that R2 receives the declared byte length even when the service binding
drops stream metadata.

The mocked browser test
`tools/e2e/specs/library-sync.fake-serial.ts` checks that the account tool
appears, the library shortcut reveals the local browser tool and the page makes no writes. It captures
`screens/library-saved-{light,dark}.png`. It does not perform a copy or reload.

## Pause account writes

The owner can freeze new writes through a reviewed Run Worker configuration
deploy. Set `PAUSE_ACCOUNT_WRITES` to the string `"true"` in the target
environment in `workers/run/wrangler.jsonc`. Use the existing CI deploy and
approval process. The default is `"false"`. No web client update or admin
endpoint is needed. In-flight writes can still finish.

The Run Worker returns HTTP 503 with `{"error":"writes_paused"}` and
`Retry-After: 60` for POST, PUT and DELETE on the records and files API
trees. GET keeps its normal session and access checks. Sign-out still works.
This switch does not enable production sync.

Older tabs treat this as a generic 503. They keep the pending queue for that
account in browser storage and switch to local mode. After writes resume,
reload with the same account to retry. Later browser-only changes stay local.
Updated tabs stay in account mode and retry after a minute when sync is allowed.
Keep the browser data until the account confirms the save.

Rehearse on staging. Read a project, pause writes, edit a disposable tool and
add a project file. Check the 503 code and confirm reads still work. Restore
`"false"` through CI. Confirm the queue drains and reopen from another
browser to check both changes. For an older tab, include the reload step.
