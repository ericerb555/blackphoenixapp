/**
 * How far the job is, so the pricer can charge for getting there.
 *
 * Eric, 2026-12-01: *"ask for zip do to traveling range and we can add another
 * fee for range"*.
 *
 * WHY A ZIP AND NOT AN ADDRESS
 *
 * The pricer's whole promise is that a stranger can photograph a garage and
 * get a number without making an account. A street address is the field people
 * abandon a form over, and it is not needed: the question being asked is "how
 * far is the truck driving", and a postcode centroid answers that to within a
 * couple of miles in southern New Hampshire. The exact address is collected
 * later, when somebody asks us to confirm the price and there is a job to
 * dispatch.
 *
 * WHY THE CENTROID IS CACHED FOREVER AND THE FAILURE IS NOT
 *
 * A postcode's centre does not move, so one lookup per ZIP is one lookup ever
 * — which is what keeps this inside Nominatim's usage policy while the pricer
 * is called from a cold link by somebody standing in a basement. A FAILED
 * lookup is not cached at all: caching "we could not reach the geocoder" would
 * turn one bad minute into a postcode that never gets priced for travel again.
 *
 * WHY A FAILURE NEVER BECOMES A CHARGE
 *
 * `travelFor` returns null when it cannot establish a distance, and the
 * takeoff then prices no travel line. The alternative — assuming a distance,
 * or falling back to the service radius — would put a number on a customer's
 * estimate that nobody could defend when asked where it came from. Not
 * charging for travel we cannot prove is the cheap mistake; charging for
 * travel we invented is the other kind.
 *
 * ABOUT THE ARITHMETIC
 *
 * Great-circle distance, not driving distance. It is shorter than the road —
 * by a tenth or so in this part of New England — and it is free, deterministic
 * and needs no API key. The included-miles setting on the rate card is what
 * absorbs the difference: if 15 miles of straight line is really 17 of road,
 * the figure to change is the included radius, not this function.
 */

/** Earth's mean radius in miles. */
const EARTH_MILES = 3958.7613;

export interface Point { lat: number; lon: number }

/** A five-digit US ZIP, or null. Deliberately strict — ZIP+4 is trimmed to 5. */
export function readZip(raw: unknown): string | null {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.length === 5) return digits;
  // 03079-1234 arrives as nine digits; the first five are the postcode.
  if (digits.length === 9) return digits.slice(0, 5);
  return null;
}

/** Great-circle miles between two points, to one decimal. */
export function milesBetween(a: Point, b: Point): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * EARTH_MILES * Math.asin(Math.min(1, Math.sqrt(h))) * 10) / 10;
}

/**
 * Nominatim's identifiable agent, which their policy requires.
 *
 * The same string `exchangeTerritoryRoutes.ts` sends. An anonymous caller is
 * what gets a project blocked, and the Exchange's town compiler depends on
 * this service too — so a careless call here would take that out with it.
 */
const AGENT = "BlackPhoenixExchange/1.0 (+https://theblackphoenixcompany.com)";

