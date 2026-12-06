/**
 * addOnGrantRules — who has been given which extra, and which gifts still
 * stand.
 *
 * The pure half of granting an add-on. The storage and authority half is
 * `addOnGrants.tsx`; this is the arithmetic, in a `.ts` file so the test runner
 * can load it — the same split `discounts.ts` and `discount-grants.tsx`
 * already use, and for the same reason.
 *
 * WHY THE LIVE SET IS DERIVED AND NEVER PATCHED
 *
 * Two things have to agree: the audit records, which are the history and are
 * never deleted, and `feature_grant.grantedAddOnIds`, which is what
 * `holdsAddOn` reads on every access question — fast, offline, one read.
 *
 * Keeping both by hand means appending on a grant and splicing on a revoke,
 * and the first time an append succeeds and a splice does not, somebody keeps
 * an extra that was taken away, or loses one nobody revoked. That failure is
 * invisible until a customer is standing in it.
 *
 * So the field is a PROJECTION: every write recomputes it from the records with
 * `liveGrantedAddOnIds` and stores the whole set. A projection cannot drift
 * from the thing it is projected from, because it is never edited — only
 * replaced. This repository has already paid for the other approach, where
 * three copies of a quote each dropped a different field.
 */

export interface AddOnGrantRecord {
  id: string;
  /** Lower-cased account address the gift is aimed at. */
  email: string;
  addOnId: string;
  /** Recorded so a list can say which plan the account was on at the time. */
  portalType?: string;
  reason: string;
  grantedBy: string;
  grantedAt: string;
  /** Absent means it stands until somebody takes it away. */
  expiresAt?: string;
  revokedAt?: string;
  revokedBy?: string;
}

const str = (v: unknown): string => String(v ?? '').trim();

/** A date we can actually compare, or null — never a silently-true comparison. */
function when(value: unknown): Date | null {
  const raw = str(value);
  if (!raw) return null;
  const at = new Date(raw);
  return Number.isNaN(at.getTime()) ? null : at;
}

/**
 * Does this gift still stand?
 *
 * Revoked is final. An expiry that has passed is over. An UNREADABLE expiry
 * counts as expired rather than as absent, which is the cautious direction: a
 * corrupted date must not quietly turn a month's trial of an extra into a
 * permanent one. Absent is different from unreadable and means lifetime, which
 * is the normal case for something an administrator hands out.
 */
export function grantStands(
  record: AddOnGrantRecord | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!record) return false;
  if (!str(record.email) || !str(record.addOnId)) return false;
  if (str(record.revokedAt)) return false;

  const raw = str(record.expiresAt);
  if (!raw) return true;
  const expires = when(raw);
  if (!expires) return false;
  return expires.getTime() > now.getTime();
}

/**
 * The set to write onto `feature_grant.grantedAddOnIds`.
 *
 * Everything still standing, de-duplicated. Records for other accounts are
 * ignored rather than trusted, because the caller reads by prefix and a
 * mis-keyed record must not hand somebody else's gift over.
 */
export function liveGrantedAddOnIds(
  records: Array<AddOnGrantRecord | null | undefined> | null | undefined,
  email: string,
  now: Date = new Date(),
): string[] {
  const address = str(email).toLowerCase();
  if (!address || !Array.isArray(records)) return [];
  const ids = records
    .filter((r): r is AddOnGrantRecord => Boolean(r))
    .filter((r) => str(r.email).toLowerCase() === address)
    .filter((r) => grantStands(r, now))
    .map((r) => str(r.addOnId))
    .filter(Boolean);
  return [...new Set(ids)].sort();
}

/**
 * Why this grant cannot be made, or null.
 *
 * A reason is required and not decorative: a gift with no explanation is the
 * one nobody can audit later, and "why is this account not being billed for
 * on-call" is a question that gets asked months afterwards.
 */
export function grantRefusal(input: {
  email?: unknown;
  addOnId?: unknown;
  reason?: unknown;
  expiresAt?: unknown;
}): string | null {
  const email = str(input.email).toLowerCase();
  if (!email) return 'An account email is required.';
  if (!email.includes('@')) return 'That does not look like an email address.';
  if (!str(input.addOnId)) return 'Name the extra being granted.';
  if (str(input.reason).length < 3) {
    return 'Give a reason — it is what explains this account later.';
  }
  const raw = str(input.expiresAt);
  if (raw && !when(raw)) return 'That end date cannot be read. Leave it empty for no end date.';
  return null;
}
