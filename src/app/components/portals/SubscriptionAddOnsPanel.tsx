/**
 * What you pay, and what you could add to it.
 *
 * WHY THIS EXISTS
 *
 * Eric's sentence, when he stopped the Stripe work to settle the shape:
 *
 *   "there will be add on in the portals that can increase the monthly
 *    subscriptions depending on what the user wants."
 *
 * Everything needed to honour that was already built and tested on the server
 * — `subscriptionTotalCents`, `addOnsForTier`, a checkout that validates
 * against the catalogue, and a route that adds one extra to a live
 * subscription. None of it had a caller. So a subscriber could not see their
 * monthly figure, could not see what was available to them, and could not add
 * anything. This is the missing screen, and only the screen: no pricing
 * decision is made here.
 *
 * EVERY NUMBER COMES FROM THE SERVER
 *
 * The figures are read from `/my-plan`, which computes them from records the
 * server owns. The one number computed in this file is the PREVIEW of a new
 * total while boxes are being ticked, and it is display only — `/plan-add-on`
 * recomputes from the catalogue when the button is actually pressed, because a
 * total that arrived from a browser is a number the customer can edit.
 *
 * IT FAILS CLOSED
 *
 * Anything that cannot be read leaves the panel showing nothing purchasable
 * rather than a guessed price or an enabled button. A subscriber seeing no
 * extras is a worse screen than one who is charged for something the panel
 * mispriced.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Plus, Check, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '../../lib/supabase';
import { API_BASE_URL } from '../../lib/apiConfig';
import { ACTION_QUIET, ACTION_DANGER } from '../../lib/actionButtons';

const API = `${API_BASE_URL}/make-server-3eae23a6`;

interface AvailableAddOn {
  id: string;
  name: string;
  blurb?: string;
  features?: string[];
  priceCents?: number;
  interval?: string;
  included: boolean;
  purchasable: boolean;
  perUnit?: boolean;
}

interface MyPlan {
  entitlement?: { source?: string; level?: string; endsAt?: string | null };
  tier?: { id?: string; name?: string } | null;
  addOns?: string[];
  available?: AvailableAddOn[];
  monthlyTotalCents?: number | null;
  /* Whether this plan can be stopped, and whether it already has been. The
     server answers both — a trial has nothing to cancel, and a button offered
     there would fail on press. */
  cancellation?: {
    canCancel?: boolean;
    scheduled?: boolean;
    requestedAt?: string | null;
    endsAt?: string | null;
  };
  totalBasis?: 'subscription' | 'trial' | 'free';
}

