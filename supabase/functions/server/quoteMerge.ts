/**
 * ONE PLACE THAT WRITES A QUOTE, because a quote lives in two records.
 *
 * Eric, 2026-12-13: *"now fix the quote copies too"*, after a deleted quote
 * went on showing for eleven days from the copy nobody cleared.
 *
 * THE DISEASE, as `acceptanceMirror.ts` already stated it:
 *
 *   > A quote lives twice: `quote:<id>`, which the payment and signing routes
 *   > read and write, and `pipeline_<workRequestId>.quote`, which the quote
 *   > editor and the PDF read. Nothing keeps them in step by construction —
 *   > each route that writes one has to remember the other.
 *
 * Eighteen routes wrote `quote:<id>`. Each was supposed to remember the other
 * copy; most did not. Measured in production on 2026-12-13, `qt-1796768339361`
 * ("Add Gate with a lock off top deck") held **$0** on the quote record and
 * **$2,677.50** on the pipeline copy — and the PDF prices from the pipeline
 * copy, so the customer would have seen a figure the ledger did not know.
 *
 * WHAT THIS IS NOT. It is not "copy the whole quote across". `acceptanceMirror`
 * carries only the acceptance for a hard-won reason: a full copy once
 * "replaced Michael's sent $53,545.47 quote with a cached draft". A writer
 * holding a stale object must not be able to undo a newer edit on the other
 * side just by saving.
 *
 * SO THE RULE IS NEWER-WINS, AND AN AGREEMENT IS NEVER LOST:
 *
 *   • the incoming quote is written to `quote:<id>` — that is the caller's own
 *     record and its own business;
 *   • the pipeline copy is replaced only when the incoming quote is at least as
 *     new as it. An older writer leaves it alone and says so in the log;
 *   • whatever the direction, the acceptance stamp already on the pipeline copy
 *     is re-applied, so a signature, an agreed total or a paid deposit cannot
 *     be erased by an edit that predates it.
 *
 * `acceptanceMirror` is CALLED here rather than replaced: what a customer
 * agreed to has rules of its own, and they still apply.
 *
 * THE RULE LIVES HERE AND THE WRITER LIVES IN `quoteStore.ts`, because a
 * module that imports `kv_store.tsx` cannot be imported by a test — the same
 * split `reconcileLoaded.ts` needed on the same day, for the same reason. The
 * decision that moves money between two records deserves a test.
 */
import { acceptanceStampOf, withAcceptanceStamp } from "./acceptanceMirror.ts";

const str = (v: unknown): string => String(v ?? '').trim();

/** When a record was last written, as a sortable string. `''` if unknown. */
function touchedAt(quote: any): string {
  return str(quote?.updatedAt) || str(quote?.lastModified) || str(quote?.createdAt) || '';
}

export type QuoteWriteAction = 'set' | 'merged' | 'kept-newer' | 'no-row';

export interface QuoteWriteDecision {
  /** What the pipeline copy should become, or null to leave it alone. */
  quote: any | null;
  action: QuoteWriteAction;
  /** Said in the log, and in the audit route. */
  reason: string;
}

/**
 * What should happen to the pipeline's copy, given what is being saved.
 *
 * Pure, so it can be tested without a store — which is the whole reason the
 * decision lives here rather than inline in eighteen routes.
 */
