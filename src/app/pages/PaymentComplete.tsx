import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, LoaderCircle, ArrowRight, RefreshCw, ShieldCheck } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { API_BASE_URL } from '../lib/apiConfig';

const SERVER = `${API_BASE_URL}/make-server-3eae23a6`;
const SAFE_PORTALS = new Set(['customer-portal-app', 'vendor-portal', 'advertiser-portal', 'subcontractor-portal', 'employee-portal', 'investor-portal', 'property-manager-portal', 'condo-manager-portal', 'condo-association-portal', 'landlord-portal', 'territory-portal']);

export default function PaymentComplete({ onNavigate }: { onNavigate?: (page: string) => void }) {
  const [state, setState] = useState<'checking' | 'paid' | 'processing' | 'error'>('checking');
  const [message, setMessage] = useState('Verifying your secure Stripe payment…');
  const { paymentId, sessionId, returnTo, isQuote, isJunk } = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get('return_to') || 'customer-portal-app';
    return {
      paymentId: params.get('payment_id') || '',
      sessionId: params.get('session_id') || '',
      returnTo: SAFE_PORTALS.has(requested) ? requested : 'customer-portal-app',
      /* A quote paid from a share link. The payer has no account, so this
         return leg must not ask for one — see below. */
      isQuote: params.get('quote') === '1',
      /* A junk booking deposit, paid from the estimate portal link. Same
         problem, same shape: there is no account to sign in to. */
      isJunk: params.get('junk') === '1',
    };
  }, []);

  const verify = async () => {
    if (!paymentId || !sessionId) { setState('error'); setMessage('We could not find a payment confirmation in this link.'); return; }
    setState('checking'); setMessage('Verifying your secure Stripe payment…');
    try {
      /**
       * A QUOTE PAID FROM A LINK HAS NOBODY TO SIGN IN AS.
       *
       * Eric, 2026-11-29: "yes do the link for the final payment too then i
       * can test it".
       *
       * This page demanded a Supabase session and then called
       * `payments/complete`, which demands one too. A customer who paid a
       * deposit from their quote link — the one flow where there is no
       * account by design — therefore had their card charged and was shown
       * "Please sign in again, then return to your invoice", with nothing
       * written against the quote at all.
       *
       * `payments/complete-quote` is the return leg for that case. It
       * verifies the session with Stripe itself and will only settle a quote
       * payment whose stored session id matches the one presented, so the two
       * ids in this URL stand in for the login they do not have.
       */
      /*
       * A $20 JUNK DEPOSIT, PAID FROM A PORTAL LINK.
       *
       * Eric, 2026-11-29: *"we will require a deposit to schedule 20bucks"*.
       *
       * The payer has no account by design — the whole junk estimator flow is
       * built for somebody who never signed up — so this leg cannot ask for
       * one. `junk-deposit/complete` verifies the session with Stripe itself
       * and will only settle a payment whose stored session id matches the one
       * presented, so the two ids in this URL stand in for the login.
       *
       * The webhook settles it too, and whichever arrives first wins: the
       * stamp is idempotent. This leg exists so the person who paid sees it
       * confirmed now rather than trusting that something happened.
       */
      if (isJunk) {
        const response = await fetch(`${SERVER}/junk-deposit/complete`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paymentId, sessionId }),
        });
        const result = await response.json().catch(() => ({} as any));
        if (!response.ok || !result.success) throw new Error(result.error || 'Stripe could not confirm this payment yet.');
        setState('paid');
        setMessage(
          `Thank you — $${Number(result.amount || 0).toFixed(2)} received. Your slot is booked for pricing; ` +
          'we will send you some dates to choose from. The rest is due on the day, once the load is in the truck.',
        );
        return;
      }

      if (isQuote) {
        const response = await fetch(`${SERVER}/payments/complete-quote`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paymentId, sessionId }),
        });
        const result = await response.json().catch(() => ({} as any));
        if (!response.ok || !result.success) throw new Error(result.error || 'Stripe could not confirm this payment yet.');
        if (result.processing) {
          setState('processing');
          setMessage(result.message || 'Your bank payment is processing. We will confirm as soon as it settles.');
          return;
        }
        setState('paid');
        const paid = `$${Number(result.chargedTotal || result.amount || 0).toFixed(2)}`;
        setMessage(result.quoteAccepted
          ? `Thank you — ${paid} received. Your quote is now accepted and signed; we will be in touch to book the work.`
          : `Thank you — ${paid} received${result.drawLabel ? ` for ${result.drawLabel}` : ''}.`);
        return;
      }

      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Please sign in again, then return to your invoice to complete payment confirmation.');
      const response = await fetch(`${SERVER}/payments/complete`, { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ paymentId, sessionId }) });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || 'Stripe could not confirm this payment yet.');
      if (result.processing) { setState('processing'); setMessage(result.message || 'Your bank payment is processing. We will update the invoice when Stripe confirms settlement.'); }
      else { setState('paid'); setMessage('Your payment is confirmed and your invoice has been updated.'); }
    } catch (error: any) { setState('error'); setMessage(error?.message || 'Unable to confirm your payment.'); }
  };

  useEffect(() => { verify(); }, []);
  const continueToPortal = () => onNavigate ? onNavigate(returnTo) : window.location.assign(`/${returnTo}`);

  return <main className="min-h-screen bg-[#080808] px-5 py-20 text-white"><section className="mx-auto max-w-lg rounded-3xl border border-white/10 bg-[#121212] p-8 text-center shadow-2xl">
    <div className={`mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-2xl ${state === 'paid' ? 'bg-emerald-500/15 text-emerald-400' : state === 'processing' ? 'bg-amber-500/15 text-amber-400' : state === 'error' ? 'bg-red-500/15 text-red-400' : 'bg-orange-500/15 text-orange-400'}`}>
      {state === 'checking' || state === 'processing' ? <LoaderCircle className={`h-8 w-8 ${state === 'checking' ? 'animate-spin' : ''}`} /> : state === 'paid' ? <CheckCircle2 className="h-8 w-8" /> : <AlertCircle className="h-8 w-8" />}
    </div>
    <p className="mb-2 text-xs font-bold uppercase tracking-[0.18em] text-orange-400">Black Phoenix secure payments</p>
    <h1 className="text-2xl font-bold">{state === 'paid' ? 'Payment received' : state === 'processing' ? 'Bank payment processing' : state === 'error' ? 'Payment needs attention' : 'Confirming payment'}</h1>
    <p className="mt-3 leading-6 text-gray-400">{message}</p>
    {(state === 'paid' || state === 'processing') && <div className={`mt-6 flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm ${state === 'processing' ? 'border-amber-500/20 bg-amber-500/5 text-amber-300' : 'border-emerald-500/20 bg-emerald-500/5 text-emerald-300'}`}><ShieldCheck className="h-4 w-4" /> Verified directly with Stripe</div>}
    <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:justify-center">
      {state === 'error' && <button onClick={verify} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/15 px-4 py-3 font-semibold text-gray-200 transition hover:bg-white/5"><RefreshCw className="h-4 w-4" /> Try again</button>}
      {/* A quote payer has no portal to return to — sending them to a sign-in
          wall after they have just paid is how the old build ended. */}
      {!isQuote && <button onClick={continueToPortal} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-orange-600 px-5 py-3 font-bold text-white transition hover:bg-orange-500">Return to portal <ArrowRight className="h-4 w-4" /></button>}
    </div>
  </section></main>;
}