const money = (cents: number | null | undefined): string =>
  typeof cents === 'number' && Number.isFinite(cents)
    ? `$${(cents / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : '—';

export default function SubscriptionAddOnsPanel() {
  const [plan, setPlan] = useState<MyPlan | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [ticked, setTicked] = useState<string[]>([]);
  const [buying, setBuying] = useState<string | null>(null);
  /* Stopping the plan, and changing your mind about stopping it. */
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('not signed in');
      const res = await fetch(`${API}/my-plan`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(`my-plan ${res.status}`);
      setPlan(await res.json());
      setFailed(false);
    } catch (error) {
      // Fails closed: no catalogue, no buttons, and the panel says so.
      console.warn('[SubscriptionAddOns] Could not read the plan:', error);
      setPlan(null);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const held = plan?.addOns || [];
  const available = plan?.available || [];
  const extras = available.filter((a) => !a.included && !held.includes(a.id));

  /**
   * The preview figure, for display while boxes are being ticked.
   *
   * Per-unit extras are deliberately left OUT of the arithmetic: their price
   * is per unit covered and the count comes from the platform's own records,
   * so adding one price would state a total that is wrong for every account
   * with more than one unit. They are shown, priced per unit, and called out.
   */
  const previewCents = useMemo(() => {
    if (typeof plan?.monthlyTotalCents !== 'number') return null;
    const chosen = extras.filter((a) => ticked.includes(a.id) && !a.perUnit);
    return chosen.reduce((sum, a) => sum + Math.max(0, Number(a.priceCents || 0)), plan.monthlyTotalCents);
  }, [plan?.monthlyTotalCents, extras, ticked]);

  const addOne = async (addOn: AvailableAddOn) => {
    setBuying(addOn.id);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Sign in to change your subscription.');
      const res = await fetch(`${API}/plan-add-on`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ addOnId: addOn.id }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || 'That could not be added.');
      toast.success(`${addOn.name} added to your subscription.`);
      setTicked([]);
      await load();
    } catch (error: any) {
      toast.error(error?.message || 'That could not be added.');
    } finally {
      setBuying(null);
    }
  };

  /**
   * STOP THE PLAN, AT THE END OF WHAT THEY PAID FOR.
   *
   * Eric, 2026-11-30: *"fix the cancellation issue"*. Until this there was no
   * way for a subscriber to stop a charge from inside the app at all, which
   * sends them to their bank instead — and a chargeback on a subscription is
   * the one Stripe is least forgiving about.
   *
   * Two steps on purpose. The first press asks, the second does it: this is
   * the one control on the screen that cannot be undone by pressing it again,
   * and a mis-tap on a phone should not end somebody's plan.
   *
   * The date comes back from the server, which got it from Stripe. The page
   * does not work out when access ends — the period end is Stripe's fact, and
   * a page that guessed it would eventually tell somebody the wrong day.
   */
  const stopPlan = async () => {
    setCancelBusy(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Sign in again, then try that once more.');
      const res = await fetch(`${API}/plan/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: '{}',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) throw new Error(data?.error || 'That did not go through.');
      const until = data.endsAt ? new Date(data.endsAt).toLocaleDateString() : null;
      toast.success(
        until ? `Cancelled. You keep your plan until ${until}.` : 'Cancelled at the end of this period.',
      );
      setConfirmingCancel(false);
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'Could not cancel that plan.', { duration: 8000 });
    } finally {
      setCancelBusy(false);
    }
  };

  /** They changed their mind before it ran out, and Stripe still has it open. */
  const keepPlan = async () => {
    setCancelBusy(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error('Sign in again, then try that once more.');
      const res = await fetch(`${API}/plan/resume`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: '{}',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) throw new Error(data?.error || 'That did not go through.');
      toast.success('Your plan is staying on.');
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'Could not resume that plan.', { duration: 8000 });
    } finally {
      setCancelBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-xl border border-[#2A2A2A] bg-[#1A1A1A] p-6">
        <div className="flex items-center gap-2 text-sm text-gray-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Reading your subscription…
        </div>
      </div>
    );
  }

  if (failed) {
    return (
      <div className="rounded-xl border border-[#2A2A2A] bg-[#1A1A1A] p-6">
        <h3 className="font-bold text-white">Add-ons</h3>
        <p className="mt-2 flex items-start gap-2 text-sm text-amber-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            We could not read your subscription just now, so nothing is shown rather
            than a figure we are not sure of. Refresh, or contact us if it persists.
          </span>
        </p>
      </div>
    );
  }

  const basis = plan?.totalBasis || 'free';

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-[#2A2A2A] bg-[#1A1A1A] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 className="font-bold text-white">What you are billed</h3>
            <p className="mt-1 text-sm text-gray-400">
              {basis === 'subscription' && 'Your plan plus the extras you have added.'}
              {basis === 'trial'
                && 'Nothing is being charged during your trial — every extra is included until it ends.'}
              {basis === 'free' && 'You are on the free plan. Nothing is being charged.'}
            </p>
          </div>
          <div className="text-right">
            {/*
              A trialist is shown no figure rather than "$0.00". They owe
              nothing today, and their real monthly figure depends on the tier
              they convert to, which they have not chosen yet — so a zero here
              would teach them the wrong number for the day the clock stops.
            */}
            <p className="text-3xl font-bold tabular-nums text-white">
              {basis === 'subscription' ? money(plan?.monthlyTotalCents) : '—'}
            </p>
            <p className="text-sm text-gray-400">
              {basis === 'subscription' ? 'per month' : 'no monthly charge yet'}
            </p>
          </div>
        </div>

        {previewCents !== null && previewCents !== plan?.monthlyTotalCents && (
          <p className="mt-4 rounded-lg border border-orange-500/30 bg-orange-500/5 px-4 py-3 text-sm text-orange-200">
            With what you have ticked, your monthly total would be{' '}
            <strong className="tabular-nums">{money(previewCents)}</strong>. Nothing changes
            until you add it.
          </p>
        )}

        {/*
          ALREADY CANCELLED: what they have, and until when.

          Shown before the cancel control and in place of it, because somebody
          who cancels and sees the same button again assumes it did not work
          and cancels again through their bank.
        */}
        {plan?.cancellation?.scheduled && (
          <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3">
            <p className="text-sm font-bold text-amber-200">
              This plan is set to stop
              {plan.cancellation.endsAt
                ? ` on ${new Date(plan.cancellation.endsAt).toLocaleDateString()}`
                : ' at the end of this billing period'}.
            </p>
            <p className="mt-1 text-xs text-amber-200/80">
              Nothing more will be charged. You keep everything on the plan until then.
            </p>
            <button
              onClick={() => void keepPlan()}
              disabled={cancelBusy}
              className={`mt-3 ${ACTION_QUIET}`}
            >
              {cancelBusy ? 'Just a moment…' : 'Keep my plan'}
            </button>
          </div>
        )}

        {/*
          THE CANCEL CONTROL, offered only when there is something to cancel.

          `canCancel` is the server's answer: a trial or a hand-placed grant has
          no Stripe subscription behind it, and a button there would fail on
          press. Two steps, because this is the one control on this screen that
          pressing again does not undo.
        */}
        {plan?.cancellation?.canCancel && !plan?.cancellation?.scheduled && (
          <div className="mt-4 border-t border-[#2A2A2A] pt-4">
            {!confirmingCancel ? (
              <button
                onClick={() => setConfirmingCancel(true)}
                className="text-xs font-bold text-gray-400 underline underline-offset-4 hover:text-white"
              >
                Cancel my plan
              </button>
            ) : (
              <div className="rounded-lg border border-red-500/30 bg-red-500/5 px-4 py-3">
                <p className="text-sm font-bold text-white">Stop this plan?</p>
                <p className="mt-1 text-xs text-gray-300">
                  You keep it until the end of the period you have already paid for, and
                  nothing is charged after that. Your add-ons stop with it.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    onClick={() => void stopPlan()}
                    disabled={cancelBusy}
                    className={ACTION_DANGER}
                  >
                    {cancelBusy ? 'Cancelling…' : 'Yes, cancel it'}
                  </button>
                  <button
                    onClick={() => setConfirmingCancel(false)}
                    disabled={cancelBusy}
                    className={ACTION_QUIET}
                  >
                    Keep it
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-[#2A2A2A] bg-[#1A1A1A] p-6">
        <h3 className="font-bold text-white">Add-ons</h3>
        <p className="mt-1 mb-5 text-sm text-gray-400">
          Extras available on your plan. Each one raises your monthly figure by its
          own price.
        </p>

        {available.length === 0 && (
          <p className="text-sm text-gray-500">
            There are no add-ons published for your plan yet.
          </p>
        )}

        <div className="space-y-3">
          {available.map((addOn) => {
            const isHeld = addOn.included || held.includes(addOn.id);
            const isTicked = ticked.includes(addOn.id);
            return (
              <div
                key={addOn.id}
                className={`rounded-lg border p-4 ${
                  isTicked ? 'border-orange-500/40 bg-orange-500/5' : 'border-[#2A2A2A] bg-[#0F0F0F]'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-white">{addOn.name}</span>
                      {addOn.included && (
                        <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-emerald-200">
                          Included
                        </span>
                      )}
                      {!addOn.included && held.includes(addOn.id) && (
                        <span className="rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-sky-200">
                          On your plan
                        </span>
                      )}
                    </div>
                    {addOn.blurb && <p className="mt-1 text-sm text-gray-400">{addOn.blurb}</p>}
                  </div>

                  <div className="text-right">
                    <p className="tabular-nums font-bold text-white">
                      {addOn.included ? 'No extra cost' : money(addOn.priceCents)}
                    </p>
                    {/*
                      Per-unit pricing is stated rather than shown as a flat
                      figure. A four-unit house and a hundred-and-twenty-unit
                      block do not cost the same, and the count comes from our
                      records, not from the customer.
                    */}
                    {!addOn.included && addOn.perUnit && (
                      <p className="text-xs text-gray-500">per unit covered, per month</p>
                    )}
                    {!addOn.included && !addOn.perUnit && addOn.priceCents ? (
                      <p className="text-xs text-gray-500">per month</p>
                    ) : null}
                  </div>
                </div>

                {!isHeld && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <label className="flex cursor-pointer items-center gap-2 text-sm text-gray-300">
                      <input
                        type="checkbox"
                        checked={isTicked}
                        onChange={() => setTicked((cur) =>
                          cur.includes(addOn.id) ? cur.filter((id) => id !== addOn.id) : [...cur, addOn.id])}
                        className="h-4 w-4 rounded border-white/20 bg-black/50 text-[#ea580c] focus:ring-[#ea580c] focus:ring-offset-0"
                      />
                      See what it would cost
                    </label>
                    <button
                      type="button"
                      disabled={buying === addOn.id || basis !== 'subscription'}
                      onClick={() => addOne(addOn)}
                      title={basis !== 'subscription'
                        ? 'Choose a plan first — add-ons attach to a paid subscription.'
                        : undefined}
                      className="ml-auto flex items-center gap-2 rounded-lg bg-[#ea580c] px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-[#dc2626] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {buying === addOn.id
                        ? <Loader2 className="h-4 w-4 animate-spin" />
                        : <Plus className="h-4 w-4" />}
                      Add to my plan
                    </button>
                  </div>
                )}

                {isHeld && (
                  <p className="mt-3 flex items-center gap-2 text-sm text-emerald-300">
                    <Check className="h-4 w-4" /> Active on your subscription.
                  </p>
                )}
              </div>
            );
          })}
        </div>

        {basis === 'trial' && available.length > 0 && (
          <p className="mt-4 text-sm text-amber-300/90">
            Everything above is already included in your trial. They only add to a
            monthly figure if you keep them after it ends.
          </p>
        )}
      </div>
    </div>
  );
}
