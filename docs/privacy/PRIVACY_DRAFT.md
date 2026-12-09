# Privacy page: draft for owner review

Status: **DRAFT, not published.** `apps/web/src/pages/privacy/PrivacyPage.ts` is
unchanged and still shows the placeholder. Once the owner approves the wording
below, a follow-up change moves it into the page.

The public-launch privacy text is also on the D25 legal-review list
(docs/ops/owner-decisions.md OD-29; docs/ops/go-live-staging.md §7). Owner
approval of this draft does not replace that review.

## How to read this draft

- Plain sentences state facts. Each fact is backed by the code or configuration
  cited in the evidence table at the end, as of `main` at 3b55bee5.
- A sentence marked **[PROMISE Pn]** commits Synthetos to something now or in
  the future. Riley must approve, change or strike each one. Every promise is
  listed again in the table "Promises to approve".
- **[GAP Gn]** marks something the page cannot honestly say yet, because the
  code does not do it or because this repository cannot show it. Each gap needs
  a decision before the page is published.

"Today" means production as this repository deploys it. The production sign-in
database id is still a placeholder, and the deploy step removes the sign-in and
storage bindings while it is (`tools/gates/src/deploy/wranglerConfig.ts:308-316`,
`workers/run/wrangler.jsonc:57-60`, `RELEASES.md:27`). This draft was written from
the repository. Nobody checked the live Cloudflare account, and nothing live was
inspected or changed.

---

## Draft page text

### Privacy

run.synthetos.com is a browser workspace for Synthetos CNC controllers. This
page says what the site keeps about you, where it keeps it, and for how long.

#### What this version keeps

**On our servers: nothing about you.** Sign-in and cloud storage are not
switched on yet. The site keeps no account, no files and no record of your
machine. It sets no cookies.

[PROMISE P1] We will update this page before sign-in or cloud storage is
switched on for the public.

**In your browser.** The workspace keeps your work in this browser's own
storage (local storage and IndexedDB) so that it is still there next time:

- your theme and layout choices;
- your tool, material and machine library, and your setup answers;
- your projects and the files you open in them;
- job drafts and the settings of the job in progress;
- console history for each machine;
- the safety acknowledgements you have given on this computer;
- copies of your controller's settings, and the firmware it ran, taken before
  run.synthetos.com changes them, so that they can be put back.

None of this is sent to us. Clearing this site's data in your browser removes it.

[PROMISE P2] The safety acknowledgements, controller settings backups and
firmware backups stay on this computer and are never uploaded, even after
sign-in is switched on.

**Nothing from other websites.** Pages load no analytics, no advertising and
no third-party fonts or scripts. The site's security policy allows the page to
contact run.synthetos.com only.

[PROMISE P3] We will not add analytics, advertising or tracking scripts to
run.synthetos.com.

To offer firmware updates, the site fetches TinyG release information from
GitHub through our server. Your browser does not contact GitHub, and the
request we send carries nothing about you.

**Hosting.** The site is hosted on Cloudflare, which handles every request,
including your IP address. [GAP G1]

#### When sign-in is switched on

Sign-in is open only to people we invite. You sign in with a Synthetos account
at accounts.synthetos.com using GitHub. run.synthetos.com then keeps:

- **Your session.** Two cookies, both limited to run.synthetos.com and
  unreadable by page scripts: one for about ten minutes while you sign in, and
  one that keeps you signed in. On a computer you mark as shared, the session
  cookie ends when you close the browser.
- **A device record.** A random id for this browser, your Synthetos account
  id, when it was created and last used, and a short label such as "Chrome on
  macOS". We do not store your full browser details. [GAP G2]
- **Sign-in attempt limits.** To slow down abuse we count sign-in attempts
  per network address for ten minutes. We store a keyed hash of the address,
  never the address itself.
- **Your library and projects, if you choose to sync them.** Tools, materials,
  machines, setup answers, projects and the files in them. Each change is
  recorded with your GitHub username, and earlier versions are kept so that a
  change can be undone. Each account has 1 GB of storage. [GAP G3]
- **Your GitHub profile picture**, fetched from GitHub through our server and
  cached for up to one day.

We do not receive your email address from the account service. The site's
servers write no logs of what you do. [GAP G1]

[PROMISE P4] Your synced library, projects and files are used only to provide
them back to you. We do not sell them, share them, or use them for anything
else.

**Backups.** The sign-in database, the library database and synced files are
backed up every day. Database backups are kept for 30 days. Copies of synced
files, and cold copies held offline, are currently kept with no expiry. [GAP G4]

**Your Synthetos account** itself (your GitHub identity and what the account
service keeps) is covered by the Synthetos account's own privacy notice. [GAP G5]

