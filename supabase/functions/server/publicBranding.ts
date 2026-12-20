/**
 * WHOSE LOGO THE PUBLIC SITE SHOWS — the rule, with no store behind it.
 *
 * Eric, 2026-12-20: *"fix the logo so customers can see it"*.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A CUSTOMER SAW NO LOGO
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Not because one was never uploaded. The companies table has held a public
 * URL for months. The site simply never asked: `App.tsx` decided the header
 * logo by reading `company_logo_variants` out of **browser localStorage**, and
 * that key is written by the Companies tab of the owner dashboard.
 *
 * So the logo appeared for exactly one person — whoever had last opened that
 * tab in that browser. Every customer, every phone, every second device and
 * every freshly-cleared browser got nothing, and nothing anywhere said so,
 * because an absent logo looks exactly like a logo nobody uploaded.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHICH COMPANY, WHEN THERE IS MORE THAN ONE
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * There are two rows today and there will be more as territories are licensed,
 * so "the company" has to be decided rather than assumed. In order:
 *
 *   1. the id in the `public_company_id` setting, if one is set — the override
 *      that exists so this never has to be guessed again;
 *   2. otherwise the OLDEST company that actually has a logo.
 *
 * Oldest-with-a-logo rather than merely oldest, because a licensee who has not
 * uploaded one yet must not blank the public site by existing. And the whole
 * selection is deterministic: the same database gives the same answer on every
 * request, which is what stops the header from changing between page loads.
 *
 * NOTHING PRIVATE IS SERVED. The fields below are a name, three public storage
 * URLs and two hex colours — every one of them already visible to anyone who
 * loads the site. The route is deliberately unauthenticated because the people
 * who need it are strangers.
 */

export interface PublicBranding {
  companyId: string;
  name: string;
  /** The header logo. Empty string when there is none — never null. */
  logo: string;
  logoIcon: string;
  logoSquare: string;
  primaryColor: string;
  secondaryColor: string;
}

/** Where an explicit choice is stored, when somebody makes one. */
export const PUBLIC_COMPANY_KEY = "public_company_id";

/** Black Phoenix orange and black, when a company has set no colours. */
export const DEFAULT_PRIMARY = "#ea580c";
export const DEFAULT_SECONDARY = "#0a0a0a";

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/**
 * A usable logo, or nothing.
 *
 * An empty string is what the companies table holds for "not set" — several
 * rows have `logo_square: ""` — so a falsy check is not enough on its own and
 * the shape is checked too. A `data:` URI is accepted because older rows hold
 * one; anything else is treated as absent rather than passed to an `<img>`
 * that will quietly fail.
 */
export function usableLogo(value: unknown): string {
  const url = text(value);
  if (!url) return "";
  if (url.startsWith("https://") || url.startsWith("data:image/")) return url;
  return "";
}

export function hasLogo(row: any): boolean {
  return Boolean(
    usableLogo(row?.logo_primary)
    || usableLogo(row?.logo_url)
    || usableLogo(row?.logo_horizontal),
  );
}

/**
 * Which row the public site belongs to.
 *
 * `rows` is expected oldest-first; the caller orders by `created_at` because
 * that is the database's job and not this function's.
 */
export function pickCompany(rows: any[], overrideId?: string | null): any | null {
  const list = Array.isArray(rows) ? rows : [];
  const chosen = text(overrideId);

  if (chosen) {
    const match = list.find((row) => text(row?.id) === chosen);
    /*
     * An override that names a missing company falls through rather than
     * blanking the site. It is logged by the caller: a setting pointing at
     * something deleted is a real mistake, but taking the logo off the front
     * page is not the way to report it.
     */
    if (match) return match;
  }

  return list.find(hasLogo) ?? list[0] ?? null;
}

export function brandingFrom(row: any): PublicBranding {
  return {
    companyId: text(row?.id),
    name: text(row?.company_name),
    /* The same order `App.tsx` has always used, so nothing moves on the page. */
    logo: usableLogo(row?.logo_primary)
      || usableLogo(row?.logo_horizontal)
      || usableLogo(row?.logo_url)
      || usableLogo(row?.logo_square)
      || usableLogo(row?.logo_icon),
    logoIcon: usableLogo(row?.logo_icon),
    logoSquare: usableLogo(row?.logo_square),
    primaryColor: text(row?.primary_color) || DEFAULT_PRIMARY,
    secondaryColor: text(row?.secondary_color) || DEFAULT_SECONDARY,
  };
}

/** What to answer when there is no company at all, so callers never see null. */
export function emptyBranding(): PublicBranding {
  return {
    companyId: "",
    name: "",
    logo: "",
    logoIcon: "",
    logoSquare: "",
    primaryColor: DEFAULT_PRIMARY,
    secondaryColor: DEFAULT_SECONDARY,
  };
}

/**
 * Cacheable for five minutes, by the browser and by any CDN in front.
 *
 * This is on the path of the very first paint for every visitor, so it must not
 * cost a round trip to the database each time. Five minutes is short enough
 * that changing the logo feels immediate and long enough that a busy page does
 * not re-ask on every navigation. `stale-while-revalidate` means the one
 * unlucky request after it expires still gets an instant answer.
 */
export const CACHE_HEADER = "public, max-age=300, stale-while-revalidate=3600";
