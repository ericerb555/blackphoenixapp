/**
 * Where the company works from, and how far out it goes.
 *
 * WHY THIS IS ITS OWN FILE
 *
 * Both of these answers lived inside `index.tsx` as private helpers for the
 * one public route that needed them. The junk pricer now needs the same two
 * facts to charge for a drive, and the choice was between a second copy and
 * one definition. This codebase has already paid for that choice twice — see
 * `trustedRole.ts` on five files each writing out their own admin role set,
 * and the note in `JunkEstimatesPanel` on a fourth copy of an availability
 * rule being the copy that drifts.
 *
 * A service radius that says 50 on the work-request form and 25 in the pricer
 * is worse than either number: one of them silently decides whether a
 * customer is told their job is out of area.
 */
import * as kv from "./kv_store.tsx";

/**
 * Used when nothing has been configured.
 *
 * Fifty miles of Salem, New Hampshire reaches Boston, Manchester, Worcester
 * and most of the Merrimack Valley. It is a backstop so that an unconfigured
 * install does not refuse everybody, not a statement of policy.
 */
export const SERVICE_AREA_RADIUS_FALLBACK_MILES = 50;

/**
 * The configured radius in miles.
 *
 * MOST RECENTLY UPDATED WINS, and the prefix match is doing real work: these
 * rows are keyed per account (`service_area_settings:<id>`), and a founder who
 * saved his radius while signed in has it filed under his id rather than under
 * `anonymous`. Reading one exact key is how a setting that was saved appears
 * not to exist. It is also the only rule that does not require a public route
 * to guess which account speaks for the company, and it matches what an
 * operator expects: the last thing you saved is the thing that applies.
 */
/* The scope rule is pure and lives next door, so it can be tested without the
   key-value store — see `serviceAreaScope.ts`. Re-exported because every caller
   of this file expects them here. */
export { HOUSE_SCOPE, companyScope, serviceAreaKey } from "./serviceAreaScope.ts";
import { HOUSE_SCOPE, serviceAreaKey } from "./serviceAreaScope.ts";

/**
 * The configured radius in miles, for one scope.
 *
 * THE HOUSE USED TO BE MOVABLE BY ANYBODY, and that is what this fixes. The
 * resolution was a prefix scan over every `service_area_settings*` row, newest
 * `updated_at` wins, across accounts — the file said so itself: "the last thing
 * you saved is the thing that applies". With one company that was a sensible
 * reading of a per-account key. With a licensee it is a defect: their save
 * would decide whether Black Phoenix's customers are told they are out of area.
 *
 * So the house now has a key of its own, and the legacy scan is the FALLBACK
 * rather than the rule — which keeps today's answer exactly where it was (the
 * owner's 55 from 2026-09-27) until somebody saves again, and takes
 * `:company:` rows out of it so a licensee can never be the newest row.
 *
 * A licensee reads their own key only. They do not inherit the house's radius:
 * a number somebody else chose for a different patch is not a default, and the
 * platform fallback is the honest answer until they set one.
 */
export async function configuredRadiusMiles(scope: string = HOUSE_SCOPE): Promise<number> {
  try {
    const own = (await kv.get(serviceAreaKey(scope)).catch(() => null)) as any;
    const ownRadius = Number(own?.service_area_radius);
    if (Number.isFinite(ownRadius) && ownRadius > 0) return ownRadius;

    /* A licensee has no legacy rows to fall back to, and must not read the
       house's. */
    if (scope !== HOUSE_SCOPE) return SERVICE_AREA_RADIUS_FALLBACK_MILES;

    const rows = await kv.entriesByPrefix("service_area_settings");

    let best: { radius: number; at: string } | null = null;
    for (const row of rows) {
      /* Never a licensee's row, whatever its date. */
      if (String(row?.key || "").includes(":company:")) continue;
      const v = (row?.value || {}) as any;
      const radius = Number(v.service_area_radius);
      if (!Number.isFinite(radius) || radius <= 0) continue;
      const at = String(v.updated_at || "");
      if (!best || at > best.at) best = { radius, at };
    }
    return best ? best.radius : SERVICE_AREA_RADIUS_FALLBACK_MILES;
  } catch {
    return SERVICE_AREA_RADIUS_FALLBACK_MILES;
  }
}

export interface OriginParts {
  addressLine1?: string;
  city?: string;
  state?: string;
  zip?: string;
}

/**
 * The company's own address, as the parts a geocoder can use.
 *
 * `address_line2` IS DELIBERATELY LEFT OUT, and this was measured against the
 * live row. Its real value is "Ste 3 PMB 9039", and with it the query returns
 * an empty array:
 *
 *   "50A Northwestern Drive, Ste 3 PMB 9039, Salem, NH, 03079"  -> []
 *   "50A Northwestern Drive, Salem, NH, 03079"  -> 42.7791658, -71.2631078
 *
 * A suite or mailbox number never helps a geocoder find a building and
 * reliably stops it. Including it leaves every distance check looking
 * implemented and never computing anything.
 *
 * Newest company row wins, which is the same rule the radius uses above.
 */
export async function companyOriginParts(client: any): Promise<OriginParts | null> {
  try {
    const { data } = await client
      .from("companies")
      .select("address_line1, city, state, zip_code")
      .order("created_at", { ascending: false })
      .limit(1);

    const co = (data && data[0]) || null;
    if (!co) return null;

    return {
      addressLine1: String(co.address_line1 ?? "").trim(),
      city: String(co.city ?? "").trim(),
      state: String(co.state ?? "").trim(),
      zip: String(co.zip_code ?? "").trim(),
    };
  } catch {
    return null;
  }
}
