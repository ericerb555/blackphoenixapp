/**
 * The one place that answers "what role does this account actually hold?"
 *
 * WHY THIS EXISTS
 *
 * A Supabase account carries two metadata bags, and they are not equally
 * trustworthy:
 *
 *   app_metadata   written only with the service-role key — only by this server
 *   user_metadata  written by the signed-in person, from the browser, with
 *                  `supabase.auth.updateUser({ data: { ... } })`
 *
 * Eleven authority checks across this server used to read `user_metadata` when
 * deciding what somebody was allowed to do. That let any signed-in customer,
 * vendor, tenant or subcontractor open the browser console, name themselves an
 * administrator, and be believed on the very next request. It was not a
 * theoretical capability either — the landlord portal already calls
 * `updateUser` to change a display name, so the path was open and in use.
 *
 * The rule now is simple and absolute: authority is read from `app_metadata`
 * and nowhere else. A person can still write whatever they like into their own
 * `user_metadata`; it just no longer decides anything.
 *
 * A role is deliberately NOT read from `user_metadata` even as a fallback. A
 * fallback is what made this exploitable: the moment an unwritable source is
 * allowed to defer to a writable one, the writable one is the security
 * boundary. Accounts that predate this were back-filled so their real role sits
 * in `app_metadata`, and every account-creation path now writes both bags.
 */
export function trustedRole(user: any): string {
  return String(user?.app_metadata?.role || user?.app_metadata?.accountType || '')
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

/**
 * TWO TIERS, AND THE DIFFERENCE BETWEEN THEM MATTERS.
 *
 * Eric's rule, 2026-11-29: "no customer data should ever be searchable or have
 * access by anyone other than owners and admins of this app."
 *
 * So a company-side role is not by itself permission to read about a customer.
 * A crew member clocks in, takes job photos, transfers their own hours and
 * surveys a deck — none of which requires the contact book, the lead list, the
 * quote ledger or another person's file store.
 *
 *   ADMIN_ROLE_SET  may read and search CUSTOMER data. Owners and admins.
 *   STAFF_ROLE_SET  works here. Company tools, their own records, their own job.
 *
 * ADMIN is a strict subset of STAFF — asserted in
 * `tests/customerDataAccess.test.ts`, because the two sets drifting apart is
 * how a tier becomes decorative.
 */

/**
 * Who may read customer data.
 *
 * This is the set five separate files had each written out for themselves —
 * `identity.ts` as `INTAKE_ADMIN_ROLES`, `quotes.tsx` as its own `STAFF_ROLES`,
 * and `trash-estimator.tsx` three times inline. They did not agree: two of them
 * omitted `platform_owner` and `business_owner`, so the founder's own alternate
 * role would have been refused by one route and admitted by the next. One
 * definition, imported, is the only version of this that stays true.
 */
export const ADMIN_ROLE_SET = new Set([
  'owner', 'platform_owner', 'business_owner', 'admin', 'master_admin',
  'management',
]);

/** Roles that mean "works for the company", as opposed to a portal guest. */
export const STAFF_ROLE_SET = new Set([
  'owner', 'platform_owner', 'business_owner', 'admin', 'master_admin',
  'super_admin', 'superadmin', 'management', 'staff', 'employee',
  'project_manager', 'estimator', 'office',
]);

/** True when the account holds a company-side role in the trustworthy bag. */
export function isTrustedStaff(user: any): boolean {
  return STAFF_ROLE_SET.has(trustedRole(user));
}

/**
 * True when the account may read customer data.
 *
 * Note what this does NOT consult: an email allowlist. `intakeIsAdmin` adds
 * `PLATFORM_OWNER_EMAILS` on top of this, because the founder must be able to
 * provision the first portal before any role exists. That belongs at the call
 * site that needs it, not in the predicate — a role test that quietly also
 * trusts a list of addresses is two rules wearing one name.
 */
export function isTrustedAdmin(user: any): boolean {
  return ADMIN_ROLE_SET.has(trustedRole(user));
}
