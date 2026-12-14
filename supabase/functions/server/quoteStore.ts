/**
 * SAVING A QUOTE, to both of the records it lives in.
 *
 * The decision about the pipeline copy — newer wins, an agreement is never
 * lost — is `resolvePipelineQuote` in `quoteMerge.ts`, which is pure and
 * tested. This is the part that touches the store.
 */
import * as kv from "./kv_store.tsx";
import { resolvePipelineQuote, type QuoteWriteAction } from "./quoteMerge.ts";

const str = (v: unknown): string => String(v ?? '').trim();

/**
 * Save a quote to BOTH records.
 *
 * Replaces `kv.set(\`quote:${id}\`, quote)` everywhere. The work request is
 * read off the quote, so no caller has to pass it and no caller can forget it.
 *
 * The pipeline row is never CREATED here. A quote existing does not mean an
 * opportunity should appear on the board, and inventing one is how a deleted
 * job comes back.
 */
export async function writeQuote(
  id: string,
  quote: any,
  /**
   * `mirror: false` — write only `quote:<id>`, because this caller mirrors the
   * other copy itself.
   *
   * `settleQuotePayment` is the case. It carries ONLY `paymentSchedule` across,
   * deliberately: *"the two copies differ elsewhere on purpose, and overwriting
   * wholesale would discard the editor's work"*
   * (`tests/paymentProgress.test.ts`). A route that has thought harder than
   * this function about which fields may travel should keep doing so.
   */
  options?: { workRequestId?: string; mirror?: boolean },
): Promise<{ action: QuoteWriteAction; reason: string; pipelineKey: string | null }> {
  const quoteId = str(id) || str(quote?.id);
  if (!quoteId) throw new Error('writeQuote needs a quote id.');

  /* Every write is dated, so newer-wins has something to compare. A writer
     that sets its own `updatedAt` keeps it. */
  const dated = { ...quote, id: quote?.id ?? quoteId, updatedAt: str(quote?.updatedAt) || new Date().toISOString() };

  await kv.set(`quote:${quoteId}`, dated);

  if (options?.mirror === false) {
    return { action: 'no-row', reason: 'the caller mirrors the pipeline copy itself', pipelineKey: null };
  }

  const wrId = str(options?.workRequestId) || str(quote?.workRequestId);
  if (!wrId) return { action: 'no-row', reason: 'the quote names no work request', pipelineKey: null };

  const pipelineKey = `pipeline_${wrId}`;
  const row = await kv.get(pipelineKey).catch(() => null) as any;
  if (!row || typeof row !== 'object') {
    return { action: 'no-row', reason: 'no pipeline row for that work request', pipelineKey: null };
  }

  const decision = resolvePipelineQuote(row.quote, dated);
  if (!decision.quote) {
    console.log(`[quotes] ${quoteId}: pipeline copy left alone — ${decision.reason}`);
    return { action: decision.action, reason: decision.reason, pipelineKey };
  }

  await kv.set(pipelineKey, {
    ...row,
    quote: decision.quote,
    quoteSyncedAt: dated.updatedAt,
    updatedAt: dated.updatedAt,
  });
  return { action: decision.action, reason: decision.reason, pipelineKey };
}
