/**
 * Proving that somebody owns the address they signed up with.
 *
 * `auth.tsx` creates every account with `email_confirm: true` and a comment
 * saying why: "Auto-confirm since email server not configured". So today an
 * address is asserted and never checked — anybody can register as
 * somebody@else.com and be confirmed on the spot.
 *
 * THAT IS NOT AN ABSTRACT PROBLEM, and finding it stopped a worse change.
 *
 * `confirm-anonymous` in `trash-estimator.tsx` deliberately refuses to write a
 * stranger's typed address into `customerEmail`, because "an unverified address
 * would let anybody claim somebody else's estimate". I was about to link
 * anonymous estimates to accounts by matching that address at signup — which
 * would have been exactly the hole that refusal exists to prevent, since signup
 * verifies nothing. One check in `auth.tsx` was the difference.
 *
 * The comment's premise has also expired: there IS a mail sender now.
 * `sendCompanyEmail` goes out through Resend and carries quotes, QR codes and
 * staff alerts. So this can be done properly.
 *
 * WHAT THIS DOES NOT DO: BLOCK SIGN-IN.
 *
 * The account stays usable the moment it is made. Gating sign-in on a clicked
 * link would turn every signup into a support call the first time an email
 * lands in spam, and the thing being protected is not access to an empty
 * account — it is the right to be TREATED AS that address: claiming an
 * estimate, receiving somebody's quote. So verification is a flag that
 * privileges are gated on, not a door.
 *
 * Pure. The token, the record and the rules live here with tests on them; the
 * routes and the sending live in `auth.tsx`.
 */

import { mintShareToken, hashToken } from './shareToken.ts';

/**
 * Long enough to survive a night in a spam folder, short enough that a
 * forwarded email stops working.
 */
export const VERIFY_LINK_HOURS = 48;

/** Where a pending verification is filed. By HASH — the token is never stored. */
export function verifyTokenKey(hash: string): string {
  return `email_verify:${hash}`;
}

/** Where the answer lives, once given. */
export function verifiedKey(email: string): string {
  return `email_verified:${String(email || '').trim().toLowerCase()}`;
}

export interface VerificationRecord {
  /** The address being proved. Lowercased, because that is how it is matched. */
  email: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
  /** Set when used. A link is good once. */
  usedAt?: string;
}

export interface VerifiedRecord {
  email: string;
  userId: string;
  verifiedAt: string;
}

/** A fresh verification link, and the record to file under its hash. */
export async function mintVerification(
  email: string,
  userId: string,
  now: Date,
): Promise<{ token: string; hash: string; record: VerificationRecord }> {
  const { token, hash } = await mintShareToken();
  const expires = new Date(now.getTime() + VERIFY_LINK_HOURS * 60 * 60 * 1000);
  return {
    token,
    hash,
    record: {
      email: String(email || '').trim().toLowerCase(),
      userId: String(userId || ''),
      createdAt: now.toISOString(),
      expiresAt: expires.toISOString(),
    },
  };
}

/**
 * Can this link still be used?
 *
 * Fails closed on anything it cannot read, which is the only safe direction:
 * a record with an unparseable expiry is dead rather than immortal — the same
 * rule `shareTokenUsable` states for the same reason.
 *
 * SINGLE USE. A verification link is forwarded, logged by mail scanners and
 * left in an inbox for years; letting it work twice means a second party can
 * re-verify an address long after the fact.
 */
export function verificationUsable(
  record: VerificationRecord | null | undefined,
  nowMs: number,
): boolean {
  if (!record?.email) return false;
  if (record.usedAt) return false;
  const expiry = Date.parse(String(record.expiresAt || ''));
  if (!Number.isFinite(expiry)) return false;
  return nowMs < expiry;
}

/** True when this address has been proved by the person holding it. */
export function isVerified(record: VerifiedRecord | null | undefined, email: string): boolean {
  const want = String(email || '').trim().toLowerCase();
  if (!want) return false;
  if (!record?.verifiedAt) return false;
  /*
   * The address on the record must be the one being asked about. A verified
   * record fetched under one key and tested against another address is how a
   * single verification would vouch for every account.
   */
  return String(record.email || '').trim().toLowerCase() === want;
}

/** The link to put in the email. */
export function verifyUrl(appUrl: string, token: string): string {
  const base = String(appUrl || '').replace(/\/+$/, '');
  return `${base}/verify-email?token=${encodeURIComponent(token)}`;
}

/**
 * The email itself.
 *
 * Says what it is for and what happens if it is ignored, because an
 * unexplained "confirm your email" from a company you used once is
 * indistinguishable from phishing — and this one is sent by a company whose
 * whole pitch is turning up when it said it would.
 */
export function verifyEmailHtml(url: string, hours = VERIFY_LINK_HOURS): string {
  const safeUrl = String(url || '').replace(/"/g, '&quot;');
  return `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:560px;color:#222">
  <p>Thanks for creating an account with Black Phoenix.</p>
  <p>Confirming your email address lets us put your estimates and quotes in your
  portal, and makes sure a price meant for you reaches you and nobody else.</p>
  <p style="margin:24px 0">
    <a href="${safeUrl}" style="background:#ea580c;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:700">Confirm my email</a>
  </p>
  <p style="font-size:13px;color:#555">The link works for ${hours} hours and once only.
  You can keep using your account either way — confirming just connects it to
  this address.</p>
  <p style="font-size:13px;color:#555">If you did not create this account, ignore
  this email and nothing will happen.</p>
</div>`;
}

export const VERIFY_EMAIL_SUBJECT = 'Confirm your email — Black Phoenix';

/** Re-exported so a caller needs one import for the whole flow. */
export { hashToken };
