/**
 * What a failed sign-in is allowed to say.
 *
 * WHY THIS EXISTS — Josh, 2026-12-03
 *
 * Eric: "josh says he gets past the sign in and then the password is
 * incorrect." Josh's account had NO PASSWORD. It never had one, and
 * `last_sign_in_at` was null — he had never once got in. Supabase answers
 * `Invalid login credentials` for an account with no password, exactly as it
 * does for a wrong one, so the screen told him his password was incorrect.
 *
 * That is true and useless. There was no password he could have typed. He had
 * three unused, unexpired invitation links sitting in the KV store and a
 * "Forgot password?" button two inches away, and the message sent him back to
 * the password box to guess again.
 *
 * THAT BUTTON WAS DEAD ON THE PORTAL DOOR. On PortalAccess — the screen
 * invitees actually arrive at — it was rendered with no `onClick` at all and
 * did nothing when pressed. Found only because this message now tells people
 * to use it, and wired up in the same change. A message pointing at a dead
 * control is worse than the one it replaced.
 *
 * He was not alone: FOUR of eight invited accounts were in that exact state —
 * no password, never signed in — one of them since September.
 *
 * The reset flow already rescues them. `/auth/reset-password` deliberately
 * passes `email_confirm: true` for precisely these accounts (see the note
 * there). Nothing needed building. The screen just had to say so.
 *
 * THE RULE: NEVER CONFIRM WHETHER AN ACCOUNT EXISTS
 *
 * The obvious fix is to ask the server "does this address have a password?"
 * and say so. That hands anyone who can reach the login page a way to test
 * addresses one at a time and learn which belong to real accounts — on an app
 * whose users include this company's customers, employees and landlords.
 *
 * So the message is the SAME whether the address is unknown, has no password,
 * or has one that was mistyped. It names the invitation case as a possibility
 * rather than a fact, which helps the person who needs it and tells a prober
 * nothing it did not already know. `/auth/forgot-password` takes the same care
 * — it answers identically whether or not it found an account.
 */

/** A sign-in attempt can fail in these distinguishable ways. */
export type SignInFailure =
  | 'credentials'   // wrong password, no password, or no such account
  | 'unconfirmed'   // the address was never confirmed
  | 'rate-limited'  // too many attempts
  | 'offline'       // we never reached the server
  | 'unknown';

/**
 * Classify what came back. Matched on the message text because that is what
 * Supabase gives us — there is no stable code on these errors.
 */
export function signInFailureKind(error: unknown): SignInFailure {
  const msg = String(
    (error as any)?.message ?? (typeof error === 'string' ? error : ''),
  ).toLowerCase();

  if (!msg) return 'unknown';

  /*
   * Order matters. "Email not confirmed" is checked before the credential
   * patterns because a confirmation problem is a DIFFERENT dead end with a
   * different way out, and telling that person to reset their password sends
   * them round a loop that cannot end.
   */
  if (msg.includes('email not confirmed') || msg.includes('email_not_confirmed')) {
    return 'unconfirmed';
  }
  if (msg.includes('too many') || msg.includes('rate limit') || msg.includes('over_request_rate')) {
    return 'rate-limited';
  }
  if (
    msg.includes('invalid login credentials') ||
    msg.includes('invalid credentials') ||
    msg.includes('invalid_grant') ||
    /*
     * "User not found" is deliberately folded in with a wrong password. They
     * are different facts and the person signing in is not entitled to know
     * which one applies — see the note at the top of this file.
     */
    msg.includes('user not found') ||
    msg.includes('invalid_login')
  ) {
    return 'credentials';
  }
  if (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed')
  ) {
    return 'offline';
  }
  return 'unknown';
}

/**
 * The sentence to put on screen.
 *
 * The credentials case names the invitation, because that is the case the
 * screen has been silently failing. It stays a possibility ("if you were
 * invited"), never a statement about this address.
 */
export function signInMessage(error: unknown): string {
  switch (signInFailureKind(error)) {
    case 'credentials':
      return 'That email and password do not match. If you were invited and have '
        + 'not set a password yet, use “Forgot password?” below to create one.';
    case 'unconfirmed':
      return 'This address has not been confirmed yet. Use “Forgot password?” '
        + 'below — the link it sends confirms the address and sets your password '
        + 'in one step.';
    case 'rate-limited':
      return 'Too many attempts. Wait a few minutes and try again.';
    case 'offline':
      return 'We could not reach the server. Check your connection and try again.';
    default: {
      const msg = String((error as any)?.message || '').trim();
      return msg || 'Could not sign you in. Please try again.';
    }
  }
}
