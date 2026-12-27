# Production account sync decision

**Keep sync off.** Reviewed Run main at `00e02a5d`. Done covers implementation only. Staging proof is separate.

| Check | Status | Evidence and acceptance criteria |
| --- | --- | --- |
| File uploads and retries | Done | [#83](https://github.com/synthetos/run/pull/83) restored the upload length. [#84](https://github.com/synthetos/run/pull/84) names pending projects. Local walk 93 verified identical bytes after two 502s and a fresh login. |
| Conflicts and tool numbers | Not done | [#86](https://github.com/synthetos/run/pull/86) awaits owner merge. Walk 95 exposed a copy taking T7. Repeat offline conflicts and imports. Verify visible copies, stable originals and unchanged starters (`stableToolNumbers.test.ts`). |
| Browser backup and import | Done | [#70](https://github.com/synthetos/run/pull/70), [#71](https://github.com/synthetos/run/pull/71) and [#72](https://github.com/synthetos/run/pull/72) cover library JSON and project ZIPs. Export both before testing. Server backups omit unsynced work. |
| Scheduled backups and whole-database recovery | Done | [Runbooks and limits](database-backups.md) cover nightly D1 SQL, separate R2 copies and production database restore. Scratch checks count rows and sample files. Copies can lag SQL. |
| Single-account restore | Not done | [#48 drill](account-data-restore.md) and [#49 checker](../../tools/backups/check-account-data.md) exist. Build the missing staging job for isolated D1 and R2. Keep revision 1 for #86. Verify counts, revisions, every file hash and isolation from a second account. |
| Pause writes | Not done | [#46](https://github.com/synthetos/run/pull/46) awaits owner merge. Rehearse reads, queued writes and recovery in old and new tabs. |
| Sign out during an Accounts outage | Not done | [#45](https://github.com/synthetos/run/pull/45) awaits owner merge. Verify local sign-out stays available during a 503. See `sessionOutage.test.ts` and `outageGate.test.ts`. |
| Quota and error messages | Done | [Records](../../packages/contracts/src/records.ts) and [files](../../packages/contracts/src/files.ts) share 1,000,000,000 bytes per account, including history. Each file is limited to 50 MiB. [Project tests](../../apps/web/test/projectSync.test.ts) keep rejected uploads pending. [Message tests](../../apps/web/test/cloudMessages.test.ts) cover blocked storage and full accounts. |
| Staging soak | Not done | Use two profiles and two accounts. Copy browser work, force conflicts and outages, then reload. Verify isolation and drained queues. Record build, dates, a complete nightly SQL and file pass, and restore results. |

## Enable and roll back

1. After all checks pass, add `hostname === 'run.synthetos.com' ||` before the staging comparison in [supportsAccountSync](../../apps/web/src/workspace/cloud/syncHost.ts). Update the production expectations in `cloudLibraryLifecycle.test.ts`, `browserWork.test.ts` and any merged host tests. Promote through [staging and owner approval](worker.md).
2. The [safety matcher](../../tools/gates/src/shared/safetyPaths.ts) covers `apps/web/src/cloud/`. The switch lives in `apps/web/src/workspace/cloud/`. No safety-path edit is needed for the hostname. Preserve [mount.ts](../../apps/web/src/workspace/cloud/mount.ts) and its `cloudSync` safety check.
3. **If writes look unsafe**, first set production `PAUSE_ACCOUNT_WRITES` to `"true"` in the safety-reviewed `workers/run/wrangler.jsonc` from #46. Deploy through approved CI. Confirm writes return 503 and reads still work. In-flight writes may finish. Preserve browser profiles and pending queues.
4. Keep reads available for recovery. Arrange verified exports before reverting the hostname change through CI. Reloaded clients return to browser storage and lose sight of account-only work. Keep writes paused for old tabs until recovery is verified. Preserve D1, R2 and local caches.
