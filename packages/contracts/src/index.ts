/**
 * @synthetos/contracts
 *
 * API types and valibot schemas shared by the web app and the run Worker. Depends only on valibot.
 *
 * Runtime dependencies are limited to `valibot` (RUN_PLAN §5.3).
 */

/** Package version. Kept equal to package.json `version` by the smoke test. */
export const VERSION = '0.0.0';

/**
 * `GET /api/identity` (ROADMAP P1-05, RUN_PLAN §2.2). Who the run Worker
 * verified the caller to be, for the D1 sign-in gate in the web app's UI
 * layer: the run session (accounts.synthetos.com, A1-06/A1-07) where sign-in
 * is on. Never consulted by the machine path.
 */
export type IdentityProvider = 'run-session';

export interface IdentityBody {
  /**
   * `subject` is the stable key (the accounts `sub` for a run session). `display` is for "Signed in as …" only
   * (the GitHub login for a run session; display-only, never used to decide anything).
   */
  readonly identity: { readonly provider: IdentityProvider; readonly subject: string; readonly display?: string; readonly canConnect?: boolean } | null;
  /** Why there is no identity, for the refusal text (absent when there is one). */
  readonly reason?: 'not-signed-in' | 'not-available-here' | 'connect-not-allowed';
  /**
   * A1-07: true when this host offers sign-in with a Synthetos account (`/auth/login`). Who may sign in is decided
   * by accounts (D37), so true does not mean this visitor will be admitted.
   */
  readonly signIn?: boolean;
}

/**
 * `GET /api/session` (A1-06, A1-07): the page's account panel. Always 200, so a signed-out visitor's page load logs
 * no error. `account` is the run session's account or null; `display` is display-only ("@login"). `signIn` says
 * whether this host offers sign-in; accounts decides who is admitted (D37). Not the D1 gate: that asks
 * `/api/identity` at every gated request.
 */
export interface SessionBody {
  /** Present only for a staging tester while the pendant relay is enabled. */
  readonly pendant?: true;
  /** Staging PC session rooms only. Independent of the legacy pairing page. */
  readonly pendantV2?: true;
  /** A cookie was present but Accounts could not validate it. Grants no access. */
  readonly unavailable?: true;
  readonly account: { readonly subject: string; readonly display: string; readonly canConnect?: boolean } | null;
  readonly signIn: boolean;
}

export * from './records.ts';
export * from './files.ts';

// Published store listings only. Empty until the corresponding app is available.
export const pendantStores: Readonly<{apple:string;google:string}> = Object.freeze({
  apple: '',
  google: '',
});
