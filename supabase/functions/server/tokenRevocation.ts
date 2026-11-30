/**
 * Invalidating every token a user holds, the moment their security state changes.
 *
 * Eric, 2026-11-30: "add tcken revication create a list or per user token so it
 * invalidates all exsisting tokens when the user security state changes".
 *
 * WHY A LIST OF TOKENS IS THE WRONG SHAPE, AND WHAT IS USED INSTEAD
 *
 * A denylist of individual tokens has to be written on every revocation, read
 * on every request, and swept when entries expire — and it answers the wrong
 * question. What a security change means is "nothing issued before now counts
 * any more", which is ONE timestamp per user rather than a growing list.
 *
 * So each user carries a CUTOFF. Every access token says when it was issued
 * (`iat`, a standard JWT claim), and a token issued before the cutoff is
 * refused however much validity it has left. One field, no sweeping, and it
 * revokes tokens that were minted on devices this server has never seen.
 *
 * WHY REVOKING THE SESSION IS NOT ENOUGH ON ITS OWN
 *
 * Supabase refresh tokens already rotate — measured in production, 1,245
 * revoked tokens each carrying the parent they replaced — and revoking a
 * session stops it RENEWING. It does nothing about the access token already in
 * that browser, which is a signed, stateless bearer credential that stays
 * valid until it expires. With the default hour-long expiry, a deactivated
 * employee keeps full access for up to an hour. That gap is what this closes.
 *
 * WHERE THE CUTOFF LIVES, AND WHY IT COSTS NOTHING TO CHECK
 *
 * In the user's `app_metadata`, which is writable only with the service-role
 * key — never by the browser, the rule `trustedRole.ts` exists to enforce. And
 * every guard on this server already calls `getUser(token)`, which returns the
 * user's CURRENT metadata from the auth server. So the cutoff arrives on a
 * round trip that was happening anyway: no extra read, no cache to go stale,
 * and a revocation takes effect on the very next request.
 *
 * Storing it in a kv record instead would have added a read to all ~1,600
 * routes, and a per-request cost is how a security check ends up being skipped
 * "just on the hot path".
 *
 * Pure: no Deno, no network, no kv. The route does the writing.
 */

/** Where the cutoff is kept on the user record. */
export const CUTOFF_FIELD = 'tokensValidFrom';

/** Why somebody's tokens were revoked. Recorded, not guessed at later. */
export type RevocationReason =
  | 'password-changed'
  | 'role-changed'
  | 'deactivated'
  | 'email-changed'
  | 'signed-out-everywhere'
  | 'suspected-compromise'
  | 'admin-action';

export interface Revocation {
  /** ISO, and the thing every token is measured against. */
  at: string;
  reason: RevocationReason;
  /** Who did it — an email, or the system for an automatic revocation. */
  by: string;
}

/**
 * The `iat` claim of an access token, in seconds.
 *
 * NOT VERIFIED HERE, and that is deliberate rather than lax: the only caller is
 * code that has already handed this token to `getUser`, which rejects a bad
 * signature. Verifying it twice would mean a second copy of the key handling in
 * a file that has no business holding keys. What this does is READ a claim out
 * of a token the auth server has already vouched for.
 *
 * Returns null for anything it cannot read, and the caller treats null as "no
 * issue time" — see `tokenIsStale`, which fails CLOSED on it.
 */
export function iatOf(jwt: unknown): number | null {
  const raw = String(jwt || '').trim();
  if (!raw) return null;
  const parts = raw.split('.');
  if (parts.length !== 3) return null;
  try {
    /* base64url → base64, and pad. `atob` rejects the url alphabet. */
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded));
    const iat = Number(payload?.iat);
    return Number.isFinite(iat) && iat > 0 ? iat : null;
  } catch {
    return null;
  }
}

/**
 * The cutoff on a user, in seconds, or null when they have never had one.
 *
 * CEILED, not floored, and this is the subtle part.
 *
 * `iat` has one-second resolution; the cutoff is written with milliseconds. A
 * cutoff of 12:00:00.500 against a token issued at 12:00:00.200 — genuinely
 * before it — both floor to 12:00:00, so a floored comparison would let that
 * token through. Ceiling the cutoff to 12:00:01 refuses it.
 *
 * The cost is refusing a token minted in the same second as the revocation but
 * fractionally after it. That is the safe direction to be wrong in: the holder
 * signs in again, where the alternative is honouring a credential somebody
 * revoked.
 */
export function cutoffSecondsOf(user: any): number | null {
  const raw = user?.app_metadata?.[CUTOFF_FIELD];
  if (raw === null || raw === undefined || raw === '') return null;
  const ms = typeof raw === 'number' ? raw : Date.parse(String(raw));
  if (!Number.isFinite(ms)) return null;
  return Math.ceil(ms / 1000);
}

/**
 * Should this token be refused because the user's tokens were revoked?
 *
 * FAILS CLOSED on a token whose `iat` cannot be read, but only when a cutoff
 * exists. A user who has never revoked anything is unaffected by an
 * unreadable claim — that would lock out every account over a parsing quirk —
 * while a user who HAS revoked gets the strict answer, because for them an
 * unreadable issue time is indistinguishable from an old one.
 */
export function tokenIsStale(jwt: unknown, user: any): boolean {
  const cutoff = cutoffSecondsOf(user);
  if (cutoff === null) return false;

  const iat = iatOf(jwt);
  if (iat === null) return true;

  return iat < cutoff;
}

/**
 * The metadata patch that revokes everything this user holds.
 *
 * Merged into `app_metadata` by the caller, which must not drop the role: the
 * admin API replaces the bag it is given, so a patch applied carelessly is how
 * somebody loses their permissions while being signed out.
 */
export function revocationPatch(reason: RevocationReason, by: string, now: Date): {
  [CUTOFF_FIELD]: string;
  tokenRevocation: Revocation;
} {
  const at = now.toISOString();
  return {
    [CUTOFF_FIELD]: at,
    tokenRevocation: { at, reason, by: String(by || 'system') },
  };
}

/** Does this change to a user's state mean their tokens should be dropped? */
export function reasonForChange(change: {
  passwordChanged?: boolean;
  roleChanged?: boolean;
  deactivated?: boolean;
  emailChanged?: boolean;
}): RevocationReason | null {
  /*
   * Ordered by severity, because one action can be several things at once and
   * the recorded reason should be the most serious of them.
   */
  if (change.deactivated) return 'deactivated';
  if (change.passwordChanged) return 'password-changed';
  if (change.emailChanged) return 'email-changed';
  if (change.roleChanged) return 'role-changed';
  return null;
}

/** What to tell somebody whose token was refused for this reason. */
export function messageFor(reason: RevocationReason | undefined | null): string {
  switch (reason) {
    case 'password-changed':
      return 'Your password changed, so you have been signed out everywhere. Sign in again.';
    case 'deactivated':
      return 'This account has been switched off.';
    case 'role-changed':
      return 'Your access level changed, so you have been signed out. Sign in again to pick it up.';
    case 'email-changed':
      return 'Your email address changed, so you have been signed out everywhere. Sign in again.';
    case 'signed-out-everywhere':
      return 'You signed out of all devices. Sign in again.';
    case 'suspected-compromise':
      return 'This session was ended for security. Sign in again, and change your password.';
    default:
      /* Never "your token is stale". The person reading it did nothing wrong
         and needs to know what to do, not what the server calls it. */
      return 'You have been signed out. Sign in again.';
  }
}
