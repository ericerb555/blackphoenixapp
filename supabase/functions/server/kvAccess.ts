/**
 * WHO MAY TOUCH A KEY IN THE GENERIC KV STORE.
 *
 * The decision used to live inside `index.tsx` beside the four routes that ask
 * it. It moved here for two reasons.
 *
 * THE BUG. Both guards admitted `STAFF_VIEW_ROLES` (`identity.ts`), and that
 * set contains `employee`. The routes take a free-text key and a free-text
 * prefix, so an employee-role account could read, write or scan ANY record in
 * the store:
 *
 *     ?prefix=hr_employees_   every roster, every pay rate and bill rate
 *     ?prefix=quote:          the quote ledger
 *     ?prefix=pipeline_       work requests, contacts, quote totals
 *
 * `POST /kv/set` carried the same guard, so the same account could write them.
 * `mergeRoster` stops a stale array DELETING a colleague; it deliberately lets
 * a real edit win, so it never stood in the way of an edit to a pay rate.
 *
 * That contradicts the rule `trustedRole.ts` sets out and
 * `tests/customerDataAccess.test.ts` already asserts: a company-side role is
 * not by itself permission to read about customers, and `employee` is not in
 * `ADMIN_ROLE_SET`. The kv guards reached for the staff tier instead.
 *
 * THE REASON IT WENT UNTESTED. `index.tsx` is a Deno server entry — importing
 * it runs a server — so nothing in `tests/` could reach the guards to assert
 * anything about them. Four routes over the whole store, and no coverage. The
 * decision is a pure function of the actor and the key, so it belongs where a
 * test can call it: `tests/kvAccess.test.ts`.
 *
 * WHAT CHANGED, PRECISELY: the staff bypass is gone. Admins keep the general
 * capability. Everybody else — `employee` included — keeps exactly their own
 * records, through `kvOwnKey`, and loses other people's keys and the prefix
 * scan. Non-admin staff reach the store through `loadDual`/`saveDual`, which
 * only ever name a `<key>_<userId>` of their own, so that path is untouched.
 */

/**
 * Key shapes a portal guest may touch, as a prefix allowlist.
 *
 * An allowlist rather than a denylist, because a denylist is a guess about
 * what matters and this store gains new prefixes every week.
 *
 * It is EMPTY, and the emptiness is the point. `pipeline:` and `pipeline_`
 * used to be here for the work-request handoff: `ClientWorkRequestForm` wrote
 * one as a customer submitted and `AdminAlertsPanel` read it back. They are
 * gone because the allowance was not scoped to the caller's own row — a prefix
 * match lets a guest write ANY `pipeline:*` key, so one customer could
 * overwrite another's pipeline item: its stage, its contact details, its quote
 * total. Nothing in the app did that; nothing had to.
 *
 * `/auto-generate-quote` writes that record on the server now, which is where
 * it belonged — the number the business works from should not pass through the
 * browser of the party being quoted.
 */
export const KV_GUEST_PREFIXES: string[] = [];

/** Is this key the caller's own? */
export function kvOwnKey(key: string, userId: string, email: string): boolean {
  const k = String(key || '');
  if (!k) return false;
  if (KV_GUEST_PREFIXES.some((p) => k.startsWith(p))) return true;
  // Per-user records: `${something}_${userId}` from database.ts, and
  // `customer_membership:${email}` from subscriptionDiscount.ts. The identity
  // has to be in the key, and it has to be theirs.
  if (userId && k.endsWith(`_${userId}`)) return true;
  if (email && k.toLowerCase().endsWith(`:${email.toLowerCase()}`)) return true;
  return false;
}

/**
 * What is being asked for.
 *
 *   key    one named record — `/kv/get`, `/kv/set`
 *   scan   every record under a prefix, or a free-text delete —
 *          `/kv/get-by-prefix`, `/kv/delete`
 *
 * They are separated because naming one key you already know is a different
 * act from asking for a book you have not seen. A scan is admin-only outright:
 * nothing in `src/` has ever called one, so nobody loses a screen by it.
 */
export type KvScope = 'key' | 'scan';

export interface KvAccessRequest {
  /** Has this actor passed the admin check — `intakeIsAdmin` or the owner list. */
  admin: boolean;
  scope: KvScope;
  /** The key being read or written. Unused by a scan, which never gets this far. */
  key?: string;
  userId?: string;
  email?: string;
}

/**
 * The whole decision, and deliberately not a role list.
 *
 * `admin` arrives already resolved rather than as a role string to match,
 * because this file having its own copy of who counts as an administrator is
 * how the sets drifted apart in the first place. `intakeIsAdmin` and
 * `ADMIN_ROLE_SET` stay the one answer to that question; this function only
 * decides what an administrator and a non-administrator may each do.
 */
export function kvAccessAllowed(req: KvAccessRequest): boolean {
  if (req.admin) return true;
  if (req.scope === 'scan') return false;
  return kvOwnKey(String(req.key || ''), String(req.userId || ''), String(req.email || ''));
}
