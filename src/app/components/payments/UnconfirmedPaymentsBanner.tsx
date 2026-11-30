/**
 * Money a customer may have paid that this system never recorded.
 *
 * WHY IT IS A BANNER AND NOT A BUTTON
 *
 * Eric, 2026-11-30: "yes put the button somewhere global". The sweep already
 * existed by then, offered inside one quote's payment panel — which only helps
 * somebody who already suspects THAT job.
 *
 * The two payments that actually went missing carried no quote at all. $199 in
 * September and $79 in November were subscriptions, so no quote screen would
 * ever have mentioned them, and they sat unrecorded for ten weeks and two
 * weeks. A control you have to go and find is no use against a problem whose
 * whole character is that nobody knows to look.
 *
 * So this announces itself, and it is the reason the reading route is cheap: a
 * prefix read and a filter, no Stripe calls, so asking on every dashboard load
 * costs nothing.
 *
 * WHAT IT DOES NOT DO
 *
 * It renders NOTHING when there is nothing unresolved — the common case, and a
 * banner that says "0 unconfirmed payments" every day is a banner that gets
 * read past on the day it says 2. It also never claims a payment was taken:
 * "started and never confirmed" is exactly what the record says, and whether
 * Stripe has the money is the question the button asks rather than an answer
 * this component invents.
 */

import { useState, useEffect, useCallback } from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '../../lib/supabase';
import { publicAnonKey } from '../../utils/supabase/info';
import { API_BASE_URL } from '../../lib/apiConfig';

const SERVER = `${API_BASE_URL}/make-server-3eae23a6`;

async function headers(json = false) {
  const { data: { session } } = await supabase.auth.getSession();
  return {
    Authorization: `Bearer ${session?.access_token || publicAnonKey}`,
    ...(json ? { 'Content-Type': 'application/json' } : {}),
  };
}

const money = (n: number) =>
  Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

interface Stuck {
  count: number;
  askable: number;
  total: number;
  oldest: string | null;
  payments: Array<{
    id: string;
    chargedTotal: number;
    createdAt: string | null;
    quoteId: string | null;
    invoiceId: string | null;
    subscriptionId: string | null;
    drawLabel: string | null;
    askable: boolean;
  }>;
}

export default function UnconfirmedPaymentsBanner() {
  const [stuck, setStuck] = useState<Stuck | null>(null);
  const [asking, setAsking] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${SERVER}/payments/unconfirmed`, { headers: await headers() });
      const body = await res.json().catch(() => ({}));
      /*
       * A failed read shows nothing rather than an empty state. "Nothing is
       * stuck" and "we could not find out" are different, and only one of them
       * is reassuring — so a 403 for a non-admin, or a dead host, simply means
       * this component is absent.
       */
      setStuck(res.ok && body?.success ? (body as Stuck) : null);
    } catch {
      setStuck(null);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const ask = async () => {
    setAsking(true);
    try {
      const res = await fetch(`${SERVER}/payments/reconcile-pending`, {
        method: 'POST', headers: await headers(true), body: JSON.stringify({}),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.success) throw new Error(body?.error || `HTTP ${res.status}`);
      const settled = Number(body.settled) || 0;
      const examined = Number(body.examined) || 0;
      if (settled > 0) {
        toast.success(
          `${settled} payment${settled === 1 ? '' : 's'} confirmed and receipted`
          + ` — the customer has been emailed.`,
        );
      } else {
        /* Reported as success. "Stripe has taken none of them" is the answer
           most of the time, and a button that looks like it failed when it
           worked is a button nobody presses again. */
        toast.success(`Checked ${examined} with Stripe — none of them were paid.`);
      }
      void load();
    } catch (err: any) {
      toast.error(`Could not check with Stripe: ${err?.message || err}`);
    } finally {
      setAsking(false);
    }
  };

  /* The whole point: silent when there is nothing to say. */
  if (!stuck || !stuck.count) return null;

  const { count, total, askable, oldest } = stuck;
  const days = oldest
    ? Math.floor((Date.now() - Date.parse(oldest)) / 86400000)
    : 0;

  return (
    <div className="mb-4 rounded-2xl border border-amber-500/40 bg-amber-500/5 p-4">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-black text-amber-200">
            {count} payment{count === 1 ? '' : 's'} started and never confirmed
            {' '}&mdash; ${money(total)}
          </h3>
          <p className="mt-1 text-xs text-amber-200/70">
            {/*
              The age is the point. A checkout abandoned a minute ago is
              ordinary; one from three months ago is money that may be sitting
              in Stripe with nothing in here recording it.
            */}
            {days >= 1
              ? `The oldest is ${days} day${days === 1 ? '' : 's'} old. `
              : ''}
            A customer may have been charged for {count === 1 ? 'this' : 'these'} without
            it being recorded, which also means no receipt went out.
          </p>

          <ul className="mt-2 space-y-1">
            {stuck.payments.slice(0, 5).map((p) => (
              <li key={p.id} className="text-[11px] text-amber-200/60">
                <span className="font-bold text-amber-200/90">${money(p.chargedTotal)}</span>
                {' — '}
                {/* Named by what it was for, so it can be chased. */}
                {p.drawLabel || (p.quoteId ? 'quote payment' : p.invoiceId ? 'invoice payment'
                  : p.subscriptionId ? 'subscription' : 'payment')}
                {p.createdAt ? ` · ${new Date(p.createdAt).toLocaleDateString()}` : ''}
                {!p.askable ? ' · no Stripe session — cannot be checked automatically' : ''}
              </li>
            ))}
            {stuck.payments.length > 5 && (
              <li className="text-[11px] text-amber-200/50">
                and {stuck.payments.length - 5} more
              </li>
            )}
          </ul>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={ask}
              disabled={asking || !askable}
              title={askable
                ? 'Ask Stripe whether these were paid, and settle the ones that were'
                : 'None of these carry a Stripe session, so there is nothing to ask about'}
              className="inline-flex min-h-[36px] items-center gap-2 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-bold text-black transition hover:bg-amber-400 disabled:opacity-50"
            >
              {asking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              {asking ? 'Asking Stripe…' : 'Ask Stripe whether they were paid'}
            </button>
            {askable < count && (
              <span className="text-[11px] text-amber-200/60">
                {count - askable} of these cannot be checked automatically.
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
