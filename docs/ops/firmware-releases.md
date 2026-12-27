# Check firmware releases on a deployed Run site

Use this check on staging and production. It needs no connected board.
Keep the firmware release list separate from the Run build provenance
verified by the deploy workflow. The [firmware source policy](firmware-sources.md)
replaced the old manifest signing procedure.

## Check the page and list

1. Pick the deployed host. Use `https://staging.run.synthetos.com` for
   staging or `https://run.synthetos.com` for production. Check
   `GET /api/health` for the intended environment. A healthy response
   alone says nothing about the upstream release list.
2. Open `/firmware/`. Expect a 302 to `/update/`. The Worker runs first
   on both hosts. The exact successful `/update/` HTML document on the
   matching HTTPS host is the open Web Serial exception. Other workspace
   documents need a validated `run.connect` grant. The flasher switch is
   enabled in both environments. The board and session checks still apply.
3. Request `GET /api/firmware/releases` on the same origin. Expect 200,
   `cache-control: no-store`, format `synthetos-run/github-releases@1`
   and a `releases` array with up to five entries. A cross-site request
   can return 403. A failed upstream list load returns 502.
4. Check that each entry comes from `synthetos/TinyG` and has the expected
   tag and file. The Worker queries the first 100 GitHub releases. It
   excludes drafts, accepts pre-releases, requires exactly one matching
   `tinyg-*.hex` asset and ranks by file version then date. It keeps one
   entry per tag. The page also checks the tag format (for example
   `450.06` or `v450.06`) and rejects duplicate file names. An entry with
   an invalid size or missing digest may appear with an `unavailable`
   reason. Skip that image and report the metadata problem.
5. For an available entry, request
   `GET /firmware/synthetos/TinyG/<tag>/<file>` on the same host using
   the exact tag and file from step 4. Compare the response byte count
   and SHA-256 with `size` and `sha256`. The cap is 2 MiB. A recognized
   proxy path with an unlisted or mismatched image returns 404. A fetch
   exception or upstream server failure returns 502. The proxy rechecks
   cached bytes too. No board operation is part of this check.

## When the list is wrong

- Allow for a ten-minute metadata cache per Worker isolate. A refresh
  failure after expiry does not fall back to expired metadata. Check the
  environment's release token deployment as described in
  [Firmware sources](firmware-sources.md). Never print a token in logs.
- A release can be downloadable without being supported for machine
  control. The hardware 8 minimum in `packages/protocol/src/firmwareReleases.ts`
  is 450.01. Check `packages/protocol/src/supportedFirmware.ts` for the
  reviewed TinyG EN builds. Changing support requires code review.
  Staging adds simulator records during validation.
- An operator cannot fix a missing release by editing a local list,
  signing a manifest or regenerating a proxy table. Inspect the release
  metadata and the Worker response before asking the maintainer to act.
  The checks use GitHub's asset digest and size. They do not verify an
  independent firmware author signature or a separate SHA256SUMS file.

## Scope of recovery

Board backups and account database backups are separate. Run keeps settings
and firmware image records in the browser's `run-backups` IndexedDB database.
Custom firmware trust and pending restore state are separate device records.
A Worker rollback or a [database restore](database-backups.md) cannot
restore a board or replace a lost local image. The update screen offers a
settings download when a backup is available. Check the on-screen backup
and restore status before proceeding with any separate board work.
