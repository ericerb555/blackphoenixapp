/**
 * Taking a supplier's prices off their quote and onto ours.
 *
 * Eric, 2026-12-08: *"when a quote is started and i edit i should be able to
 * add a venders quote to update materials pricing and the ai assistant should
 * be able to read it and update materials"*
 *
 * THE SCREEN'S ONE JOB IS TO BE REFUSABLE
 *
 * Every row shows three numbers side by side — what we had, what they say, and
 * the difference — and a tick. Nothing is applied until the button is pressed,
 * and rows the server was not confident about arrive unticked with the reason
 * printed next to them. The whole safety of the feature is that a person looks
 * at the figure while the document is still in front of them.
 *
 * WHAT IT WILL NOT SHOW, AND WHY THAT IS DELIBERATE
 *
 * A control for the CUSTOMER's price. A material carries `unitCost` (what we
 * pay) and `unitPrice` (what the customer is charged) and this feature only
 * ever touches the first — our price comes from the market, not from our cost,
 * and a customer must never see the rate we negotiate. Where a vendor's cost
 * has overtaken the quoted price the row says so in red and still changes
 * nothing about the price: Eric's instruction for that case was *"take not for
 * future"*, so it is recorded for the next quote and left alone on this one.
 */
import { useEffect, useRef, useState } from 'react';
import {
  FileSearch, Loader2, AlertTriangle, ArrowRight, Check, Info, TrendingUp, TrendingDown,
} from 'lucide-react';
import { toast } from 'sonner';
import { authedHeaders } from '../../utils/authHeaders';
import { API_BASE_URL } from '../../lib/apiConfig';

const SERVER = `${API_BASE_URL}/make-server-3eae23a6`;

/** One row the server proposed. Shaped by `vendorQuoteLines.ts`. */
/**
 * WHAT THE EDITOR IS ASKED TO DO WITH A TICKED ROW.
 *
 * Eric, 2026-12-13: *"why didnt the scan read the materials and add the into
 * the correct location in the materials section with each line item?"*
 *
 * Until now it could only ever REPRICE a material already on the quote — a
 * line on the supplier's quote that was not on ours was listed under "add them
 * by hand". On a gate job quoted before the supply house priced it, that is
 * every line, which is why the feature read as not working at all.
 *
 * So an accepted row is one of two things, and the editor can tell them apart
 * by `materialId`:
 *
 *   a cost      materialId set — change what that material costs us
 *   a line      materialId null — ADD it, at cost, with the supplier stamped
 *
 * A new line goes in AT COST and carries no customer price of its own: the
 * quote's markup is a flat fraction of direct cost (`quoteCustomerPrice.ts`),
 * so the usual overhead, profit and contingency apply to it the moment it is
 * on the quote. Nothing here invents a price, and our negotiated rate still
 * never reaches the customer's copy.
 */
export type AcceptedCost =
  | { materialId: string; unitCost: number; supplier: string }
  | {
    materialId: null;
    unitCost: number;
    supplier: string;
    description: string;
    quantity: number | null;
    unit: string | null;
    sku: string | null;
  };

export interface CostProposal {
  materialId: string | null;
  materialName: string;
  theirIndex: number;
  theirDescription: string;
  sku?: string;
  unit?: string;
  quantity?: number;
  currentUnitCost: number | null;
  proposedUnitCost: number;
  delta: number | null;
  deltaPercent: number | null;
  /** Carried for comparison. Never written. */
  unitPrice: number | null;
  costExceedsPrice: boolean;
  confidence: number;
  why: string;
  preselected: boolean;
  holdReason?: string;
}

interface Reading {
  vendor: string;
  quoteNumber: string | null;
  validUntil: string | null;
  statedTotal: number | null;
  lineCount: number;
  notes: string[];
}

const dollars = (n: number | null | undefined): string =>
  n == null ? '—' : `$${n.toFixed(2)}`;

