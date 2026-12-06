import { useEffect, useState } from 'react';
import { ShieldCheck, Clock, Lock, ArrowRight, LoaderCircle } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { API_BASE_URL } from '../../lib/apiConfig';

const SERVER = `${API_BASE_URL}/make-server-3eae23a6`;

export interface Entitlements {
  /**
   * The REAL level, which is why this is no longer `'full' | 'standard'`.
   *
   * A trialist is `full`, somebody with nothing is `free`, and a subscriber is
   * their tier id — `stocked`, `preferred`, `agency`. The old union said
   * otherwise and the gates below tested `level === 'full'`, so every paying
   * subscriber failed it. Gate on `needsPlan`.
   */
  level: string;
  /** 'trial' | 'subscription' | 'free' | 'staff', from `resolveEntitlement`. */
  source?: string;
  trialActive: boolean;
  needsPlan: boolean;
  hasGrant?: boolean;
  admin?: boolean;
  daysLeft: number | null;
  trialEnd: string | null;
  trialMonths?: number;
  portalType?: string;
  tierId?: string | null;
  /** Every extra held right now. A trial holds all of them but owns none. */
  addOnIds?: string[];
  /** The ones actually paid for, and so the ones that survive the trial. */
  paidAddOnIds?: string[];
}

/**
 * Fetches the signed-in user's feature entitlements (trial grant status).
 * Returns null while loading or when there is nothing to gate.
 */
export function useEntitlements() {
  const { session } = useAuth();
  const [entitlements, setEntitlements] = useState<Entitlements | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!session?.access_token) { setLoading(false); return; }
      try {
        const res = await fetch(`${SERVER}/me/entitlements`, { headers: { Authorization: `Bearer ${session.access_token}` } });
        const payload = await res.json().catch(() => ({}));
        if (active && res.ok && payload?.success) setEntitlements(payload.entitlements);
      } catch { /* non-blocking */ }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [session?.access_token]);

  // `setEntitlements` is returned so that starting a trial can apply the new
  // grant immediately, from the answer the server already gave, rather than
  // re-fetching and leaving the person looking at a stale banner in between.
  return { entitlements, loading, setEntitlements };
}

function goToPlans() {
  window.location.href = '/subscription-hub';
}

/** A tier as the catalogue hands it over — never with the Stripe price id. */
interface SellableTier {
  id: string;
  name: string;
  blurb?: string;
  features: string[];
  priceCents?: number;
  interval?: 'month' | 'year';
  purchasable: boolean;
}

function money(cents?: number, interval?: string): string {
  if (!Number.isFinite(Number(cents)) || Number(cents) <= 0) return '';
  const amount = (Number(cents) / 100).toLocaleString(undefined, {
    style: 'currency', currency: 'USD', minimumFractionDigits: 0,
  });
  return interval ? `${amount}/${interval}` : amount;
}

/**
 * The plans this portal can actually sell, if any.
 *
 * Deliberately part of THIS banner rather than a second one. The banner already
 * knows whether a trial is running, whether it has ended and which portal it is
 * in — a separate plan banner would have had to work all of that out again, and
 * the two would have sat one above the other telling the same person about the
 * same trial in different words.
 *
 * Empty is the normal state until somebody publishes a tier with a real Stripe
 * price. `purchasable` is computed on the server, so nothing here can offer
 * something that cannot be bought.
 */
