# Accounts sign-in owner checklist

Use the [owner runbook](go-live-staging.md) for each approved release. Check
the deployed environment separately from the configuration in Git.

- [ ] Verify protected branches, environments, deployment approvals and the
      shared Synthetos GitHub App callbacks (§1). Keep open signup off.
- [ ] Check [D39 controls](account.md) and separate deploy and D1 credentials.
      Compare the existing database, bucket and service bindings with §3.
- [ ] Verify both [staging hosts](access.md) are public under OD-40. Check the
      pre-deploy and post-deploy Access results in both repositories.
- [ ] Verify Accounts migrations and Run client registration before Run.
      Confirm Run auth and data migrations and the private data deploy precede
      Run. Use the Accounts repository's protected secrets workflows for
      Worker setup (sections 4–5). Never deploy locally.
- [ ] Check GitHub return, sign-out, revoked sessions, denied admission,
      member storage, Connect by capability and the open updater (§5.3).
- [ ] With separate production approval, follow §7.3 in order. Verify storage,
      sign-in, serial headers and backups (§7.4). Record the evidence (§6).
- [ ] Preserve the separate public-opening checks in §7.1 under OD-38.
