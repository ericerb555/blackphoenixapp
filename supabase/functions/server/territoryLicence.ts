/**
 * WHO MAY RUN THIS APP WHERE, AND FOR WHAT TRADE.
 *
 * Eric, 2026-12-20, asked what a buyer of an out-of-area territory gets:
 * *"it would only be use to the app they are approved to"*, and asked how many
 * buyers a patch can hold: **"one licensee per town per trade"**.
 *
 * That sentence is the whole model, and it is two keys rather than one. A town
 * alone would sell Salem once and lock out every trade but the first; a trade
 * alone would sell "roofing" across New Hampshire to whoever asked first.
 * Together they make a grid, and each cell of the grid has at most one holder.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE UNITS ARE THE ONES THAT ALREADY EXIST
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A town is an `exchange_territory` row — slug, name, state, postcodes, centre.
 * A trade is an `exchange_category`. Both are already compiled, ranked and
 * matched against by the Exchange, and `organization_territory` /
 * `organization_category` already say which businesses are in which. Inventing
 * a second vocabulary for licensing would be the fourth copy of a rule this
 * repository has already paid for three times — see `trustedRole.ts` on five
 * files each writing out their own admin role set.
 *
 * So a licence names slugs and category ids that the Exchange already knows.
 * Nothing here invents a place or a trade.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS FILE IS NOT
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * It is not the writer, not the route, and not the billing. It is the RULE —
 * pure, so that "is this cell taken" and "does this licence cover this job" can
 * be argued about in a test rather than discovered against live money. The same
 * split as `smsConsent` and `smsConsentStore`, `quoteMerge` and `quoteStore`.
 *
 * It also carries no authority of its own. A licence says what somebody is
 * allowed to OPERATE; it is not permission to read anything belonging to Black
 * Phoenix. Customer data stays owners-and-admins-only whatever anybody has paid
 * for — see `trustedRole.ts` for the two tiers, and note that a licensee holds
 * neither.
 */

/** A trade in a town. The cell of the grid that has at most one holder. */
export interface LicenceCell {
  /** `exchange_territory.slug` — the town. */
  territorySlug: string;
  /** `exchange_category.id` — the trade. */
  categoryId: string;
}

export type LicenceState = 'pending' | 'active' | 'lapsed' | 'revoked';

export interface TerritoryLicence {
  id: string;
  /** The account that operates under it. */
  accountId: string;
  /** Their own company on this platform, which owns their settings and data. */
  companyId: string;
  cells: LicenceCell[];
  state: LicenceState;
  /** When it was approved, and when it stops. Absent `until` is open-ended. */
  from: string;
  until?: string | null;
}

const str = (v: unknown): string => String(v ?? '').trim().toLowerCase();

/** A cell as a comparable key. Lower-cased, because a slug is not case. */
export function cellKey(cell: LicenceCell): string {
  return `${str(cell?.territorySlug)}::${str(cell?.categoryId)}`;
}

/** Shaped, deduplicated, and with anything half-named dropped. */
export function normaliseCells(raw: unknown): LicenceCell[] {
  const out: LicenceCell[] = [];
  const seen = new Set<string>();
  for (const row of Array.isArray(raw) ? raw : []) {
    const cell = {
      territorySlug: str((row as any)?.territorySlug ?? (row as any)?.territory),
      categoryId: str((row as any)?.categoryId ?? (row as any)?.category),
    };
    /* Both halves or neither. A licence naming a town and no trade is the
       "sold Salem once and locked out every other trade" mistake, written as
       data instead of as a decision. */
    if (!cell.territorySlug || !cell.categoryId) continue;
    const key = cellKey(cell);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cell);
  }
  return out;
}

/**
 * IS THIS LICENCE LIVE RIGHT NOW?
 *
 * `pending` is not live: an application that has been made is not an approval,
 * and the whole point of approval is that somebody looked. `lapsed` and
 * `revoked` are not live either, and the difference between them is only
 * readable in the record — one stopped paying, one was stopped.
 *
 * A date that has not arrived, or has passed, is not live whatever the state
 * says. State and dates are both checked because they go wrong separately: a
 * renewal that failed leaves `active` with a past `until`, and an approval
 * dated for next month is `active` before it should be.
 */
