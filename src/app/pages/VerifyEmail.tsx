/**
 * Where the confirmation link lands.
 *
 * `auth.tsx` creates every account with `email_confirm: true` — "Auto-confirm
 * since email server not configured" — so until now an address was asserted and
 * never checked. This is the other end of the link that checks it.
 *
 * PUBLIC, and it has to be. The person clicking a link in their inbox is often
 * on a phone that has never signed in, and the token IS the credential. A page
 * that demanded a session first would make the link useless exactly where it is
 * most often opened.
 *
 * WHAT IT IS WORTH SAYING OUT LOUD, which is why this page has words on it
 * rather than a tick: confirming is what lets an estimate somebody priced
 * before they had an account become theirs. `confirm-anonymous` refuses to
 * attach one to an unverified address — deliberately, because that would let
 * anybody claim somebody else's job — so the link is the moment that becomes
 * possible, and the page says how many were waiting.
 */

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, AlertTriangle, Loader2, ArrowRight } from 'lucide-react';
import { publicAnonKey } from '../utils/supabase/info';
import { API_BASE_URL } from '../lib/apiConfig';

interface Props {
  onNavigate?: (page: string) => void;
}

type State =
  | { phase: 'checking' }
  | { phase: 'done'; email: string; claimed: number }
  | { phase: 'dead' };

export default function VerifyEmail({ onNavigate }: Props) {
  const [state, setState] = useState<State>({ phase: 'checking' });
  /*
   * A link is good ONCE, so this must not fire twice. React runs an effect
   * twice in development and a double POST would spend the token on the first
   * call and then show the user the failure from the second — the page
   * reporting a dead link about a verification that had just succeeded.
   */
  const fired = useRef(false);

  useEffect(() => {
    document.title = 'Confirm your email | Black Phoenix';
    if (fired.current) return;
    fired.current = true;

    const token = new URLSearchParams(window.location.search).get('token') || '';
    if (!token) { setState({ phase: 'dead' }); return; }

    (async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/make-server-3eae23a6/auth/verify-email`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${publicAnonKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.success) { setState({ phase: 'dead' }); return; }
        setState({
          phase: 'done',
          email: String(json.email || ''),
          claimed: Number(json.claimed) || 0,
        });
      } catch {
        setState({ phase: 'dead' });
      }
    })();
  }, []);

  const go = (page: string) => {
    if (onNavigate) onNavigate(page);
    else window.location.href = `/${page}`;
  };

  return (
    <div className="min-h-screen bg-[#0A0A0A] px-4 py-10">
      <div className="mx-auto w-full max-w-lg">
        <div className="rounded-2xl border border-[#2A2A2A] bg-[#111] p-6">
          {state.phase === 'checking' && (
            <div className="flex items-center gap-3 text-gray-300">
              <Loader2 className="h-5 w-5 animate-spin text-orange-400" />
              <p className="text-sm">Confirming your email…</p>
            </div>
          )}

          {state.phase === 'done' && (
            <>
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-400" />
                <div>
                  <h1 className="text-xl font-black text-white">Email confirmed</h1>
                  <p className="mt-1 text-sm text-gray-400">
                    {state.email
                      ? <>We know <strong className="text-gray-200">{state.email}</strong> is yours.</>
                      : 'Your address is confirmed.'}
                  </p>
                </div>
              </div>

              {/*
                * Said plainly, because it is the reason confirming matters and
                * nobody would guess it. An estimate priced before the account
                * existed could not be attached to it until now.
                */}
              {state.claimed > 0 && (
                <p className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-4 py-3 text-sm text-emerald-200">
                  {state.claimed === 1
                    ? 'The estimate you priced before signing up is now in your portal.'
                    : `The ${state.claimed} estimates you priced before signing up are now in your portal.`}
                </p>
              )}

              <div className="mt-5 flex flex-wrap gap-3">
                <button
                  onClick={() => go('customer-portal-app?tab=trash-estimate')}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-orange-500"
                >
                  Go to my portal
                  <ArrowRight className="h-4 w-4" />
                </button>
                <button
                  onClick={() => go('junk-pricer')}
                  className="inline-flex min-h-[44px] items-center rounded-xl border border-[#2A2A2A] px-4 py-2.5 text-sm font-bold text-gray-300 hover:border-gray-500 hover:text-white"
                >
                  Price another job
                </button>
              </div>
            </>
          )}

          {state.phase === 'dead' && (
            <>
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-amber-400" />
                <div>
                  <h1 className="text-xl font-black text-white">This link is not available</h1>
                  {/*
                    * One message for every dead link — never real, already
                    * used, or expired. Saying which would confirm to a stranger
                    * that an address exists, which is a fact about somebody
                    * else's account. The server answers the same way for the
                    * same reason.
                    */}
                  <p className="mt-1 text-sm text-gray-400">
                    Confirmation links work once and for 48 hours. Your account still works —
                    sign in and ask for a new link from your portal.
                  </p>
                </div>
              </div>
              <div className="mt-5 flex flex-wrap gap-3">
                <button
                  onClick={() => go('sign-in')}
                  className="inline-flex min-h-[44px] items-center rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-orange-500"
                >
                  Sign in
                </button>
                <button
                  onClick={() => go('junk-pricer')}
                  className="inline-flex min-h-[44px] items-center rounded-xl border border-[#2A2A2A] px-4 py-2.5 text-sm font-bold text-gray-300 hover:border-gray-500 hover:text-white"
                >
                  Price a job
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
