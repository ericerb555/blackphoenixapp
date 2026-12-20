/**
 * THE LOGO EVERY VISITOR SEES, FETCHED FROM THE SERVER.
 *
 * Eric, 2026-12-20: *"fix the logo so customers can see it"*.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT WAS WRONG
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The header decided its logo by reading `company_logo_variants` out of
 * **browser localStorage**, and the only thing that writes that key is the
 * Companies tab of the owner dashboard. So the logo appeared for exactly one
 * person: whoever had last opened that tab, in that browser, on that device.
 *
 * Every customer saw nothing. So did Eric on a second device, and so did any
 * browser that had cleared its site data. Nothing failed and nothing logged,
 * because a header with no logo looks exactly like a logo nobody uploaded —
 * which is why this survived for months with a perfectly good public URL
 * sitting in the companies table the whole time.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * HOW THIS BEHAVES
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * One fetch per page load at most, shared by every caller through a promise
 * that is kept rather than re-issued — three components want this and they
 * mount at different moments.
 *
 * localStorage is still used, and is now a CACHE rather than the source: a
 * returning visitor gets the right logo on the first frame instead of a gap
 * that fills in a moment later, and the server's answer overwrites it when it
 * arrives. That is the correct direction for a cache and the exact opposite of
 * what was happening before.
 *
 * It never throws. A header with no logo is a disappointment; a header that
 * throws is a blank page.
 */
import { API_BASE_URL } from './apiConfig';
import { publicAnonKey } from '../utils/supabase/info';

export interface PublicBranding {
  companyId: string;
  name: string;
  logo: string;
  logoIcon: string;
  logoSquare: string;
  primaryColor: string;
  secondaryColor: string;
}

/** Where the last good answer is kept so the next first paint is instant. */
const CACHE_KEY = 'public_branding_v1';

export const DEFAULT_BRANDING: PublicBranding = {
  companyId: '',
  name: '',
  logo: '',
  logoIcon: '',
  logoSquare: '',
  primaryColor: '#ea580c',
  secondaryColor: '#0a0a0a',
};

/**
 * The cached answer, synchronously, for the first render.
 *
 * Returns null rather than the defaults when there is nothing cached, so a
 * caller can tell "no logo yet" from "no logo". Wrapped because localStorage
 * throws outright in some privacy modes rather than returning null.
 */
export function cachedBranding(): PublicBranding | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed.logo === 'string' ? parsed as PublicBranding : null;
  } catch {
    return null;
  }
}

let inFlight: Promise<PublicBranding> | null = null;

/**
 * Ask the server, once.
 *
 * The promise is kept, not the result, so the second caller to arrive while the
 * request is open waits on the same one instead of starting another.
 */
export function loadPublicBranding(): Promise<PublicBranding> {
  if (inFlight) return inFlight;

  inFlight = (async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/make-server-3eae23a6/public/branding`, {
        headers: { apikey: publicAnonKey, Authorization: `Bearer ${publicAnonKey}` },
      });
      const data = await res.json().catch(() => null);
      const branding = data?.branding as PublicBranding | undefined;
      if (!res.ok || !branding) throw new Error(`branding ${res.status}`);

      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(branding));
      } catch { /* a full or disabled store must not break the header */ }

      return branding;
    } catch (err) {
      /*
       * Fall back to whatever was cached, then to the defaults. Logged at warn
       * rather than error because a visitor with no network is not a fault.
       */
      console.warn('[branding] could not load from the server:', err);
      return cachedBranding() ?? DEFAULT_BRANDING;
    } finally {
      /* Let a later navigation try again rather than pinning one failure for
         the life of the tab. */
      inFlight = null;
    }
  })();

  return inFlight;
}