export function isLive(licence: TerritoryLicence | null | undefined, nowIso: string): boolean {
  if (!licence || licence.state !== 'active') return false;
  const now = Date.parse(nowIso);
  if (!Number.isFinite(now)) return false;
  const from = Date.parse(String(licence.from || ''));
  if (Number.isFinite(from) && now < from) return false;
  if (licence.until) {
    const until = Date.parse(String(licence.until));
    if (Number.isFinite(until) && now > until) return false;
  }
  return true;
}

/**
 * ONE LICENSEE PER TOWN PER TRADE — the cells a new licence cannot have.
 *
 * Returns the cells already held by somebody else, so the caller can refuse
 * with the list rather than a flat no: "Salem roofing and Salem siding are
 * taken; Salem decks is free" is a sale, and "that application is refused" is
 * not.
 *
 * A licence held by the SAME account is not a conflict with itself — renewing
 * or adding a trade must not trip over the holder's own grant.
 *
 * Only LIVE licences hold a cell. A lapsed one does not keep a town off the
 * market, which is the whole reason state and dates are checked here rather
 * than assumed by whoever wrote the row.
 */
export function conflictingCells(
  want: LicenceCell[],
  existing: readonly TerritoryLicence[],
  nowIso: string,
  forAccountId?: string,
): LicenceCell[] {
  const taken = new Map<string, string>();
  for (const licence of existing || []) {
    if (!isLive(licence, nowIso)) continue;
    if (forAccountId && str(licence.accountId) === str(forAccountId)) continue;
    for (const cell of normaliseCells(licence.cells)) taken.set(cellKey(cell), licence.id);
  }
  return normaliseCells(want).filter((cell) => taken.has(cellKey(cell)));
}

/** May this application be approved as it stands? */
export function mayApprove(
  want: LicenceCell[],
  existing: readonly TerritoryLicence[],
  nowIso: string,
  forAccountId?: string,
): { ok: boolean; taken: LicenceCell[] } {
  const cells = normaliseCells(want);
  if (!cells.length) return { ok: false, taken: [] };
  const taken = conflictingCells(cells, existing, nowIso, forAccountId);
  return { ok: taken.length === 0, taken };
}

/**
 * DOES THIS LICENCE COVER THIS JOB?
 *
 * The town AND the trade, with the Exchange's own parent rule: holding
 * `roofing` covers a request for `roof-repair`, because that is how
 * `coversCategory` already answers it for a business, and two answers to "does
 * this count as roofing" is how a job gets routed to somebody who cannot do it.
 *
 * A job with no town or no trade is covered by nobody. Unclassified is not
 * everybody's — the same rule `exchangeCoverage` states as "no coordinates
 * means no match": unknown is not everywhere.
 */
export function coversJob(
  licence: TerritoryLicence | null | undefined,
  job: { territorySlug?: unknown; categoryId?: unknown; parentCategoryId?: unknown },
  nowIso: string,
): boolean {
  if (!isLive(licence, nowIso)) return false;
  const town = str(job?.territorySlug);
  const category = str(job?.categoryId);
  if (!town || !category) return false;
  const parent = str(job?.parentCategoryId);
  return normaliseCells(licence!.cells).some((cell) => (
    cell.territorySlug === town
    && (cell.categoryId === category || (!!parent && cell.categoryId === parent))
  ));
}

/**
 * Which live licence should take a job, when more than one could.
 *
 * With one holder per cell there can only be one — this exists to say so
 * rather than to choose. If it ever returns from a list of two, the grid has
 * been broken somewhere upstream and the right answer is to refuse, not to
 * pick: handing a job to one of two people who both believe they own that
 * trade in that town is worse than handing it to neither.
 */
export function licenceForJob(
  licences: readonly TerritoryLicence[],
  job: { territorySlug?: unknown; categoryId?: unknown; parentCategoryId?: unknown },
  nowIso: string,
): { licence: TerritoryLicence | null; ambiguous: TerritoryLicence[] } {
  const hits = (licences || []).filter((l) => coversJob(l, job, nowIso));
  if (hits.length === 1) return { licence: hits[0], ambiguous: [] };
  if (hits.length === 0) return { licence: null, ambiguous: [] };
  return { licence: null, ambiguous: hits };
}
