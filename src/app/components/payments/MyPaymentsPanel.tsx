/**
 * What this account has paid us, and what is still to come.
 *
 * Eric, 2026-11-30: "update all poratls to track payments and upcomming
 * payments as well".
 *
 * WHICH PORTALS THIS BELONGS IN, AND WHICH IT DOES NOT
 *
 * The portals split two ways by who owes whom. A customer, a landlord, a
 * property manager, a condo manager and a condo association all HIRE US —
 * they have quotes, draws and deposits, and this panel is their answer. A
 * vendor, a subcontractor and an employee are the other direction: we owe
 * THEM, out of purchase orders, bids and hours. Dropping this panel into
 * those would render an empty "you have paid us nothing" box on a screen
 * belonging to somebody we owe money to, which is worse than nothing at all.
 *
 * ONE COMPONENT, ONE ROUTE, ONE SET OF FIGURES. `GET /me/payments` scopes to
 * the signed-in account on the server — `ownsFinancialRecord`, email from the
 * verified session — so it needs no per-portal variant, and the pipeline sees
 * the same numbers from the same tested module. Five copies of a payment
 * summary would be five chances to disagree about whether a job is paid up,
 * and money shown differently on two screens is worse than money shown on
 * neither: somebody acts on whichever is wrong.
 *
 * A FAILED FETCH RENDERS NOTHING. "You have paid nothing" and "we could not
 * find out" are different sentences, and only one of them should make a
 * customer reach for their card.
 */
import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { API_BASE_URL } from '../../lib/apiConfig';
import { useCardFeeConsent } from './useCardFeeConsent';

interface Props {
  /** The signed-in email, for the checkout record. */
  email?: string;
  /** Shown above the panel. Defaults to the customer wording. */
  heading?: string;
  /** Hide the receipt list where a portal has its own history elsewhere. */
  showHistory?: boolean;
}

export default function MyPaymentsPanel({ email, heading, showHistory = true }: Props) {
  const [data, setData] = useState<any>(null);

  const { start: startPayment, dialog: feeDialog } = useCardFeeConsent({
    headers: async () => {
      const { data: { session } } = await supabase.auth.getSession();
      return { Authorization: `Bearer ${session?.access_token || ''}` };
    },
  });

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) return;
        const res = await fetch(`${API_BASE_URL}/make-server-3eae23a6/me/payments`, {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        const body = await res.json().catch(() => null);
        if (live && res.ok && body?.success) setData(body);
      } catch {
        /* Deliberately silent on screen — see the note on a failed fetch. */
      }
    })();
    return () => { live = false; };
  }, []);

  const projects: any[] = data?.projects || [];
  const receipts: any[] = data?.receipts || [];
  if (!projects.length && !receipts.length) return null;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-lg font-bold text-white">{heading || 'Your project payments'}</h2>
        <p className="text-sm tabular-nums text-gray-400">
          <span className="font-bold text-emerald-400">
            ${Number(data?.summary?.paidTotal || 0).toLocaleString()}
          </span> paid
          {Number(data?.summary?.dueTotal || 0) > 0 && (
            <> · ${Number(data.summary.dueTotal).toLocaleString()} still to come</>
          )}
        </p>
      </div>

      {projects.map((project: any) => (
        <article key={project.quoteId} className="rounded-xl border border-[#2A2A2A] bg-[#0A0A0A] p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="truncate font-bold text-white">{project.title || 'Your project'}</h3>
              {project.quoteNumber && (
                <p className="font-mono text-xs text-gray-500">{project.quoteNumber}</p>
              )}
            </div>
            <p className="shrink-0 text-sm tabular-nums text-gray-400">
              <span className="font-bold text-emerald-400">${project.paidTotal.toLocaleString()}</span>
              {' of '}${project.contractTotal.toLocaleString()}
            </p>
          </div>

          {/* The bar is on the CONTRACT figure, never the charged total — the
              card fee and any tip are not part of what the job costs, and a
              bar built on them shows a job overpaid the moment somebody tips. */}
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all"
              style={{ width: `${project.percentPaid}%` }}
            />
          </div>

          {project.draws?.length > 0 && (
            <ul className="mt-3 space-y-2">
              {project.draws.map((draw: any) => (
                <li key={draw.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="min-w-0">
                    <span className={draw.status === 'paid' ? 'text-gray-500' : 'text-gray-200'}>
                      {draw.label}
                    </span>
                    {draw.trigger && draw.status !== 'paid' && (
                      <span className="block text-xs text-gray-600">{draw.trigger}</span>
                    )}
                    {draw.status === 'paid' && draw.paidAt && (
                      <span className="block text-xs text-emerald-500/80">
                        Paid {new Date(draw.paidAt).toLocaleDateString()}
                      </span>
                    )}
                  </span>
                  <span className="flex shrink-0 items-center gap-3">
                    <span className={`tabular-nums ${draw.status === 'paid' ? 'text-gray-500' : 'font-semibold text-white'}`}>
                      ${draw.amount.toLocaleString()}
                    </span>
                    {draw.status === 'paid' ? (
                      <span className="text-xs font-bold text-emerald-400">PAID</span>
                    ) : draw.id === project.next?.id ? (
                      /* Only the NEXT draw is payable. The route refuses one
                         out of order, so a button on a later draw cannot
                         work — worse than no button. */
                      <button
                        onClick={() => void startPayment({
                          quoteId: project.quoteId,
                          drawId: draw.id,
                          clientEmail: email,
                        })}
                        className="min-h-11 rounded-lg bg-orange-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-orange-500"
                      >
                        Pay now
                      </button>
                    ) : (
                      <span className="text-xs text-gray-600">Later</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {project.remaining <= 0 && project.paidTotal > 0 && (
            <p className="mt-3 text-sm font-semibold text-emerald-400">Paid in full — thank you.</p>
          )}
        </article>
      ))}

      {showHistory && receipts.length > 0 && (
        <div className="rounded-xl border border-[#2A2A2A] bg-[#0A0A0A] p-4 sm:p-5">
          <h3 className="font-bold text-white">Payment history</h3>
          <ul className="mt-3 divide-y divide-[#1A1A1A]">
            {receipts.map((r: any) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span className="min-w-0">
                  <span className="text-gray-200">{r.label}</span>
                  <span className="block text-xs text-gray-600">
                    {r.paidAt ? new Date(r.paidAt).toLocaleDateString() : ''}
                    {r.method === 'us_bank_account' ? ' · bank transfer' : ' · card'}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="font-semibold tabular-nums text-white">
                    ${r.amount.toLocaleString()}
                  </span>
                  {/* Fee and tip beside the amount, so this agrees with their
                      card statement rather than quietly differing from it. */}
                  {(r.cardFee > 0 || r.tip > 0) && (
                    <span className="block text-xs tabular-nums text-gray-600">
                      {r.tip > 0 && <>+${r.tip.toLocaleString()} tip </>}
                      {r.cardFee > 0 && <>+${r.cardFee.toFixed(2)} fee </>}
                      = ${r.chargedTotal.toFixed(2)}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {feeDialog}
    </section>
  );
}