function useSellableTiers(portalType?: string) {
  const { session } = useAuth();
  const [tiers, setTiers] = useState<SellableTier[]>([]);

  useEffect(() => {
    let active = true;
    if (!portalType || !session?.access_token) return;
    (async () => {
      try {
        const res = await fetch(`${SERVER}/plan-tiers?audience=${encodeURIComponent(portalType)}`, {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        if (!res.ok) return;
        const json = await res.json();
        if (active) setTiers((Array.isArray(json?.tiers) ? json.tiers : []).filter((t: SellableTier) => t.purchasable));
      } catch {
        // A banner that cannot reach the catalogue keeps its existing button,
        // which goes to the subscription hub. No error is worth showing here.
      }
    })();
    return () => { active = false; };
  }, [portalType, session?.access_token]);

  return tiers;
}

/**
 * Drop-in banner for the top of any portal view. Renders:
 *  - nothing for admins / users with no trial grant and no plan requirement
 *  - a countdown banner while the full-access trial is active
 *  - a prominent "choose a plan" banner once the trial has ended
 */
export default function PortalTrialBanner() {
  const { entitlements, loading, setEntitlements } = useEntitlements();
  const { session } = useAuth();
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const tiers = useSellableTiers(entitlements?.portalType);
  const [showPlans, setShowPlans] = useState(false);
  const [buying, setBuying] = useState<string | null>(null);

  /**
   * Straight to Stripe for the chosen tier.
   *
   * The card never touches this app: the server creates a Checkout Session and
   * the browser is sent to Stripe's own page. The tier id is all that travels,
   * and the server decides from it what may be charged and to whom — the email
   * comes from the verified token, not from here.
   */
  async function choosePlan(tierId: string) {
    if (buying || !session?.access_token || !entitlements?.portalType) return;
    setBuying(tierId);
    try {
      const res = await fetch(`${SERVER}/plan-checkout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ audience: entitlements.portalType, tierId }),
      });
      const payload = await res.json().catch(() => ({}));
      if (res.ok && payload?.url) { window.location.assign(payload.url); return; }
      setStartError(payload?.error || 'Could not start checkout. Please try again.');
    } catch {
      setStartError('Could not reach the server. Please try again.');
    } finally {
      setBuying(null);
    }
  }

  /**
   * Start the ninety-day trial for somebody who registered themselves.
   *
   * Sends nothing: the length and the level are the server's to decide, and a
   * route that hands out full access must not take either from the browser.
   * The reply carries the new entitlements, so the banner switches straight to
   * the countdown without a round trip.
   */
  async function startTrial() {
    if (starting || !session?.access_token) return;
    setStarting(true);
    setStartError(null);
    try {
      const res = await fetch(`${SERVER}/me/trial/start`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const payload = await res.json().catch(() => ({}));
      if (res.ok && payload?.success && payload.entitlements) {
        setEntitlements(payload.entitlements);
      } else {
        setStartError(payload?.error || 'Could not start your trial. Please try again.');
      }
    } catch {
      setStartError('Could not reach the server. Please try again.');
    } finally {
      setStarting(false);
    }
  }

  if (loading || !entitlements || entitlements.admin) return null;

  /**
   * Never had a trial — offer it rather than asking for money.
   *
   * The free trial is full access to everything, so somebody who registered on
   * their own should be invited to take it, not shown a locked banner about
   * plans before they have seen what the product does. Eric's call on
   * 2026-09-20. Invited users already hold a grant, so they never reach here.
   */
  if (entitlements.needsPlan && !entitlements.hasGrant) {
    return (
      <div className="border-b border-teal-500/30 bg-gradient-to-r from-teal-600/15 to-emerald-600/10">
        <div className="mx-auto flex max-w-7xl flex-col items-start gap-3 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-teal-500/20"><ShieldCheck className="h-5 w-5 text-teal-300" /></div>
            <div>
              <p className="text-sm font-bold text-teal-200">Start your free 90-day trial</p>
              <p className="text-xs text-teal-100/80">
                {startError || 'Full access to every feature in your portal. No card needed.'}
              </p>
            </div>
          </div>
          <button
            onClick={startTrial}
            disabled={starting}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-500 px-4 py-2 text-sm font-bold text-black transition hover:bg-teal-400 disabled:opacity-60"
          >
            {starting ? <><LoaderCircle className="h-4 w-4 animate-spin" /> Starting…</> : <>Start free trial <ArrowRight className="h-4 w-4" /></>}
          </button>
        </div>
      </div>
    );
  }

  if (entitlements.needsPlan) {
    /**
     * A trial that genuinely ended. The never-had-one case returned above, so
     * `hasGrant` is true by the time execution reaches here and this wording is
     * only ever shown to somebody who really did have the full-access trial and
     * has now run out of it.
     */
    return (
      <div className="border-b border-red-500/30 bg-gradient-to-r from-red-600/15 to-rose-600/10">
        <div className="mx-auto flex max-w-7xl flex-col items-start gap-3 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-red-500/20"><Lock className="h-5 w-5 text-red-400" /></div>
            <div>
              <p className="text-sm font-bold text-red-300">Your full-access trial has ended</p>
              <p className="text-xs text-red-200/80">
                {startError || (tiers.length > 0
                  ? "Choose a plan to keep using all of your portal's features."
                  /* Nothing published for this portal yet. Saying "choose a
                     plan" with nothing to choose sends somebody hunting for a
                     page that cannot help them. */
                  : 'We will be in touch about what happens next.')}
              </p>
            </div>
          </div>

          {/* Only offer the button when there is something behind it. With a
              published catalogue the plans open inline, because sending
              somebody to another page to buy is a step at which people stop. */}
          {tiers.length > 0 && (
            <button
              onClick={() => setShowPlans(v => !v)}
              className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-red-500"
            >
              {showPlans ? 'Hide plans' : 'Choose a plan'} <ArrowRight className="h-4 w-4" />
            </button>
          )}
        </div>

        {showPlans && tiers.length > 0 && (
          <div className="mx-auto max-w-7xl px-6 pb-5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {tiers.map(t => (
                <div key={t.id} className="rounded-xl border border-white/10 bg-black/30 p-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="font-semibold text-white">{t.name}</p>
                    <p className="text-sm font-bold text-red-300">{money(t.priceCents, t.interval)}</p>
                  </div>
                  {t.blurb && <p className="mt-1 text-xs text-gray-400">{t.blurb}</p>}
                  {t.features.length > 0 && (
                    <ul className="mt-2 space-y-0.5 text-xs text-gray-400">
                      {t.features.slice(0, 5).map((f, i) => <li key={i}>· {f}</li>)}
                    </ul>
                  )}
                  <button
                    onClick={() => choosePlan(t.id)}
                    disabled={buying !== null}
                    className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-red-600 px-3 py-2 text-xs font-bold text-white transition hover:bg-red-500 disabled:opacity-60"
                  >
                    {buying === t.id
                      ? <><LoaderCircle className="h-3.5 w-3.5 animate-spin" /> Opening checkout…</>
                      : <>Choose {t.name}</>}
                  </button>
                </div>
              ))}
            </div>
            <p className="mt-2 text-[11px] text-gray-500">
              Payment is taken by Stripe. Your card details never reach this app.
              {' '}Prefer the full comparison? <button onClick={goToPlans} className="underline hover:text-gray-300">Open the subscription hub</button>.
            </p>
          </div>
        )}
      </div>
    );
  }

  if (entitlements.trialActive && entitlements.hasGrant) {
    const days = entitlements.daysLeft ?? 0;
    const urgent = days <= 14;
    return (
      <div className={`border-b ${urgent ? 'border-amber-500/30 bg-amber-500/10' : 'border-teal-500/25 bg-teal-500/5'}`}>
        <div className="mx-auto flex max-w-7xl flex-col items-start gap-3 px-6 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            {urgent ? <Clock className="h-4 w-4 text-amber-400" /> : <ShieldCheck className="h-4 w-4 text-teal-400" />}
            <p className={`text-sm ${urgent ? 'text-amber-200' : 'text-teal-200'}`}>
              <span className="font-bold">Full-access trial</span> · {days} day{days === 1 ? '' : 's'} left{entitlements.trialEnd ? ` (ends ${new Date(entitlements.trialEnd).toLocaleDateString()})` : ''}
            </p>
          </div>
          <button onClick={goToPlans} className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${urgent ? 'bg-amber-500 text-black hover:bg-amber-400' : 'border border-teal-500/40 text-teal-200 hover:bg-teal-500/10'}`}>
            {urgent ? 'Choose a plan now' : 'View plans'} <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    );
  }

  return null;
}

/**
 * Wrap premium content. When the trial has ended and no plan is active, the
 * children are blurred/locked behind an upgrade prompt. Otherwise renders normally.
 */
export function FeatureGate({ children, feature }: { children: React.ReactNode; feature?: string }) {
  const { entitlements, loading } = useEntitlements();
  if (loading) return <div className="flex items-center justify-center py-12 text-sm text-gray-400"><LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> Loading…</div>;
  /**
   * `needsPlan`, not `level === 'full'`.
   *
   * `full` is the TRIAL's level. A subscriber's level is their tier id, so this
   * test failed for everybody who paid — and this gate is live on the
   * landlord portal's Market Rent Finder, Tenant Sub-Portals and Document
   * Vault. A landlord who converted from trial to a paid plan would have
   * watched all three blur over with "requires a plan" the day they started
   * paying. `needsPlan` is false for a trialist and a subscriber alike, and
   * true only for an account holding neither.
   */
  if (!entitlements || entitlements.admin || !entitlements.needsPlan) return <>{children}</>;

  return (
    <div className="relative">
      <div className="pointer-events-none select-none opacity-40 blur-[3px]">{children}</div>
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-black/40 p-6 text-center backdrop-blur-sm">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-500/20"><Lock className="h-6 w-6 text-red-400" /></div>
        <p className="text-sm font-bold text-white">{feature || 'This feature'} requires a plan</p>
        {/*
          Third place that told everyone a trial had ended — the banner and the
          settings row were the other two. Same split on `hasGrant`: only an
          account that actually held a trial is told it expired.
        */}
        <p className="max-w-xs text-xs text-gray-300">
          {entitlements.hasGrant
            ? 'Your full-access trial has ended. Choose a plan to unlock it again.'
            : 'Choose a plan to unlock it.'}
        </p>
        <button onClick={goToPlans} className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-red-500">Choose a plan <ArrowRight className="h-4 w-4" /></button>
      </div>
    </div>
  );
}
