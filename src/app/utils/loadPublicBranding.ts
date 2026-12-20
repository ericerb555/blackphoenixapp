/**
 * BRANDING FOR PUBLIC VISITORS — now an adapter, not a second fetch.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS FILE WAS, AND WHY IT NEVER WORKED
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * It has asked `GET /public/branding` for months. That route did not exist
 * until 2026-12-20. Every call fell through its own `catch` to localStorage,
 * which is device-specific — so the four screens that use it (the unified
 * dashboard, the directory landing page, the deals strip, and the auto-sync)
 * have been showing a logo only to whoever had uploaded one in that browser.
 * Exactly the fault the route was built to end.
 *
 * It failed silently by design, which is why nobody found it: no logo looks
 * identical to no logo uploaded.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * AND WHY IT STILL DID NOT WORK ONCE THE ROUTE EXISTED
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Two reasons, both found from one production error row:
 *
 *   THE SHAPE DID NOT MATCH. The route answers
 *   `{ success, branding: { logo, name, primaryColor } }`; this file read
 *   `logo_url` / `logo_primary` off the top level. Both undefined, so it fell
 *   through to localStorage again — a new route, consumed by nothing.
 *
 *   THE FIVE-SECOND TIMEOUT ABORTED IT. A cold edge-function boot can take
 *   longer than five seconds, and this is on the first paint, which is exactly
 *   when the isolate is most likely to be cold. `app_error_log` has the
 *   evidence: two `AbortError` rows for `/public/branding` on one page load.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SO THERE IS ONE LOADER NOW
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `src/app/lib/publicBranding.ts` does the asking: one request per page shared
 * by every caller through a kept promise, a localStorage cache for the first
 * paint, and no timeout of its own — a browser's own network handling is
 * better at this than a five-second guess.
 *
 * This file stays because four callers import it and read the SNAKE_CASE field
 * names below. Rewriting them to the new shape would have been four more edits
 * on live screens to no benefit; translating here is one. It is an adapter and
 * nothing else — it must never grow a fetch again.
 */
import { loadPublicBranding as loadOnce, type PublicBranding as Branding } from '../lib/publicBranding';

/** The legacy shape, which the four callers read. Unchanged on purpose. */
export interface PublicBranding {
  company_name?: string;
  dbaName?: string;
  businessName?: string;
  logo_url?: string;
  logo_primary?: string;
  logoPrimary?: string;
  primary_color?: string;
  secondary_color?: string;
  email?: string;
  phone?: string;
}

/**
 * Every name each caller might read, filled from the one answer.
 *
 * `FeaturedDealsReels` reads `logo_url || logo_primary || logoPrimary` and
 * `dbaName || company_name || businessName`; the others read their own
 * subsets. Filling all of them costs nothing and means no caller has to know
 * which spelling won.
 */
function toLegacy(branding: Branding): PublicBranding {
  return {
    company_name: branding.name || undefined,
    dbaName: branding.name || undefined,
    businessName: branding.name || undefined,
    logo_url: branding.logo || undefined,
    logo_primary: branding.logo || undefined,
    logoPrimary: branding.logo || undefined,
    primary_color: branding.primaryColor || undefined,
    secondary_color: branding.secondaryColor || undefined,
  };
}

/**
 * The server's answer, or null when it knows nothing.
 *
 * Null rather than an empty object, because `loadBrandingWithFallback` below
 * treats null as "try localStorage" — and the shared loader returns brand
 * DEFAULTS rather than null when it cannot reach the server, which would
 * otherwise look like a real answer and suppress the fallback.
 */
export async function loadPublicBranding(): Promise<PublicBranding | null> {
  const branding = await loadOnce();
  if (!branding.companyId && !branding.logo && !branding.name) return null;
  return toLegacy(branding);
}

const isStorageUrl = (v: any) => typeof v === 'string' && v.startsWith('https://');

/**
 * Server first, then this browser's own copy.
 *
 * The fallback chain is unchanged — it was right, it was simply never reached
 * by a working server call. A base64 logo from localStorage is still refused:
 * it does not survive being shown on another device, and a broken image is
 * worse than none.
 */
export async function loadBrandingWithFallback(): Promise<PublicBranding | null> {
  const serverBranding = await loadPublicBranding();
  const serverLogo = serverBranding?.logo_url || serverBranding?.logo_primary;
  if (serverBranding && isStorageUrl(serverLogo)) return serverBranding;

  try {
    const stored = localStorage.getItem('company_branding_profile');
    if (stored && stored !== 'undefined' && stored !== 'null') {
      const parsed = JSON.parse(stored);
      const localLogo = parsed?.logo_url || parsed?.logo_primary;
      if (isStorageUrl(localLogo)) return parsed;
      /* A base64 blob: keep the name and colours, drop the logo. */
      if (typeof localLogo === 'string' && localLogo.startsWith('data:')) {
        return { ...parsed, logo_url: undefined, logo_primary: undefined };
      }
    }
  } catch {
    /* A disabled or full storage box is not a reason to have no branding. */
  }

  return serverBranding ?? null;
}
