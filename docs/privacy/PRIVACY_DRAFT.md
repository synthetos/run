# Privacy

Draft — not yet approved

## Signing in

Run sends you to accounts.synthetos.com to sign in with GitHub. Synthetos Accounts saves your GitHub ID, login and display name. It also saves your avatar link when available.

Accounts records which app you used, when you signed in and when you last used the session. It also saves a browser and operating system summary and your country when available. Run links a device ID and a label such as “Chrome on macOS” to your account.

Both services use a keyed hash of your IP address to limit sign-in attempts. Accounts keeps security events such as session creation for at least 365 days. Older entries may remain longer.

## In your browser

Run can save machine profiles, tools, materials, projects and their files in this browser. It also keeps your theme, safety acknowledgements, terminal history and firmware settings backups here.

The browser connects directly to your board over Web Serial. When you run a job, the browser sends G-code to the board without routing it through Synthetos servers.

## In your account

The app at run.synthetos.com does not automatically sync your library or projects. Signing in alone does not back up your work.

On the staging site and in local development, sync can save machine profiles, setup choices, tools, materials, projects and files in your account. Project files can include G-code and images. Saving a file this way is separate from sending commands to the board.

## Sharing a report

Review the selected items before opening a GitHub issue. Run can select recent serial messages and a G-code excerpt by default. Opening the prefilled issue sends the title and report text to GitHub, even if you never post it.

## Sign-in cookies

Each service sets its own cookies. Your browser sends them over HTTPS. Page scripts cannot read them.

__Host-run_oauth ties the sign-in attempt to this browser for up to 10 minutes.

__Host-run_sid keeps you signed in to Run for up to 7 days. The session expires after 12 hours of inactivity. In shared computer mode, the cookie lasts for the browser session and the idle limit is 1 hour.

__Host-acct_oauth tracks GitHub sign-in. __Host-acct_authorize remembers which app requested sign-in. __Host-acct_manage tracks account verification or linking. Each lasts up to 10 minutes.

__Host-acct_sid keeps you signed in to Accounts for up to 30 days. The session expires after 14 days of inactivity.

## Export and deletion

You cannot yet export or delete your whole account from the account page. Removing a synced record archives it. Earlier versions and backup copies can remain.

---

## Review notes for the owner

Only the text above the divider appears on the page. Hold publication for owner approval and D25 review (docs/ops/owner-decisions.md:547–558).

Evidence uses Run 9193d596 and Accounts c30fbf2. Web paths below start at apps/web/src/ in Run. Auth paths start at workers/run/src/ in Run. Accounts worker paths start at workers/accounts/src/ in Accounts. Other paths start at the named repository root. The public /privacy/ build identified itself as cc7832b5ce8a during review. Its sync mount matches this checkout. This review did not inspect live databases or authenticate.

### Evidence by paragraph

