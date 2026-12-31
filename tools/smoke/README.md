# Signed-out staging smoke check

Run from the repository root with the project's Node version. The script uses built-in fetch and imports Run's header contract from the checkout. It needs no credentials or installed dependencies.

## Local verification

Start both Workers separately in local Wrangler. Run needs built web assets and RUN_ENV set to staging. Accounts needs a working local fixture with sign-in enabled, an HTTPS origin matching its local upstream, a local identity binding and a disposable test signing key. Use the actual loopback ports.

```sh
node --test tools/smoke/staging.test.mjs
node tools/smoke/staging.mjs http://127.0.0.1:17666 http://127.0.0.1:17667
```

Both local origins are required. Use HTTP with an explicit port on localhost, 127.0.0.1 or [::1]. Local Run can report signIn false with no account bindings.

## Staging

When ready to check staging, pass the Run staging origin. Its paired origin is https://staging.accounts.synthetos.com. The checker rejects production, mixed local and remote targets, credentials, paths and query strings.

```sh
node tools/smoke/staging.mjs https://staging.run.synthetos.com
```

The checker sends only GET requests. It never follows redirects, submits forms, stores cookies or logs response bodies. Each request has a ten-second timeout.

| Target | Expected result |
| --- | --- |
| Run / | 200 HTML, Vary includes Cookie, hashed script under /assets/ |
| Run /api/health | 200 JSON with healthy staging service and version |
| Run /api/session | 200 JSON, null account and sign-in offered on staging |
| Run /.well-known/apple-app-site-association | Staging host only. 200 JSON with the staging iPhone webcredentials entry and an app link limited to /p/, without a redirect. |
| Run script | 200 nonempty JavaScript, public and immutable for one year |
| Accounts / | 303 to /login |
| Accounts /login | 200 HTML with local login form |
| Accounts /jwks | 200 JSON with distinct public ES256 key IDs |

All responses except the script must have Cache-Control set to no-store. Security checks compare the exact policy strings, including CSP, permissions, HSTS, framing, isolation, referrer and MIME protections. A formatting change can trigger a mismatch. JWKS checks cover public key shape only. No sign-in or token verification occurs.

Exit codes are 0 for success, 1 for a failed check and 2 for invalid arguments. If the home page has no usable script link, the asset request is skipped and the check fails.
