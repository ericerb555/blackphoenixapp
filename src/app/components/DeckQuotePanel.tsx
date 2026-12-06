/**
 * Pricing the deck that has just been designed.
 *
 * WHY THIS DID NOT EXIST
 *
 * `deckQuote.ts` has been here, complete and tested, and nothing ever called
 * it. The design centre could produce a framing plan, a permit packet and a
 * build specification — and no price. So a design had to be re-estimated
 * somewhere else by hand, which is how the drawing and the quote come to
 * disagree.
 *
 * WHERE THE NUMBERS COME FROM
 *
 * Quantities are exact: they fall out of `buildMembers`, the same function the
 * 3D view and the framing plan draw. There is no estimating step and nothing to
 * disagree with.
 *
 * Money comes from the same places as every other quote in this business —
 * labour from the trade rates, margin and tax from the pricing settings, and
 * material from the vendor catalogue, falling back to figures typed here for
 * the recurring lumber and hardware lines no vendor happens to publish.
 *
 * Which of those a line came from is shown, never blurred. A vendor's published
 * price and a number somebody typed are both real and are not the same claim,
 * and anything with neither is shown as unpriced rather than quietly left out
 * of the total.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { DollarSign, Loader2, Save, AlertTriangle, Send } from 'lucide-react';
import { toast } from 'sonner';
import type { DeckModel } from '../lib/deckModel';
import { buildQuoteLines, quoteTotals, DEFAULT_QUOTE_OPTIONS, type PriceBook, type QuoteOptions } from '../lib/deckQuote';
import { supabase } from '../lib/supabase';
import { publicAnonKey } from '../utils/supabase/info';
import { publishDeckQuote } from '../lib/publishQuote';
import type { DesignLink } from './ProjectLinkPanel';
import { API_BASE_URL } from '../lib/apiConfig';

const SERVER = `${API_BASE_URL}/make-server-3eae23a6`;

async function headers() {
  const { data: { session } } = await supabase.auth.getSession();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${session?.access_token || publicAnonKey}`,
  };
}

const money = (n: number) => `$${(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const card = 'rounded-2xl border border-[#2A2A2A] bg-[#111] p-4';

export default function DeckQuotePanel({ model, link, designId, designVersion, projectName }: {
  model: DeckModel;
  /** Who and which job. Without it there is nowhere for a quote to go. */
  link: DesignLink;
  designId: string | null;
  designVersion: number | null;
  projectName?: string;
}) {
  const [publishing, setPublishing] = useState(false);
  const [quoteId, setQuoteId] = useState<string | null>(null);
  /** The quote already made from this design, if there is one. */
  const [existing, setExisting] = useState<any>(null);
  const [prices, setPrices] = useState<PriceBook>({});
  const [opts, setOpts] = useState<QuoteOptions>(DEFAULT_QUOTE_OPTIONS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  /** Which figures are the company's own and which are the standard table. */
  const [usingStandards, setUsingStandards] = useState(false);
  /**
   * The server refused the rate card and the markups, so there is no honest
   * total to show. True only for an account that is not staff.
   */
  const [basisDenied, setBasisDenied] = useState(false);
  /** Where each material price came from, so the two kinds are never blurred. */
  const [sources, setSources] = useState<Record<string, { source: string; vendor: string; priceAsOf: string | null }>>({});
  const [catalogueSize, setCatalogueSize] = useState(0);

  /**
   * Everything the money side needs, pulled together in one go.
   *
   * The labour rate for a deck is the carpentry rate — a deck is carpentry, and
   * inventing a separate "deck rate" would mean two numbers to keep in step.
   */
  useEffect(() => {
    (async () => {
      try {
        const h = await headers();
        // Material prices are not fetched here any more — they come from the
        // pricing route below, which consults the vendor catalogue first.
        const [rateRes, cfgRes] = await Promise.all([
          fetch(`${SERVER}/labor-rates/get`, { headers: h }),
          fetch(`${SERVER}/pricing-config/get`, { headers: h }),
        ]);
        /**
         * The rate card and the markups are STAFF ONLY, as of 2026-12-06.
         *
         * Eric: *"the labor rates are internal cost basis, customers shouldnt
         * see them."* Both routes answer 403 to a portal account, and this
         * screen is mounted in `design-center` with no role check — so a
         * customer reached it, and the Labour row below printed our hourly
         * rate on screen.
         *
         * A refusal must not fall through to zeros. `labourRate: 0` loses the
         * labour, and `marginPct: 0` and `taxRatePct: 0` quietly remove the
         * margin and the tax from the total — which is not an incomplete
         * quote, it is a WRONG and understated one, shown to the person least
         * able to know it is wrong. So the refusal is recorded and the money
         * block is withheld instead.
         */
        if (rateRes.status === 403 || cfgRes.status === 403) {
          setBasisDenied(true);
          return;
        }
        const rates = await rateRes.json().catch(() => ({}));
        const cfg = await cfgRes.json().catch(() => ({}));

        const carpentry = (rates?.laborRates || []).find((r: any) => String(r.id) === 'carpentry');
        const config = cfg?.config || {};
        setUsingStandards(Boolean(rates?.usingStandards || cfg?.usingStandards));
        setOpts(o => ({
          ...o,
          labourRate: Number(carpentry?.hourlyRate) || 0,
          marginPct: Number(config.profitMargin ?? 0) || 0,
          taxRatePct: Number(config.taxRate ?? 0) || 0,
        }));
      } catch {
        // A quote from quantities alone is still worth showing.
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const { lines, unpricedCount } = useMemo(
    () => buildQuoteLines(model, prices, opts),
    [model, prices, opts],
  );
  const totals = useMemo(() => quoteTotals(lines, opts), [lines, opts]);

  /**
   * Ask the server what these lines cost.
   *
   * The catalogue match runs there because that is where the matcher lives and
   * where work-request quotes already use it. A second matcher in the browser
   * would be how the same board comes to be priced two ways depending on which
   * screen asked.
   *
   * Keyed on the set of SKUs rather than on the lines themselves: dragging a
   * width slider changes every quantity and no SKU, and re-pricing on every
   * frame of that would be a request per pixel.
   */
  /**
   * Find the quote already made from this design.
   *
   * Without this, reopening a design and pressing the button would write a
   * second quote for the same job — two live quotes for one deck, and no way
   * for anyone downstream to tell which one counts. It is also what makes the
   * out-of-date warning possible, since the quote carries the design version it
   * was made from.
   */
  useEffect(() => {
    if (!designId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${SERVER}/quotes`, { headers: await headers() });
        const json = await res.json().catch(() => []);
        const all = Array.isArray(json) ? json : (json?.quotes || []);
        const mine = all
          .filter((q: any) => String(q?.designId || '') === String(designId))
          .sort((a: any, b: any) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        if (cancelled || !mine.length) return;
        setExisting(mine[0]);
        setQuoteId(String(mine[0].id));
      } catch {
        // Not knowing about an existing quote is recoverable; it only means the
        // button offers to create rather than update.
      }
    })();
    return () => { cancelled = true; };
  }, [designId]);

  /**
   * Is the quote behind the design?
   *
   * The server sets `designStale` at the moment a save moves the design past
   * the version a quote was made from, so this is read rather than recomputed.
   * The version comparison is a second check for the case where a design has
   * been saved in this session since the quote was loaded.
   */
  // Both versions are tested as numbers rather than coerced. `Number(null)` is
  // 0 — finite and smaller than every real version — so coercion would show
  // this warning permanently on any quote made before its design was saved.
  const quoteIsStale = Boolean(
    existing && (
      existing.designStale === true
      || (typeof existing.designVersion === 'number'
        && typeof designVersion === 'number'
        && existing.designVersion < designVersion)
    ),
  );

  const skuKey = useMemo(() => lines.map(l => l.sku).sort().join('|'), [lines]);
  useEffect(() => {
    if (!skuKey) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${SERVER}/quote/price-lines`, {
          method: 'POST', headers: await headers(),
          body: JSON.stringify({
            lines: lines.filter(l => l.category !== 'Labour').map(l => ({ sku: l.sku, description: l.description })),
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (cancelled || !json?.success) return;
        const next: PriceBook = {};
        const src: Record<string, {
          source: string; vendor: string; priceAsOf: string | null;
          vendorId?: string; offerId?: string; productId?: string; matchedOn?: string;
        }> = {};
        for (const p of json.priced || []) {
          if (Number(p.unitPrice) > 0) next[p.sku] = Number(p.unitPrice);
          // Everything the server said about where the number came from, kept
          // whole. The screen shows the source and the vendor; publishing needs
          // the offer and the product as well, and dropping them here would mean
          // the quote could not say what it was priced against.
          src[p.sku] = {
            source: p.source, vendor: p.vendor || '', priceAsOf: p.priceAsOf || null,
            vendorId: p.vendorId || '', offerId: p.offerId || '',
            productId: p.productId || '', matchedOn: p.matchedOn || '',
          };
        }
        setPrices(next);
        setSources(src);
        setCatalogueSize(Number(json.catalogueSize) || 0);
      } catch {
        // Quantities are still worth showing when pricing is unreachable.
      }
    })();
    return () => { cancelled = true; };
  }, [skuKey]);

  const savePrices = useCallback(async () => {
    setSaving(true);
    try {
      const res = await fetch(`${SERVER}/deck-price-book`, {
        method: 'PUT', headers: await headers(), body: JSON.stringify({ prices }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json?.error || 'Could not save prices.');
      setDirty(false);
      toast.success('Prices saved — every deck from now on uses them.');
    } catch (err: any) {
      toast.error(err?.message || 'Could not save prices.');
    } finally {
      setSaving(false);
    }
  }, [prices]);

  /**
   * Send this to the pipeline and to the customer.
   *
   * The refusals live in `publishDeckQuote` rather than in the button's
   * disabled state, because a disabled button explains nothing. A quote that
   * cannot reach the customer should say which piece is missing.
   */
  const publish = useCallback(async () => {
    setPublishing(true);
    try {
      const result = await publishDeckQuote({
        link, lines, totals, unpricedCount, designId, designVersion, projectName,
        existingQuoteId: quoteId,
        // Which offer priced each line, frozen onto the quote as it is written.
        // A sent quote has to be able to say what it was priced against.
        resolution: sources,
      });
      if (!result.ok) { toast.error(result.error || 'Could not create the quote.'); return; }
      setQuoteId(result.quoteId || null);
      // The warning has to clear on screen too, not only in the store.
      setExisting((prev: any) => ({
        ...(prev || {}), id: result.quoteId, designStale: false, designVersion,
      }));
      if (result.error) toast.warning(result.error);
      else toast.success(link.jobId
        ? 'Quote created — it is on the pipeline and in their portal.'
        : 'Quote created and sent to their portal.');
    } finally {
      setPublishing(false);
    }
  }, [link, lines, totals, unpricedCount, designId, designVersion, projectName, quoteId]);

  const setPrice = (sku: string, value: string) => {
    const n = Number(value);
    setPrices(p => ({ ...p, [sku]: Number.isFinite(n) && n >= 0 ? n : 0 }));
    setDirty(true);
  };

  if (loading) {
    return (
      <div className={`${card} flex items-center gap-2 text-sm text-gray-400`}>
        <Loader2 className="h-4 w-4 animate-spin" /> Loading your rates and prices…
      </div>
    );
  }

  if (!lines.length) {
    return (
      <div className={card}>
        <p className="text-sm text-gray-400">Set a width and a depth and the quote builds itself from the framing.</p>
      </div>
    );
  }

  const byCategory = lines.reduce<Record<string, typeof lines>>((acc, l) => {
    (acc[l.category] ||= []).push(l);
    return acc;
  }, {});

  return (
    <div className="space-y-4">
      <div className={card}>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-sm font-bold text-white">
            <DollarSign className="h-4 w-4 text-[#ea580c]" /> Quote
          </h2>
          {!basisDenied && dirty && (
            <button onClick={savePrices} disabled={saving}
              className="flex items-center gap-1.5 rounded-lg bg-[#ea580c] px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              Save prices
            </button>
          )}
        </div>

        {/*
          Said before the totals rather than after them. Somebody reading a
          number wants to know what is missing from it at the moment they read
          it, not once they have already quoted from it.
        */}
        {/* Speaks about a total, so it goes when the total does. */}
        {!basisDenied && unpricedCount > 0 && (
          <p className="mb-3 flex gap-2 rounded-lg border border-amber-500/25 bg-amber-500/5 p-2.5 text-[11px] text-amber-500/90">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {unpricedCount} {unpricedCount === 1 ? 'line has' : 'lines have'} no price yet, so the total below is
            short by whatever they cost.{' '}
            {catalogueSize === 0
              ? 'No vendor has published a catalogue yet, so type a price against each one — it is saved and every deck after this uses it.'
              : 'Nothing in the vendor catalogue matches them. Type a price against each one, or publish them to a vendor catalogue where they carry a date.'}
          </p>
        )}

        {opts.labourRate <= 0 && (
          <p className="mb-3 text-[11px] text-amber-500/90">
            No carpentry rate is set, so labour is not in this total.
          </p>
        )}

        <div className="space-y-3">
          {Object.entries(byCategory).map(([category, group]) => (
            <div key={category}>
              <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-gray-500">{category}</p>
              <div className="space-y-1">
                {group.map(l => (
                  <div key={l.sku} className="flex items-center gap-3 border-b border-white/5 pb-1 last:border-0">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs text-white">{l.description}</p>
                      <p className="truncate text-[10px] text-gray-600">
                        {l.qty} {l.unit}{l.basis ? ` · ${l.basis}` : ''}
                      </p>
                      {/*
                        A vendor's published price and a number somebody typed
                        are both real and are not the same claim. Which one this
                        is gets said on the line, not in a footnote.
                      */}
                      {sources[l.sku]?.source === 'catalogue' && (
                        <p className="truncate text-[10px] text-emerald-500/80">
                          {sources[l.sku].vendor || 'Vendor catalogue'}
                          {sources[l.sku].priceAsOf ? ` · ${String(sources[l.sku].priceAsOf).slice(0, 10)}` : ''}
                        </p>
                      )}
                      {sources[l.sku]?.source === 'your-price' && (
                        <p className="truncate text-[10px] text-gray-500">Your price</p>
                      )}
                    </div>
                    {/*
                      The quantity is the customer's to see; the money is not.
                      Note the labour branch below has no `unpriced` guard of
                      its own, so without this it printed "$0.00" for every
                      labour line once the rate card was closed.
                    */}
                    {basisDenied ? null : l.category === 'Labour' ? (
                      <span className="shrink-0 text-xs font-semibold text-[#ea580c]">{money(l.total)}</span>
                    ) : (
                      <div className="flex shrink-0 items-center gap-2">
                        <input
                          value={String(prices[l.sku] ?? '')}
                          onChange={e => setPrice(l.sku, e.target.value)}
                          inputMode="decimal" placeholder="price"
                          className={`w-20 rounded-md border bg-[#0a0a0a] px-2 py-1 text-right text-xs text-white placeholder-gray-600 focus:outline-none ${
                            l.unpriced ? 'border-amber-500/40' : 'border-[#2a2a2a] focus:border-[#ea580c]'
                          }`} />
                        <span className={`w-20 text-right text-xs font-semibold ${l.unpriced ? 'text-gray-600' : 'text-[#ea580c]'}`}>
                          {l.unpriced ? '—' : money(l.total)}
                        </span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className={card}>
        {basisDenied ? (
          /*
            NO MONEY AT ALL. Not a total, not a materials line, not a zero.
            Eric, 2026-12-06: *"they should not see any priceing unless i send
            a quote out of the design center."*
            An earlier version of this branch kept a Materials row, which was
            wrong twice over: it is pricing, and with `/quote/price-lines`
            refusing a portal account there are no material prices to add up,
            so it rendered "$0.00" — a figure that is both forbidden and false.
          */
          <div className="text-sm">
            <p className="text-sm font-semibold text-white">Your price comes from the office</p>
            <p className="mt-1 text-[11px] leading-5 text-gray-500">
              Pricing is not set on this screen. Send the design over and you
              will get a quote back with every line priced.
            </p>
          </div>
        ) : (
        <div className="space-y-1.5 text-sm">
          <Row label="Materials" value={money(totals.materials)} />
          <Row label={`Labour${opts.labourRate > 0 ? ` at ${money(opts.labourRate)}/hr` : ''}`} value={money(totals.labour)} />
          <Row label="Subtotal" value={money(totals.subtotal)} />
          <Row label={`Margin ${opts.marginPct}%`} value={money(totals.margin)} />
          <Row label={`Tax ${opts.taxRatePct}%`} value={money(totals.tax)} />
          <div className="mt-2 flex items-baseline justify-between border-t border-white/10 pt-2">
            <span className="text-sm font-bold text-white">Total</span>
            <span className="text-xl font-bold text-[#ea580c]">{money(totals.total)}</span>
          </div>
        </div>
        )}

        {/*
          The same distinction the repricing draws for work-request quotes: a
          standard figure is defensible and it is not this company's figure, and
          a quote should never let the two read alike.
        */}
        <p className="mt-3 text-[11px] text-gray-600">
          {basisDenied
            ? 'Quantities are exact. Pricing is set by Black Phoenix when a quote is sent.'
            : unpricedCount > 0
            ? `Incomplete — ${unpricedCount} unpriced ${unpricedCount === 1 ? 'line' : 'lines'} are not in this total.`
            : usingStandards
              ? 'Priced from your material prices, with standard trade rates and markups. Save your own to make them yours.'
              : 'Priced from your own material prices, trade rates and markups.'}
        </p>

        {/*
          The point of the whole stage. Until this exists the design centre is a
          calculator, and a price that reaches nothing has to be retyped
          somewhere else — which is where a drawing and a quote start to
          disagree.
        */}
        {/*
          The design has moved since this quote was made. Said plainly and left
          for a person to act on — the figure is not touched, because somebody
          may already have been shown it, and whether a change is worth
          re-quoting is a judgement rather than arithmetic.
        */}
        {quoteIsStale && (
          <p className="mt-3 flex gap-2 rounded-lg border border-amber-500/25 bg-amber-500/5 p-2.5 text-[11px] text-amber-500/90">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Quote {existing?.number || ''} was made from an earlier version of this design
            {Number.isFinite(Number(existing?.designVersion)) ? ` (v${existing.designVersion})` : ''}
            {Number.isFinite(Number(designVersion)) ? `, and the design is now v${designVersion}` : ''}.
            It still says what it said when it was sent. Update it if the change is worth re-quoting.
          </p>
        )}

        {/*
          A QUOTE IS SENT BY THE OFFICE, NEVER TAKEN FROM THIS SCREEN.
          Eric, 2026-12-06: *"they should not see any priceing unless i send a
          quote out of the design center."* The server already refuses the
          write, but leaving the button there invites a customer to press it
          and read a refusal as a fault.
        */}
        {basisDenied ? (
          <p className="mt-3 rounded-xl border border-[#2A2A2A] bg-[#0f0f0f] px-4 py-3 text-center text-[11px] leading-5 text-gray-500">
            Save the design and Black Phoenix will quote it. The quote arrives
            in your portal with every line priced.
          </p>
        ) : (<>
        <button onClick={publish} disabled={publishing}
          className={`mt-3 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 font-bold text-white transition disabled:opacity-50 ${
            quoteIsStale ? 'bg-amber-600 hover:bg-amber-500' : 'bg-[#ea580c] hover:bg-orange-500'
          }`}>
          {publishing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          {quoteIsStale ? 'Bring the quote up to date' : quoteId ? 'Update the quote' : 'Create the quote'}
        </button>

        <p className="mt-2 text-[11px] text-gray-600">
          {link.customerEmail
            ? <>Goes to the pipeline{link.jobId ? ' against this job' : ''} and to {link.customerName || 'the customer'}&apos;s portal as a draft.</>
            : <span className="text-amber-500/90">Pick a customer first — without their email a quote never reaches their portal.</span>}
        </p>
        </>)}
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between">
      <span className="text-gray-400">{label}</span>
      <span className="font-semibold text-white">{value}</span>
    </div>
  );
}
