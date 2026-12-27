# Staging is public (OD-40; D31 superseded)

ROADMAP P0-04, RUN_PLAN §5.2, SAFETY H45, DECISIONS D31 (superseded), OD-40
(docs/ops/owner-decisions.md).

Until 2026-11-18 `staging.run.synthetos.com` and `staging.accounts.synthetos.com`
sat behind a Cloudflare Access application (D31): staging served bench builds
with a serial grant and no sign-in in front of them, so only the owner and the
bench machines could reach it. OD-40 superseded D31. Both staging hosts are
public. Run shows its sign-in dialog over the dimmed workspace. Accounts
admits users by role with open signup disabled (OD-38). Run promotes the same
attested artifact from staging to production after the staging job passes
and the production environment's approvals are satisfied.

## 1. The one-time removal (owner)

OD-40 retired the `run-staging` and `accounts-staging` Access applications.
Each repository still needs **Access: Apps and Policies Read** on its CI
deploy token. If a covering application reappears, stop and have the owner
investigate before retrying. The deploy gates cannot edit Access.

## 2. What the gates check now

1. **Before every staging deploy** (`smoke/cli.ts --env staging --pre-deploy`
   in run; `tools/staging-public-check.mjs --pre-deploy` in accounts): the
   Cloudflare API must list **no** `self_hosted` Access application covering
   the whole staging host (`staging.run.synthetos.com`, `…/*` or a wildcard
   over it). One that does is named in the log and the job stops, before the
   deploy step, so nothing is deployed or deleted. When the host already
   answers, an anonymous request must reach the Worker rather than a
   `*.cloudflareaccess.com` login. A host that does not resolve yet passes the
   pre-deploy probe only if the API check passed.
2. **After deployment**, each repository repeats its Access checks. An
   unreachable host now fails. Accounts checks public reachability, which
   can pass even with an HTTP 503. Run also checks the shell, entry script,
   404, `/api/health`, security headers, workers.dev, preview settings, DNSSEC,
   CAA and certificate issuer. Test sign-in separately.
3. **On a failed site smoke after a successful staging deploy**, the affected
   repository attempts to roll back its public Worker. Check the rollback
   outcome. The rollback does not undo migrations or private Worker changes.
   A failed deploy step or later backup failure does not trigger that rollback.
   A failed staging job blocks production in that repository.

## 3. Manual check (owner)

Use a fresh private window and authorized test accounts. Check the document
headers in DevTools on each navigation.

- [ ] `https://staging.run.synthetos.com/` shows **Sign in to use Run** without
      a Cloudflare login. The anonymous workspace has `serial=()`. HTML has
      `Cache-Control: no-store` and `Vary: Cookie`.
- [ ] **Continue with GitHub** returns an admitted user via staging Accounts.
      A member can use account storage and still gets `serial=()`. A tester,
      moderator or admin with validated `run.connect` gets `serial=(self)`.
      An uninvited GitHub account stays signed out.
- [ ] On the matching Run HTTPS host, successful HTML at exactly `/update/`
      gets `serial=(self)` even when signed out (SAFETY §4.8). Check the
      header only. No device connection or firmware change is needed.
- [ ] `https://run-staging.<workers.dev subdomain>.workers.dev/` does not serve
      the app (workers.dev is off).
