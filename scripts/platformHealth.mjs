/**
 * Is Supabase Auth answering?
 *
 * WHY THIS EXISTS
 *
 * On 2026-12-01 Supabase posted an incident: *"Auth Service Not Starting
 * Correctly after Restore Operations"*. Nothing here was affected — this
 * project had not been restored, and GoTrue answered 200 throughout — but it
 * named a failure this repository has no way of recognising.
 *
 * Every screen in the app carries a session token on every call. When Auth is
 * down, nobody can sign in, the server's own wall answers "Sign in required."
 * to everything behind it, and the app renders empty boards and permission
 * errors. That is indistinguishable, from the browser, from a release that
 * broke authorisation — and the last thing anybody should be doing during a
 * platform outage is bisecting their own commits.
 *
 * So the smoke sweep says which it is, in one line.
 *
 * IT REPORTS, IT NEVER FAILS THE RUN
 *
 * `precommit.mjs` gates commits on smoke. A platform outage is not a reason to
 * refuse a commit, and being unable to reach the internet certainly is not —
 * this check has to work on a train. It prints and returns; the exit code is
 * still decided by whether pages rendered.
 *
 * WHY THE VERDICT IS A PURE FUNCTION
 *
 * The same reason as `smokeServerIdentity.mjs`: this is a check that only
 * matters on the rare day it fires, which is to say never on the runs that
 * would notice it had rotted. `tests/platformHealth.test.ts` exercises every
 * answer on every run of the suite.
 */

/** Where the project ref is written. Read as text — it is a .tsx file. */
export function projectRefFrom(source) {
  const m = String(source || '').match(/projectId\s*=\s*["']([a-z0-9]{10,})["']/);
  return m ? m[1] : '';
}

/**
 * The publishable key, which the health endpoint requires.
 *
 * Without it the gateway answers 401 before GoTrue is reached, and a reachable
 * project reads as "refusing" — which is what the first version of this check
 * reported. It is the anon key, published in the browser bundle, so reading it
 * here adds no exposure.
 */
export function anonKeyFrom(source) {
  const m = String(source || '').match(/publicAnonKey\s*=\s*["']([^"']{20,})["']/);
  return m ? m[1] : '';
}

/**
 * What a response from `/auth/v1/health` means.
 *
 *   'up'          — GoTrue said so itself.
 *   'down'        — it answered, and it is not well. 5xx is the restore case.
 *   'refusing'    — reachable but not serving health: 4xx, a gateway, a WAF.
 *   'unreachable' — no answer at all. Offline counts, and must not look like
 *                   an outage, so the line says both.
 *   'unexpected'  — a 200 from something that is not GoTrue, which is a proxy
 *                   or a captive portal answering on its behalf.
 */
export function authVerdict({ status, body } = {}) {
  const code = Number(status) || 0;
  const text = String(body || '');
  if (!code) return 'unreachable';
  if (code >= 500) return 'down';
  if (code >= 400) return 'refusing';
  if (code >= 200 && code < 300) return /gotrue/i.test(text) ? 'up' : 'unexpected';
  return 'unexpected';
}

/** The version GoTrue reports, when it reports one. */
export function authVersion(body) {
  const m = String(body || '').match(/"version"\s*:\s*"([^"]{1,32})"/);
  return m ? m[1] : '';
}

/**
 * The line printed under the smoke result.
 *
 * Each one says what it means for the person reading it, because "auth: down"
 * on its own invites exactly the wrong next move — looking at the diff.
 */
export function authLine(verdict, { version = '', ref = '' } = {}) {
  const where = ref ? ` (${ref})` : '';
  switch (verdict) {
    case 'up':
      return `  auth — Supabase Auth answering${version ? ` (GoTrue ${version})` : ''}${where}.`;
    case 'down':
      return '  auth — SUPABASE AUTH IS NOT HEALTHY. Sign-in will fail everywhere and every\n'
        + '         screen will look broken or empty. This is the platform, not your change —\n'
        + '         check status.supabase.com before touching the code.';
    case 'refusing':
      return '  auth — Supabase Auth is reachable but not answering its health check.\n'
        + '         Treat a wave of "Sign in required." as the platform until this clears.';
    case 'unreachable':
      return '  auth — no answer from Supabase Auth. Expected if this machine is offline;\n'
        + '         otherwise sign-in is down and nothing in the app will work.';
    default:
      return '  auth — something other than GoTrue answered the health check (a proxy, or a\n'
        + '         captive portal). The result above still stands; sign-in is unverified.';
  }
}

/**
 * Ask, with a short deadline.
 *
 * Six seconds: long enough for a cold edge, short enough that nobody notices
 * it on the end of a sweep that takes minutes. Any throw is an answer too —
 * DNS failure, no route, an aborted deadline — and all of them land as
 * 'unreachable' rather than stopping the run.
 */
export async function checkAuth({ ref, key = '', fetchImpl = fetch, timeoutMs = 6000 } = {}) {
  if (!ref) return { verdict: 'unreachable', version: '', ref: '' };
  const url = `https://${ref}.supabase.co/auth/v1/health`;
  const control = new AbortController();
  const timer = setTimeout(() => control.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      signal: control.signal,
      /* The gateway refuses an unkeyed request before GoTrue sees it. */
      headers: key ? { apikey: key } : {},
    });
    const body = await res.text().catch(() => '');
    return { verdict: authVerdict({ status: res.status, body }), version: authVersion(body), ref };
  } catch {
    return { verdict: 'unreachable', version: '', ref };
  } finally {
    clearTimeout(timer);
  }
}
