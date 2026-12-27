# Manual install check (ROADMAP P0-05, D38)

Playwright proves that Chrome parses the manifest without errors and reports
no installability errors (`tools/e2e/specs/install.e2e.ts`), and that nothing
on the page depends on `display-mode`. Chromium cannot emulate an installed
window, so the owner records this check by hand on desktop Chrome and Edge,
once per release candidate.

1. Use a clean desktop profile and leave the machine disconnected. Open
   `https://staging.run.synthetos.com/` and sign in with an invited account.
   Record the workspace footer version. The local Playwright server on port
   8790 is managed by the suite and may stop when the tests finish.
2. Use the browser's install action in the address bar or menu. Check that
   it offers Synthetos Run. Close the original tab so the installed window
   is the only Run client. Reopen the app if the workspace was locked.
3. Check the standalone window. Look for W1 in the safety bar and disabled
   Pause in the machine strip. Open “About the disconnected state” to read
   W7. Compare the footer version with the one recorded in step 1.
4. Close the window. Reopen from the dock or Start menu and repeat step 3.
5. Uninstall the staging app.

| Date | Browser and version | OS | Footer version | Steps 1–5 pass | By |
|---|---|---|---|---|---|
| | Chrome | | | | |
| | Edge | | | | |