async function nominatim(query: string): Promise<Point | null> {
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/search?${query}&format=json&limit=1`, {
      headers: { "User-Agent": AGENT, "Accept-Language": "en" },
      /*
       * Six seconds, and the pricer carries on without a travel line if it
       * passes. This runs alongside two model passes over a dozen photographs;
       * making somebody wait on a geocoder for a line that might be zero
       * dollars is the wrong trade.
       */
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const hits = await res.json();
    const first = Array.isArray(hits) ? hits[0] : null;
    const lat = Number(first?.lat);
    const lon = Number(first?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    return { lat, lon };
  } catch {
    // A timeout, a DNS failure or a rate limit. All the same answer here.
    return null;
  }
}

/** The kv surface this needs, so a test can hand it a map. */
export interface TravelStore {
  get(key: string): Promise<any>;
  set(key: string, value: any): Promise<void>;
}

export const zipKey = (zip: string) => `junk_travel:zip:${zip}`;
export const ORIGIN_KEY = "junk_travel:origin";

/** A postcode's centre, cached on first use. */
export async function zipCentroid(zip: string, kv: TravelStore): Promise<Point | null> {
  const cached = await kv.get(zipKey(zip)).catch(() => null);
  if (cached && Number.isFinite(Number(cached.lat)) && Number.isFinite(Number(cached.lon))) {
    return { lat: Number(cached.lat), lon: Number(cached.lon) };
  }

  /*
   * `postalcode=`, not a freeform `q=`. A bare "03079" matches house numbers,
   * road names and building references all over the world; the structured
   * parameter asks the question actually being asked.
   */
  const point = await nominatim(`postalcode=${encodeURIComponent(zip)}&country=USA`);
  if (!point) return null;

  await kv.set(zipKey(zip), { ...point, zip, resolvedAt: new Date().toISOString() }).catch(() => {});
  return point;
}

/**
 * Where the trucks leave from, cached on first use.
 *
 * `addressLine2` is DELIBERATELY not part of the query, and this was measured
 * on the live company row — see the note on `/public/service-area`, which
 * geocodes the same string: with "Ste 3 PMB 9039" in it Nominatim returns an
 * empty array, and without it the building resolves. A suite or mailbox number
 * never helps a geocoder and reliably stops it.
 */
export async function companyOrigin(
  parts: { addressLine1?: string; city?: string; state?: string; zip?: string },
  kv: TravelStore,
): Promise<Point | null> {
  const cached = await kv.get(ORIGIN_KEY).catch(() => null);
  if (cached && Number.isFinite(Number(cached.lat)) && Number.isFinite(Number(cached.lon))) {
    return { lat: Number(cached.lat), lon: Number(cached.lon) };
  }

  const line = [parts.addressLine1, parts.city, parts.state, parts.zip]
    .map((v) => String(v ?? "").trim())
    .filter(Boolean)
    .join(", ");
  if (!line) return null;

  const point = await nominatim(`q=${encodeURIComponent(`${line}, USA`)}`);
  if (!point) return null;

  await kv.set(ORIGIN_KEY, { ...point, from: line, resolvedAt: new Date().toISOString() }).catch(() => {});
  return point;
}

export interface Travel {
  zip: string;
  /** One way, great-circle, from the yard to the postcode centre. */
  miles: number;
  /** True when it is further out than the company's own service radius. */
  outsideServiceArea: boolean;
  serviceRadiusMiles: number;
}

/**
 * The distance to price, or null if it could not be established.
 *
 * Null is a normal answer: no ZIP given, a postcode the geocoder does not
 * know, no company address on file, or the geocoder unreachable. Every one of
 * them means the same thing to the takeoff — price no travel.
 */
export async function travelFor(
  zip: string | null,
  origin: { addressLine1?: string; city?: string; state?: string; zip?: string },
  serviceRadiusMiles: number,
  kv: TravelStore,
): Promise<Travel | null> {
  if (!zip) return null;

  const [from, to] = await Promise.all([
    companyOrigin(origin, kv),
    zipCentroid(zip, kv),
  ]);
  if (!from || !to) return null;

  const miles = milesBetween(from, to);
  const radius = Number.isFinite(serviceRadiusMiles) && serviceRadiusMiles > 0
    ? serviceRadiusMiles
    : 0;

  return {
    zip,
    miles,
    outsideServiceArea: radius > 0 && miles > radius,
    serviceRadiusMiles: radius,
  };
}

/*
 * WHAT THE DRIVE COSTS IS NOT IN THIS FILE, AND THAT IS ON PURPOSE.
 *
 * This module resolves a distance, which means it talks to a geocoder. The
 * arithmetic that turns miles into dollars lives in `trashTakeoff.ts`, whose
 * header states the rule it is built on: no clock, no network, no model, every
 * step from a cubic yard to a dollar somewhere a test can reach it. Putting
 * the money here would have the takeoff import a module that can make a
 * request in order to add up a price.
 */
