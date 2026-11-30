/**
 * Show what a card payment will cost, take the agreement, then charge.
 *
 * Eric, 2026-11-30: "yes always consent/ approval before payment".
 *
 * WHY THIS IS SHARED AND NOT FIVE COPIES
 *
 * Four screens start a card payment — the customer portal (a quote deposit
 * and two invoice buttons), the invoices page, and the crew tip card — and
 * `payments/create-checkout` now refuses a card charge without an agreement
 * to the surcharge. Writing the two-step into each screen would be four
 * chances to get a money dialog subtly wrong, and four places to fix when the
 * fee changes again. It changed today.
 *
 * HOW IT WORKS. `start(body)` posts the caller's own request body with
 * `preview: true`, which prices the payment and creates NOTHING — no payment
 * record, no Stripe session. The figures that come back are displayed, the
 * customer ticks a box naming the fee and the total, and only then is the
 * same body posted again with `cardFeeConsent`.
 *
 * THE PAGE NEVER COMPUTES THE FEE. Every figure in the dialog came from the
 * server, because a browser working out its own 2.9% + 30c could show one
 * number while another was charged — and the agreement has to be to the one
 * that will be taken.
 *
 * A PAYMENT WITH NO FEE IS NOT INTERRUPTED. Bank transfer, or any route that
 * resolves to no surcharge, goes straight through: there is nothing to agree
 * to, and a confirmation step for a zero fee teaches people to click past
 * confirmations.
 */
import { useCallback, useState } from 'react';
import { toast } from 'sonner';
import { API_BASE_URL } from '../../lib/apiConfig';

interface FeeQuote {
  label: string;
  amount: number;
  tip: number;
  cardFee: number;
  chargedTotal: number;
  cardFeeLabel: string;
  feeApplies: boolean;
}

export interface CardFeeConsentOptions {
  /** Where to post. Defaults to the services checkout. */
  path?: string;
  /** Headers, resolved per call — a session token must not be captured once. */
  headers: () => Promise<Record<string, string>> | Record<string, string>;
}

export function useCardFeeConsent({ path, headers }: CardFeeConsentOptions) {
  const url = `${API_BASE_URL}/make-server-3eae23a6${path || '/payments/create-checkout'}`;
  const [pending, setPending] = useState<Record<string, unknown> | null>(null);
  const [quote, setQuote] = useState<FeeQuote | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);

  /** Post the real request and follow Stripe's URL. */
  const charge = useCallback(async (body: Record<string, unknown>, feeApplies: boolean, shownTotal: number) => {
    setBusy(true);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await headers()) },
        body: JSON.stringify({
          ...body,
          ...(feeApplies ? { cardFeeConsent: { agreed: true, shownTotal } } : {}),
        }),
      });
      const data = await res.json().catch(() => ({} as any));
      const next = data.checkoutUrl || data.url;
      if (next) { window.location.assign(next); return; }
      toast.error(data.error || 'Unable to start secure checkout.');
    } catch (error: any) {
      toast.error(error?.message || 'Unable to reach the payment service.');
    } finally {
      setBusy(false);
    }
  }, [url, headers]);

  /** Step one: ask what it costs. Nothing is created. */
  const start = useCallback(async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await headers()) },
        body: JSON.stringify({ ...body, preview: true }),
      });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok || !data?.success) {
        toast.error(data?.error || 'We could not work out that payment just now.');
        return;
      }
      const q: FeeQuote = {
        label: String(data.label || 'Payment'),
        amount: Number(data.amount) || 0,
        tip: Number(data.tip) || 0,
        cardFee: Number(data.cardFee) || 0,
        chargedTotal: Number(data.chargedTotal) || 0,
        cardFeeLabel: String(data.cardFeeLabel || ''),
        feeApplies: data.feeApplies === true,
      };
      /* Nothing to agree to — do not make them click through a dialog that
         says the fee is zero. */
      if (!q.feeApplies) { await charge(body, false, q.chargedTotal); return; }
      setAgreed(false);
      setQuote(q);
      setPending(body);
    } catch (error: any) {
      toast.error(error?.message || 'We could not reach the payment service just now.');
    } finally {
      setBusy(false);
    }
  }, [url, headers, charge]);

  const close = useCallback(() => { setQuote(null); setPending(null); setAgreed(false); }, []);

  const dialog = quote ? (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 p-4 sm:items-center">
      <div className="w-full max-w-md rounded-2xl border border-[#2A2A2A] bg-[#121212] p-5 sm:p-6">
        <h3 className="text-lg font-bold text-white">{quote.label}</h3>
        <p className="mt-1 text-sm text-gray-400">Here is exactly what will be charged.</p>

        <dl className="mt-4 space-y-2 text-sm">
          {quote.amount > 0 && (
            <div className="flex items-center justify-between gap-4">
              <dt className="text-gray-400">{quote.label}</dt>
              <dd className="font-semibold tabular-nums text-white">${quote.amount.toFixed(2)}</dd>
            </div>
          )}
          {quote.tip > 0 && (
            <div className="flex items-center justify-between gap-4">
              <dt className="text-gray-400">Tip for the crew</dt>
              <dd className="font-semibold tabular-nums text-white">${quote.tip.toFixed(2)}</dd>
            </div>
          )}
          <div className="flex items-center justify-between gap-4">
            <dt className="text-gray-400">Card processing fee ({quote.cardFeeLabel})</dt>
            <dd className="font-semibold tabular-nums text-white">${quote.cardFee.toFixed(2)}</dd>
          </div>
          <div className="flex items-center justify-between gap-4 border-t border-[#2A2A2A] pt-2">
            <dt className="font-bold text-white">Total charged today</dt>
            <dd className="text-lg font-bold tabular-nums text-[#ea580c]">${quote.chargedTotal.toFixed(2)}</dd>
          </div>
        </dl>

        <label className="mt-4 flex items-start gap-3 rounded-xl border border-[#2A2A2A] bg-[#0A0A0A] p-3">
          <input
            id="card-fee-consent-shared"
            type="checkbox"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
            className="mt-0.5 h-5 w-5 flex-shrink-0 accent-[#ea580c]"
          />
          <span className="text-sm text-gray-300">
            I agree to pay the ${quote.cardFee.toFixed(2)} card processing fee ({quote.cardFeeLabel}),
            making ${quote.chargedTotal.toFixed(2)} in total.
          </span>
        </label>
        {/* The notice promises an alternative, so the dialog names it. A
            surcharge with no way to avoid it is what the networks object to. */}
        <p className="mt-2 text-xs text-gray-500">
          Paying by cash or check instead carries no fee — just let us know.
        </p>

        <div className="mt-5 flex flex-col gap-2 sm:flex-row-reverse">
          <button
            onClick={() => { if (pending) void charge(pending, true, quote.chargedTotal); }}
            disabled={busy || !agreed}
            className="min-h-11 flex-1 rounded-xl bg-gradient-to-r from-orange-600 to-orange-700 px-6 py-3 font-bold text-white transition hover:from-orange-500 hover:to-orange-600 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? 'Opening secure checkout…' : `Pay $${quote.chargedTotal.toFixed(2)}`}
          </button>
          <button
            onClick={close}
            disabled={busy}
            className="min-h-11 rounded-xl border border-[#2A2A2A] px-5 py-3 font-semibold text-gray-300 transition hover:border-gray-500 disabled:opacity-50"
          >
            Cancel
          </button>
        </div>

        <p className="mt-3 text-center text-xs text-gray-500">
          Payment is taken by Stripe. We never see your card details.
        </p>
      </div>
    </div>
  ) : null;

  return { start, dialog, busy };
}