export function resolvePipelineQuote(existing: any, incoming: any): QuoteWriteDecision {
  if (!incoming || typeof incoming !== 'object') {
    return { quote: null, action: 'kept-newer', reason: 'nothing to write' };
  }
  if (!existing || typeof existing !== 'object') {
    return { quote: incoming, action: 'set', reason: 'the pipeline row had no quote' };
  }

  const mine = touchedAt(incoming);
  const theirs = touchedAt(existing);

  /*
   * STRICTLY older loses. Equal timestamps write — two saves in the same
   * millisecond are the same save as far as anybody can tell, and refusing
   * them would make a quote unsavable whenever the clock is coarse.
   */
  if (mine && theirs && mine < theirs) {
    return {
      quote: null,
      action: 'kept-newer',
      reason: `the pipeline copy is newer (${theirs} vs ${mine})`,
    };
  }

  /*
   * FIELD-WISE, NOT WHOLESALE.
   *
   * `tests/paymentProgress.test.ts` states the reason, and caught the first
   * version of this function for getting it wrong: *"the two copies differ
   * elsewhere on purpose, and overwriting wholesale would discard the editor's
   * work"*. A payment route holds a quote fetched for its own purposes; saving
   * it must update what it changed without erasing a field that only ever
   * existed on the editor's copy.
   *
   * The cost is that a field DELETED by the writer stays on the pipeline copy.
   * That is the safer direction — a stale extra is visible and fixable, a
   * silently discarded edit is neither — and Stage B is where reads learn to
   * resolve the pair properly.
   */
  const merged = { ...existing, ...incoming };

  /* An agreement already recorded on the pipeline copy survives the write. */
  const stamp = acceptanceStampOf(existing);
  if (stamp) {
    return {
      quote: withAcceptanceStamp(merged, stamp),
      action: 'merged',
      reason: 'the acceptance already on the pipeline copy was kept',
    };
  }

  return { quote: merged, action: 'merged', reason: 'merged over the pipeline copy' };
}

/**
 * WHICH COPY IS THE QUOTE, when the two disagree.
 *
 * Stage B of `tasks/one-quote-not-two.md`. Writing is settled — one writer, no
 * new drift. This is the reading half, and it is the dangerous half, because
 * the two copies are read by two different audiences:
 *
 *     the customer    `GET /quotes/by-token/:token` -> `quote:<id>`
 *     the office      the editor and the PDF        -> `pipeline_<wr>.quote`
 *
 * So a quote that disagrees with itself shows one price to Eric and another to
 * the person being quoted. Measured 2026-12-13: `qt-1796768339361` held $0 on
 * the record and $2,677.50 on the pipeline copy.
 *
 * NEWER WINS, AND A DISAGREEMENT IS REPORTED RATHER THAN SWALLOWED. The point
 * is not to pick cleverly — it is to make the pair visible, so the handful of
 * records that disagree can be settled by somebody who knows which figure is
 * right. A resolver that quietly picked would hide exactly the fault it was
 * written to end.
 */
export interface QuoteResolution {
  /** The copy to read. Null when neither exists. */
  quote: any | null;
  source: 'record' | 'pipeline' | 'neither';
  /** True when both exist and differ on something that matters. */
  disagrees: boolean;
  /** What differs, for the audit and for a log line. Empty when they agree. */
  differences: string[];
}

/**
 * Fields worth comparing.
 *
 * The MONEY and the state, not every key — the two copies legitimately differ
 * on bookkeeping (`quoteSyncedAt`, `updatedAt`) and on fields one side has
 * never carried. A diff of everything would cry wolf on every quote and teach
 * everybody to ignore it.
 */
export const COMPARED_FIELDS = [
  'totalCost',
  'total',
  'preTaxTotal',
  'agreedTotal',
  'status',
  'approvalStatus',
  'laborSubtotal',
  'materialsSubtotal',
] as const;

export function resolveQuotePair(record: any, pipelineCopy: any): QuoteResolution {
  const haveRecord = Boolean(record && typeof record === 'object');
  const havePipeline = Boolean(pipelineCopy && typeof pipelineCopy === 'object');

  if (!haveRecord && !havePipeline) {
    return { quote: null, source: 'neither', disagrees: false, differences: [] };
  }
  if (!havePipeline) return { quote: record, source: 'record', disagrees: false, differences: [] };
  if (!haveRecord) return { quote: pipelineCopy, source: 'pipeline', disagrees: false, differences: [] };

  const differences: string[] = [];
  for (const field of COMPARED_FIELDS) {
    const a = record[field];
    const b = pipelineCopy[field];
    /* Absent on one side is not a disagreement: one copy carrying a field the
       other has never had is the normal state of these two records. */
    if (a === undefined || b === undefined) continue;
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      differences.push(`${field}: record ${JSON.stringify(a)} vs pipeline ${JSON.stringify(b)}`);
    }
  }

  const mine = touchedAt(record);
  const theirs = touchedAt(pipelineCopy);
  const source: 'record' | 'pipeline' = theirs > mine ? 'pipeline' : 'record';

  return {
    quote: source === 'pipeline' ? pipelineCopy : record,
    source,
    disagrees: differences.length > 0,
    differences,
  };
}

