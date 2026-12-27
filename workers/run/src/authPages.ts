/**
 * The one page run's `/auth/*` routes show when a sign-in cannot go on (ROADMAP A1-06).
 *
 * Messages are Worker constants. A retry can reuse the validated destination and shared-computer choice from
 * a matched sign-in. Never echo the callback query, code, state, error description or cookie. Never cached.
 * The caller adds the security headers (index.ts), so the page runs under run's CSP with no script.
 */

import type { ConsumedSignIn } from './authStore.ts';

const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ESCAPES[c] as string);
}

// Forms are blocked by the page's CSP. A link starts a fresh GET without resubmitting the callback.
export function failedSignIn(saved: Pick<ConsumedSignIn, 'returnTo' | 'sharedComputer'> | null): Response {
  const query = new URLSearchParams();
  if (saved !== null && saved.returnTo !== '/') query.set('return_to', saved.returnTo);
  if (saved?.sharedComputer) query.set('shared', '1');
  const href = query.size === 0 ? '/auth/login' : `/auth/login?${query.toString()}`;
  return page(400, 'Sign-in did not complete.', {}, href);
}

export function authProblem(status: number, message: string, extra: Record<string, string> = {}): Response {
  return page(status, message, extra, null);
}

function page(status: number, message: string, extra: Record<string, string>, retry: string | null): Response {
  const style = retry === null ? '' : '<link rel="stylesheet" href="/sign-in.css">';
  const primary = retry === null ? '' : `<a class="retry" href="${escapeHtml(retry)}">Try again</a> `;
  const body = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Synthetos Run: sign-in</title>${style}<main><h1>Sign-in</h1><p>${escapeHtml(message)}</p><p>${primary}<a href="/">Back to Run</a></p></main></html>`;
  return new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...extra } });
}
