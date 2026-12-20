/**
 * THE JUNK PRICER'S WIRE CONTRACT — one copy, for the website and the phone.
 *
 * Eric, 2026-12-20: *"i want to get the junk app built for the app store"*.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS IS, AND WHAT IT DELIBERATELY IS NOT
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * It is the shape of the request and the reply for `POST /trash-estimator/read`,
 * plus the one function that makes that call. Nothing else.
 *
 * It is NOT a second pricer. Not one figure in this file is computed here. The
 * price comes from `trash-estimator.tsx` and `trashTakeoff.ts` on the server —
 * the model observes, the code computes, and the rate card never leaves the
 * server for a non-staff caller. A phone that worked out its own number would
 * be a second answer to "what does this cost", which is the failure this
 * repository has already paid for more than once. The app asks and renders.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THESE TYPES ARE WRITTEN OUT RATHER THAN IMPORTED
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The authoritative definitions are in `supabase/functions/server/trashTakeoff.ts`,
 * which is a Deno module importing `npm:`/`jsr:` specifiers and `kv_store.tsx`.
 * Neither a Vite browser build nor Metro can load it, so the boundary has to be
 * restated on this side. That is a copy, and CLAUDE.md §13 is right that copies
 * rot — so `tests/junkApiContract.test.ts` reads the server source and fails
 * when a field named here stops existing there. The copy is allowed; the
 * silence is not.
 */

/* ── what the server was given, and what it decided ──────────────────────── */

export type LineKind =
  | 'labour' | 'disposal' | 'trip' | 'surcharge'
  | 'demolition' | 'travel' | 'minimum';

/** Low / likely / high. Every figure a customer is shown is a range. */
export interface Band<T> {
  low: T;
  likely: T;
  high: T;
}

export interface EstimateLine {
  kind: LineKind;
  label: string;
  quantity: number;
  unit: string;
  unitCost: number;
  cost: number;
  /** Which observation produced this number, in words. Show it. */
  from: string;
  /** True where a missing figure was assumed rather than read. */
  assumed: boolean;
}

/** Something we will not take, and why — said out loud rather than dropped. */
export interface RefusedItem {
  id: string;
  label: string;
  why: string;
  /** What the reader called it, so the customer recognises their own thing. */
  named: string;
}

/** Something the customer asked us to leave. Not priced, but acknowledged. */
export interface ExcludedItem {
  name: string;
  count: number;
  reason: string;
}

/**
 * The estimate as a customer receives it.
 *
 * `basis` is the evidence trail and the reason this is honest work rather than
 * a guess with a price on it — what was seen, what could not be seen, what was
 * assumed. The app must show it, not hide it behind the number.
 */
export interface JunkEstimate {
  id: string;
  lines: EstimateLine[];
  cost: Band<number>;
  volumeCuYd: Band<number>;
  loads: number;
  labourHours: number;
  /** True where a figure must not be presented as firm without a visit. */
  needsSiteVisit: boolean;
  siteVisitReasons?: string[];
  refused?: RefusedItem[];
  excluded?: ExcludedItem[];
  basis?: string[];
  zip?: string | null;
  anonymous?: boolean;
  validUntil?: string | null;
  /** The discount offered for making an account. Server's figure, not ours. */
  signupOffer?: unknown;
  confirmationRequestedAt?: string | null;
}

/* ── the request ─────────────────────────────────────────────────────────── */

export interface ReadEstimateInput {
  /**
   * `data:image/...;base64,…` — at most twelve, and JPEG or PNG.
   *
   * HEIC IS NOT ACCEPTED and an iPhone shoots HEIC by default, so a native
   * caller must convert before it gets here; `splitDataUri` on the server
   * refuses a non-image outright and the model would refuse HEIC anyway. The
   * server skips an unusable frame rather than failing the whole read, which
   * means a silently wrong format looks like a thinner estimate, not an error.
   */
  images: string[];
  /** The customer's own description. Untrusted text; it cannot move a price. */
  notes?: string;
  /** "Everything but the bed." The only customer text that changes scope. */
  scope?: string;
  zip?: string;
  mediaRefs?: string[];
  workRequestId?: string;
  /** A texted pricing link. The authority is the token, not whoever minted it. */
  linkToken?: string;
  /** Required. The server refuses the read without both of these. */
  signedName: string;
}

export const MAX_IMAGES = 12;

/** The attestation is not optional, so it is not a parameter. */
export const ATTESTATION_IS_REQUIRED = true;

export interface ReadEstimateResult {
  success: boolean;
  estimate?: JunkEstimate;
  error?: string;
}

export class JunkPricerError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'JunkPricerError';
    this.status = status;
  }
}

/* ── the call ────────────────────────────────────────────────────────────── */

export interface JunkApiConfig {
  /**
   * The functions root — `https://<ref>.supabase.co/functions/v1` — with no
   * function slug on the end. The slug is appended below, because adding it
   * here is how this app spent three months calling a function that does not
   * exist (see `src/app/lib/apiConfig.ts`).
   */
  functionsUrl: string;
  /** The project's publishable key. Identifies the project, nobody in particular. */
  anonKey: string;
  /**
   * A signed-in customer's access token, when there is one.
   *
   * Anybody may price a job, so this is optional by design: with no session the
   * anon key is sent and the server counts the attempt per address per day.
   * Never throw for want of a session — a visitor who has never been able to
   * sign in must still be able to press the button.
   */
  accessToken?: string | null;
  /** Injectable for tests. Defaults to the platform's own fetch. */
  fetch?: typeof fetch;
}

const SLUG = 'make-server-3eae23a6';

export function junkPricerEndpoint(functionsUrl: string): string {
  return `${functionsUrl.replace(/\/+$/, '')}/${SLUG}/trash-estimator/read`;
}

/**
 * Ask the server to price a pile of photographs.
 *
 * Throws `JunkPricerError` carrying the server's own words. Those words are
 * written for a customer to read — "Send at least one photograph of what needs
 * taking away", "That pricing link is no longer good" — so show them as they
 * are rather than replacing them with a generic failure.
 */
export async function readEstimate(
  input: ReadEstimateInput,
  config: JunkApiConfig,
): Promise<JunkEstimate> {
  const name = input.signedName.trim();
  if (!name) throw new JunkPricerError('Sign your name before pricing.', 400);
  if (!input.images.length) {
    throw new JunkPricerError('Send at least one photograph of what needs taking away.', 400);
  }

  const doFetch = config.fetch ?? fetch;
  const res = await doFetch(junkPricerEndpoint(config.functionsUrl), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: config.anonKey,
      Authorization: `Bearer ${config.accessToken || config.anonKey}`,
    },
    body: JSON.stringify({
      images: input.images.slice(0, MAX_IMAGES),
      notes: input.notes,
      scope: input.scope,
      mediaRefs: input.mediaRefs,
      zip: input.zip?.trim() || undefined,
      linkToken: input.linkToken || undefined,
      workRequestId: input.workRequestId || undefined,
      agreedToAttestation: ATTESTATION_IS_REQUIRED,
      signedName: name,
    }),
  });

  const data = (await res.json().catch(() => null)) as ReadEstimateResult | null;
  if (!res.ok || !data?.success || !data.estimate) {
    throw new JunkPricerError(
      data?.error || `That did not go through (${res.status}).`,
      res.status,
    );
  }
  return data.estimate;
}