export function VendorQuotePrices({
  quoteId,
  attachmentId,
  attachmentName,
  materials,
  onApply,
  onClose,
}: {
  quoteId: string;
  attachmentId: string;
  attachmentName: string;
  /**
   * The materials as the editor currently holds them, unsaved edits included.
   *
   * Sent to the server rather than read from the store there, because the store
   * holds the quote in two shapes that are known to differ and the person is
   * looking at this one. A proposal against a list that is not on screen is a
   * tick for a material somebody just renamed.
   */
  materials: Array<{
    id?: string;
    name?: string;
    description?: string;
    unit?: string;
    quantity?: number;
    unitCost?: number;
    unitPrice?: number;
    supplier?: string;
  }>;
  /** Applies the accepted costs to the editor's own state. */
  onApply: (accepted: AcceptedCost[]) => void;
  onClose: () => void;
}) {
  const [reading, setReading] = useState<Reading | null>(null);
  const [proposals, setProposals] = useState<CostProposal[]>([]);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [applied, setApplied] = useState(false);

  /*
   * The same identity the server was given, so a tick lands on the material the
   * row was built from. A material saved without an id gets an index-derived
   * handle on BOTH sides — the server does the same thing in the same order,
   * which is why this must not be reordered between the two calls.
   */
  const withIds = materials.map((m, i) => ({ ...m, id: String(m.id || `line-${i}`) }));

  /*
   * READS ITSELF, because opening this IS the request.
   *
   * Eric, 2026-12-15: *"i add in the quote in robyn lessards quote why havent
   * you fixed it and brought the line items into the materials quote
   * section?"*. Attaching the document and then pressing a button called
   * "Read" and THEN pressing "Read the prices" is three acts for one
   * intention. The panel only mounts when somebody asked for this attachment
   * to be read, so it starts reading on mount.
   *
   * `started` guards against React running the effect twice in development —
   * the read costs money, and two calls would spend it twice.
   */
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void read();
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, []);

  const read = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `${SERVER}/quotes/${encodeURIComponent(quoteId)}/attachments/${encodeURIComponent(attachmentId)}/read-vendor-quote`,
        {
          method: 'POST',
          headers: await authedHeaders(),
          body: JSON.stringify({ materials: withIds }),
        },
      );
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        throw new Error(body?.error || `HTTP ${res.status}`);
      }
      const rows: CostProposal[] = Array.isArray(body.proposals) ? body.proposals : [];
      setReading(body.reading || null);
      setProposals(rows);
      setChosen(new Set(rows.filter((p) => p.preselected && p.materialId).map((p) => p.theirIndex)));
      if (!rows.length) {
        setError('Nothing on that document matched a material on this quote.');
      }
    } catch (err: any) {
      setError(err?.message || 'That could not be read.');
    } finally {
      setBusy(false);
    }
  };

  const toggle = (theirIndex: number) => {
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(theirIndex)) next.delete(theirIndex); else next.add(theirIndex);
      return next;
    });
  };

  const accepted = proposals.filter((p) => chosen.has(p.theirIndex));
  const acceptedCosts = accepted.filter((p) => p.materialId);
  const acceptedLines = accepted.filter((p) => !p.materialId);

  const apply = async () => {
    if (!accepted.length) return;
    setBusy(true);

    /*
     * The editor is updated FIRST, and that order is deliberate. The costs are
     * what Eric asked for; recording them for next time is the extra. If the
     * record fails he should still have the prices, told plainly that the
     * second half did not happen — not lose both to one failed request.
     */
    onApply(accepted.map((p) => (p.materialId
      ? {
        materialId: p.materialId,
        unitCost: p.proposedUnitCost,
        supplier: reading?.vendor || '',
      }
      : {
        /* A line to ADD. Everything the supplier's quote says about it, so the
           editor does not have to guess a name or a unit. */
        materialId: null as null,
        unitCost: p.proposedUnitCost,
        supplier: reading?.vendor || '',
        description: p.theirDescription,
        quantity: p.quantity ?? null,
        unit: p.unit ?? null,
        sku: p.sku ?? null,
      })));
    setApplied(true);

    try {
      const res = await fetch(
        `${SERVER}/quotes/${encodeURIComponent(quoteId)}/vendor-quote-accepted`,
        {
          method: 'POST',
          headers: await authedHeaders(),
          body: JSON.stringify({ accepted, vendor: reading?.vendor || '' }),
        },
      );
      const body = await res.json().catch(() => null);
      const squeezed = Array.isArray(body?.varianceNotes) ? body.varianceNotes.length : 0;
      const said = [
        acceptedCosts.length ? `${acceptedCosts.length} cost${acceptedCosts.length === 1 ? '' : 's'} updated` : '',
        acceptedLines.length ? `${acceptedLines.length} line${acceptedLines.length === 1 ? '' : 's'} added` : '',
      ].filter(Boolean).join(' and ');
      toast.success(
        `${said} on the quote.`,
        {
          description: squeezed
            ? `${squeezed} line${squeezed === 1 ? '' : 's'} now cost at least what the customer is charged — noted, and the customer's price was left alone.`
            : "Save the quote to keep them. The customer's prices were not changed.",
        },
      );
    } catch {
      toast.warning('The costs are on the quote, but the note for next time was not saved.');
    } finally {
      setBusy(false);
    }
  };

  /* ── before it has been read ──────────────────────────────────────────── */

  if (!reading && !proposals.length) {
    return (
      <div className="bg-black/40 border border-blue-700/50 rounded-lg p-4 space-y-3">
        <div className="flex items-start gap-3">
          <FileSearch className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white">Read the prices off {attachmentName}</p>
            <p className="text-xs text-gray-400 mt-1">
              The assistant reads their lines, matches them to the materials on this quote and
              shows you what each one would change. Nothing is applied until you say so, and
              the customer&apos;s prices are never touched.
            </p>
          </div>
        </div>

        {error && (
          <p className="text-xs text-red-300 flex items-start gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            {error}
          </p>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={read}
            disabled={busy || !withIds.length}
            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileSearch className="w-3.5 h-3.5" />}
            {busy ? 'Reading…' : 'Read prices'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 text-xs rounded-lg"
          >
            Cancel
          </button>
        </div>

        {!withIds.length && (
          <p className="text-xs text-amber-300">
            Add the materials to this quote first — there is nothing to price against yet.
          </p>
        )}
      </div>
    );
  }

  /* ── the proposals ────────────────────────────────────────────────────── */

  const matched = proposals.filter((p) => p.materialId);
  const brandNew = proposals.filter((p) => !p.materialId);

  return (
    <div className="bg-black/40 border border-blue-700/50 rounded-lg p-4 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-white truncate">
            {reading?.vendor || 'Their quote'}
            {reading?.quoteNumber ? <span className="text-gray-400 font-normal"> · {reading.quoteNumber}</span> : null}
          </p>
          <p className="text-xs text-gray-400 mt-0.5">
            {reading?.lineCount ?? 0} line{(reading?.lineCount ?? 0) === 1 ? '' : 's'} read
            {reading?.statedTotal != null ? ` · their total ${dollars(reading.statedTotal)}` : ''}
            {reading?.validUntil ? ` · good until ${reading.validUntil}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="px-2.5 py-1 bg-gray-800 hover:bg-gray-700 text-gray-300 text-xs rounded-lg shrink-0"
        >
          {applied ? 'Done' : 'Close'}
        </button>
      </div>

      {!!reading?.notes?.length && (
        <ul className="space-y-1">
          {reading.notes.map((note, i) => (
            <li key={i} className="text-xs text-amber-300 flex items-start gap-1.5">
              <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{note}</span>
            </li>
          ))}
        </ul>
      )}

      {error && <p className="text-xs text-red-300">{error}</p>}

      {/* ── matched rows ─────────────────────────────────────────────────── */}

      {!!matched.length && (
        <div className="space-y-2">
          {matched.map((p) => {
            const ticked = chosen.has(p.theirIndex);
            const up = (p.delta ?? 0) > 0;
            return (
              <label
                key={p.theirIndex}
                className={`block rounded-lg border p-3 cursor-pointer transition-colors ${
                  ticked ? 'border-blue-600/70 bg-blue-950/20' : 'border-gray-700 bg-black/20'
                }`}
              >
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={ticked}
                    onChange={() => toggle(p.theirIndex)}
                    disabled={applied}
                    className="mt-1 w-4 h-4 accent-blue-500 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-white font-medium truncate">{p.materialName}</p>
                    <p className="text-xs text-gray-400 truncate">
                      their line: {p.theirDescription}
                      {p.sku ? ` · ${p.sku}` : ''}
                      {p.unit ? ` · per ${p.unit}` : ''}
                    </p>

                    <div className="flex items-center gap-2 mt-1.5 text-xs flex-wrap">
                      <span className="text-gray-400">{dollars(p.currentUnitCost)}</span>
                      <ArrowRight className="w-3 h-3 text-gray-500" />
                      <span className="text-white font-semibold">{dollars(p.proposedUnitCost)}</span>
                      {p.deltaPercent != null && (
                        <span className={`flex items-center gap-0.5 ${up ? 'text-red-300' : 'text-green-300'}`}>
                          {up ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                          {up ? '+' : ''}{p.deltaPercent}%
                        </span>
                      )}
                      {p.unitPrice != null && (
                        <span className="text-gray-500">
                          charged at {dollars(p.unitPrice)}
                        </span>
                      )}
                    </div>

                    {/*
                      * The margin warning. Red, and it explicitly says the
                      * customer's price is not being changed — otherwise the
                      * obvious reading of a red row is that something has been
                      * done about it.
                      */}
                    {p.costExceedsPrice && (
                      <p className="text-xs text-red-300 mt-1.5 flex items-start gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>
                          This now costs at least what the customer is being charged. Taking it
                          does not change their price — it is noted so the next quote can be
                          priced higher.
                        </span>
                      </p>
                    )}

                    {p.holdReason && (
                      <p className="text-xs text-amber-300 mt-1.5 flex items-start gap-1.5">
                        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{p.holdReason}</span>
                      </p>
                    )}

                    {p.why && !p.holdReason && (
                      <p className="text-xs text-gray-500 mt-1">{p.why}</p>
                    )}
                  </div>
                </div>
              </label>
            );
          })}
        </div>
      )}

      {/* ── their lines that matched nothing ─────────────────────────────── */}

      {!!brandNew.length && (
        <div className="border-t border-gray-700 pt-3 space-y-2">
          <p className="text-xs font-semibold text-gray-300">
            On their quote and not on ours — {brandNew.length} line{brandNew.length === 1 ? '' : 's'}
          </p>
          {/*
            TICKABLE, AND NEVER PRE-TICKED.

            Eric, 2026-12-13: *"why didnt the scan read the materials and add
            the into the correct location in the materials section with each
            line item?"*. These used to be a read-only list with "add them by
            hand if they belong" written underneath — and on a job quoted
            before the supply house priced it, that is every line.

            Still unticked when they arrive, for the reason `preselect` gives:
            adding a line changes what we are OFFERING TO BUILD, which is a
            different decision from correcting what something costs. It goes on
            at cost; the quote's markup prices it.
          */}
          <p className="text-xs text-gray-500 mb-1">
            Tick the ones that belong on this job. They go on at cost — the quote&apos;s markup
            prices them, and the customer never sees our rate.
          </p>
          {brandNew.map((p) => {
            const ticked = chosen.has(p.theirIndex);
            return (
              <label
                key={p.theirIndex}
                className={`block rounded-lg border p-3 cursor-pointer transition-colors ${
                  ticked ? 'border-emerald-600/70 bg-emerald-950/20' : 'border-gray-700 bg-black/20'
                }`}
              >
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={ticked}
                    onChange={() => toggle(p.theirIndex)}
                    disabled={applied}
                    className="mt-1 w-4 h-4 accent-emerald-500 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-white font-medium truncate">{p.theirDescription}</p>
                    <p className="text-xs text-gray-400">
                      {p.quantity ? `${p.quantity}${p.unit ? ` ${p.unit}` : ''} · ` : ''}
                      {dollars(p.proposedUnitCost)}{p.unit ? ` per ${p.unit}` : ' each'}
                      {p.sku ? ` · ${p.sku}` : ''}
                    </p>
                    {p.holdReason && (
                      <p className="text-xs text-amber-300 mt-1.5 flex items-start gap-1.5">
                        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{p.holdReason}</span>
                      </p>
                    )}
                  </div>
                </div>
              </label>
            );
          })}
        </div>
      )}

      {/* ── apply ───────────────────────────────────────────────────────── */}

      {!applied ? (
        <div className="flex items-center justify-between gap-3 border-t border-gray-700 pt-3">
          <p className="text-xs text-gray-400">
            {accepted.length
              ? `${[
                acceptedCosts.length ? `${acceptedCosts.length} cost${acceptedCosts.length === 1 ? '' : 's'} will change` : '',
                acceptedLines.length ? `${acceptedLines.length} line${acceptedLines.length === 1 ? '' : 's'} will be added at cost` : '',
              ].filter(Boolean).join(', ')}. The customer's prices are not set from this.`
              : 'Tick what to take.'}
          </p>
          <button
            type="button"
            onClick={apply}
            disabled={busy || !accepted.length}
            className="px-3 py-1.5 bg-green-600 hover:bg-green-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 shrink-0"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
            {acceptedLines.length && !acceptedCosts.length ? 'Add to materials' : 'Apply to the quote'}
          </button>
        </div>
      ) : (
        <p className="text-xs text-green-300 border-t border-gray-700 pt-3 flex items-start gap-1.5">
          <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>
            On the quote. <strong>Save the quote</strong> to keep it.
          </span>
        </p>
      )}
    </div>
  );
}