#### Deleting your data

[GAP G3] [GAP G4] *(No sentence yet: the code has no way to delete an account,
a device record or a synced library. See G3.)*

#### Contact

[PROMISE P5] Questions about this page: *(contact address to be chosen by the
owner)*. We will answer within *(period to be chosen by the owner)*.

---

## Promises to approve

| Id | Sentence (short) | What it commits to | Holds today? |
|---|---|---|---|
| P1 | Update this page before sign-in/storage opens to the public | A process step before every public opening | Nothing enforces it. The go-live checklist already lists "the published privacy text" (go-live-staging.md §7) |
| P2 | Acknowledgements, settings and firmware backups never uploaded | A permanent design limit | Yes: no upload path exists. SAFETY §8 item 24 already forbids uploading acknowledgements |
| P3 | No analytics, advertising or tracking scripts | A permanent product limit | Yes: CSP is `'self'` only (`workers/run/src/headers.ts:25-30`, `apps/web/public/_headers:4`) |
| P4 | Synced data used only to serve it back; not sold or shared | A use limit with legal weight | No code uses it otherwise. Needs the D25 legal review |
| P5 | A contact address and a response time | An operational commitment | Owner to choose both |

## Gaps to decide before publishing

| Id | Gap | Why it blocks a plain statement |
|---|---|---|
| G1 | Cloudflare's own request logs and analytics | The run Workers have no logging, observability or logpush (no `console.*`; neither wrangler config has them). Cloudflare's platform logs and dashboard analytics are account settings this repository cannot show. The backup Worker does log, but only database names and counts (`workers/backup/src/scheduled.ts:22`) |
| G2 | Device records are never deleted | Bound `devices` rows have no delete path. Only unbound rows are pruned (`workers/run/src/authStore.ts:74,119`) |
| G3 | No deletion of account data | There is no account deletion in run. A record "delete" only sets `archived_at` (`workers/run-data/src/store.ts:56`). Revisions and the change log are append-only by trigger (`workers/run-data/migrations/0001*`). Synced files can be deleted (`workers/run-data/src/files.ts:115-121`) |
| G4 | Backup retention | Production `files/` backups have no expiry, and the offline copies are kept indefinitely (`docs/ops/database-backups.md:105-110`). D1 Time Travel keeps 30 days |
| G5 | The account service's own privacy notice | accounts.synthetos.com is a separate repository. What it stores was not checked here, and this draft assumes a notice for it exists or will exist |

## Evidence

| Fact in the draft | Source |
|---|---|
| Sign-in and storage are off in production | `workers/run/wrangler.jsonc:57-60` (placeholder id); `tools/gates/src/deploy/wranglerConfig.ts:308-316`; `RELEASES.md:27` |
| No cookies without sign-in | Only `workers/run/src/authLogin.ts`, `authCallback.ts` and `authLogout.ts` set cookies, and `/auth/*` is a 404 while sign-in is off (`SAFETY.md:545`, "As built 2026-11-09"). The web app never writes `document.cookie` |
| Browser storage keys | `apps/web/src/workspace/storage.ts:14,137-139`; `apps/web/src/live/deviceSafety.ts:24`; `apps/web/src/firmware/store.ts:94-109`; `apps/web/src/terminal/history.ts:12`; `apps/web/src/theme/theme.ts:15` |
| What sync uploads | `apps/web/src/workspace/cloud/libraryRecords.ts:10`; `apps/web/src/workspace/cloud/setupSync.ts:41`; `apps/web/src/workspace/cloud/mount.ts:28` |
| Server-side GitHub fetches | `workers/run/src/githubReleases.ts:3`; `workers/run/src/firmwareProxy.ts:57`; `workers/run/src/avatarRoute.ts:11,57,112` |
| Cookies: attributes and lifetimes | `workers/run/src/authCookies.ts:14-50` (Secure, HttpOnly, SameSite=Lax, 600 s pre-auth; no Max-Age on a shared computer) |
| Device record and label | `workers/run/migrations/0001_run_auth.sql:20-26`; `workers/run/src/authCallback.ts:36-42` |
| Rate limiting by keyed IP hash | `workers/run/migrations/0001_run_auth.sql:30-34`; `workers/run/src/authLogin.ts:66-67` |
| Synced data, actor label and quota | `workers/run-data/migrations/0001-0004`; `workers/run/src/accountGate.ts:56`; `packages/contracts/src/records.ts:2` |
| No email received | `workers/run/src/authConfig.ts:21-31` (session view has no email field) |
| Backups | `workers/backup/wrangler.production.json:14`; `docs/ops/database-backups.md:105-110` |
