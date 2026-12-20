/**
 * WHOSE SETTINGS THESE ARE — the scope, with no database in it.
 *
 * Split from `serviceArea.ts` for the usual reason: that file reads the
 * key-value store, `kv_store.tsx` is a `.tsx`, and the Node test runner cannot
 * load one — so a rule living beside it cannot be argued about in a test. The
 * same split as `smsConsent` / `smsConsentStore` and `quoteMerge` / `quoteStore`.
 *
 * The rule here decides who a radius and a rate card belong to, which after
 * Eric's "one licensee per town per trade" is no longer always one answer.
 */

/**
 * WHOSE SERVICE AREA THIS IS.
 *
 * Eric, 2026-12-20, having decided a territory licence is "one licensee per town
 * per trade": a licensee runs their own business on this platform. The moment
 * that is true, "the company's radius" stops being one number.
 *
 * `house` is Black Phoenix itself. A licensee is `company:<id>`. The scope is
 * always DERIVED from the account on the server — never named by the caller —
 * because a radius decides who is told they are out of area, and a licensee who
 * could name the house scope could move Black Phoenix's answer.
 */
export const HOUSE_SCOPE = "house";

/** The scope string for a licensee's own company. */
export function companyScope(companyId: unknown): string {
  const id = String(companyId ?? "").trim().toLowerCase();
  return id ? `company:${id}` : HOUSE_SCOPE;
}

/** Where this scope's settings are stored. */
export function serviceAreaKey(scope: string): string {
  return scope === HOUSE_SCOPE
    ? "service_area_settings:house"
    : `service_area_settings:${scope}`;
}