- Sign-in and profile. Auth authConfig.ts:59 and authLogin.ts:34–36,89 route through Accounts. Accounts worker sign-in.ts:47–59,93–102 handles GitHub. Accounts packages/idp/src/index.ts:80–97 and worker store.ts:77–86 map and save ID, login, name (fallback to login) and optional avatar URL.
- Session details. Accounts worker account.ts:13–18, store.ts:88–94,109 and oidc-store.ts:85–90,107 record app, timestamps, device summary and optional country. Auth authCallback.ts:36–42,123–140 creates and binds the Run device. See Run workers/run/migrations/0001_run_auth.sql:20–26.
- Rate limits and audit. Auth authLogin.ts:66–69 and Accounts worker sign-in.ts:66–68 hash the address. Accounts worker store.ts:93–94 and oidc-store.ts:89–90 record session creation. Accounts migrations/0003_retention.sql:1–9 protects the first 365 days. Accounts README.md:192–194 and docs/ACCOUNT_MANAGEMENT.md:82 describe pruning. This is a minimum. The separate role log has its own protections in Accounts migrations/0008_roles.sql:9–26.
- Browser data. Web workspace/storage.ts:2–4,49–53,129–139,199–206, workspace/cloud/libraryRecords.ts:10–17 and projects/browserStore.ts:27–40 cover local library keys and project storage, including memory fallback. See also Web projects/store.ts:198–214, theme/theme.ts:14–15,29–32, live/deviceSafety.ts:4–13, terminal/history.ts:1–17 and firmware/store.ts:5–16.
- Board traffic. Web machine-worker/transport.ts:9–24,42 and Run packages/machine/src/webSerialTransport.ts:348–353 use the browser port directly. This describes the transport only. File sync and reports can send copies elsewhere.
- Production boundary. Web entries/workspace.ts:126 and workspace/cloud/mount.ts:10–30 restrict automatic sync to staging and loopback with an account. Web workspace/cloud/librarySync.ts:30–34 covers existing data. Run workers/run/wrangler.jsonc:56–60,69–78 and Auth dataRoute.ts:21–22, accountGate.ts:45–56 show storage APIs still exist.
- Sync contents. Web workspace/cloud/libraryRecords.ts:10–17, workspace/cloud/setupSync.ts:32–41, workspace/cloud/projectSync.ts:54–65, workspace/cloud/projectFiles.ts:30–45 and projects/store.ts:198–214 cover records and file contents.
- Reports. Web report/items.ts:124–157,174–177 and report/ReportDialog.ts:77–93,177–178,324 show defaults and the outgoing link. Web report/compose.ts:112–147 and report/targets.ts:45–58 put the title and fitting report text in the GitHub URL. The forum uses the clipboard.
- Cookie attributes. Auth authCookies.ts:14–17,33–49 and Accounts packages/auth-core/src/cookies.ts:22–29 set host-only, Secure, HttpOnly, SameSite=Lax cookies.
- Run cookies. Auth authLogin.ts:5–6,89 and authCookies.ts:14–17,33–49 set the browser nonce and session lifetime. Accounts worker oidc-store.ts:18–19,85–88,107 sets idle and absolute limits including shared mode.
- Accounts cookies. Accounts worker sign-in.ts:8–9,59,75,93–102 covers GitHub and the session. See oidc.ts:10,170,185 for app authorization, account.ts:9,37,99 for verification and linking, and store.ts:24–25,92,109 for session expiry.
- Export and deletion. Accounts worker account.ts:83–84,121–123 disables both actions. The separate request flow in entrypoints.ts:13 and oidc-store.ts:130–143 queues work. It does not demonstrate completed erasure. Run workers/run-data/src/store.ts:11–13,56 archives records and keeps revision references. Run docs/ops/database-backups.md:105–110 describes saved copies.

### Open questions before approval

- P1. Who approves this notice and updates it before public access or a production sync change? When will production sync start?
- P2. Should the local-only commitment cover acknowledgements and backups? How should it distinguish settings and command excerpts users can include in reports?
- P3 and G1. What request logs and analytics does Cloudflare retain, for how long, and who can see them? Can the owner promise no future tracking or advertising?
- P4. Can the owner commit to using synced content only to provide sync, with no sale or other sharing? Confirm the scope for service providers.
- P5. Which address should receive privacy requests, and what response time can the team meet?
- G2. When will linked device records, expired sessions and audit entries be removed? Auth authStore.ts:74,105–119 only shows cleanup of unbound devices. Confirm the audit pruning schedule and role log policy.
- G3. How can someone request export or erasure today? What happens to archived records, revisions and files, and when are deletion jobs complete?
- G4. Confirm live backup rules and removal dates. Run docs/ops/database-backups.md:105–110 describes 30 days for production SQL archives, no automatic expiry for production file backups and indefinite offline retention.
- G5. Will Accounts publish a separate notice? Confirm which service covers GitHub, account management and other connected apps, and verify the deployed Accounts version and any additional provider cookies.
