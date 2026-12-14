/**
 * Delete a quote, from the side panel, behind a dialog that has to be read.
 *
 * WHY THIS EXISTS WHEN A DELETE ALREADY DID
 *
 * It has been in the quote editor's toolbar since 17 October, as one tile among
 * five. Eric asked for it twice on 2026-11-30 — "i also want the ability to
 * delete quotes from the quote editor", then "find it and move it to the right
 * side bar and and a second prompt to confirm for fail safe". He could not find
 * it, and a control nobody can find is not a feature.
 *
 * So it lives here too, in the detail panel beside Stage, Payments and Open
 * quote — where you are when you decide a quote should go, rather than inside
 * the thing you are deleting.
 *
 * A DIALOG RATHER THAN CLICK-THE-BUTTON-AGAIN
 *
 * The toolbar version arms itself and relabels: Delete → are you sure? →
 * Permanently delete. That is a fine failsafe and a poor prompt — it never says
 * WHAT is about to go, and a button that changes under the cursor is read as a
 * glitch as often as a warning.
 *
 * This names the quote, its customer and its value, says the share links die
 * with it, and asks once more. Eric's "second prompt to confirm" is the dialog
 * itself; the first is opening it.
 *
 * THE FAILSAFE PROTOCOL IS NOT REIMPLEMENTED HERE. `useQuoteDelete` owns it,
 * and the editor's toolbar can be moved onto the same hook. The server refuses
 * a signed or contracted quote with a 409 that NAMES what must be accepted, and
 * the caller echoes exactly those reasons back — a second copy of that
 * handshake is how one surface ends up sending a blanket "yes to everything"
 * and the failsafe quietly stops meaning anything.
 */

import { useState } from 'react';
import { Trash2, AlertTriangle, Loader2, X } from 'lucide-react';
import { useQuoteDelete } from '../../lib/useQuoteDelete';

const money = (n: unknown) =>
  Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function DeleteQuoteButton({ quote, customerName, onDeleted, triggerClassName, triggerLabel }: {
  /** The quote being deleted. No id means nothing to delete and nothing is drawn. */
  quote: { id?: string; number?: string; quoteNumber?: string; totalCost?: number; status?: string } | null | undefined;
  customerName?: string;
  /** Called after the server confirms. The caller closes its own panel. */
  onDeleted?: () => void;
  /**
   * How the trigger should look, for a caller whose chrome is not a side
   * panel — the quote editor's toolbar wears tiles. The DIALOG is the same
   * everywhere, which is the point of moving the editor onto this.
   */
  triggerClassName?: string;
  triggerLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  /*
   * Off by default, and only offered inside the dialog: the quote always goes,
   * the opportunity only if it is ticked. Eric, 2026-12-02: *"denise can be
   * closed out and the other three are open"*.
   */
  const [alsoRemoveJob, setAlsoRemoveJob] = useState(false);
  const del = useQuoteDelete(
    quote?.id,
    () => { setOpen(false); setAlsoRemoveJob(false); onDeleted?.(); },
    { removeFromPipeline: () => alsoRemoveJob },
  );

  /* Nothing to delete, nothing to show. A disabled delete invites a click and
     then explains why it could not have worked. */
  if (!quote?.id) return null;

  const name = quote.number || quote.quoteNumber || 'this quote';

  const close = () => { setOpen(false); setAlsoRemoveJob(false); del.reset(); };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Delete this quote"
        className={triggerClassName || "w-full rounded-lg border border-red-500/40 bg-red-500/5 px-3 py-2 text-sm font-bold text-red-300 transition hover:border-red-500 hover:bg-red-500/15"}
      >
        <span className="inline-flex items-center justify-center gap-2">
          <Trash2 className="h-3.5 w-3.5" />
          {triggerLabel || 'Delete quote'}
        </span>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4"
          /* Clicking the backdrop cancels. A destructive dialog must always
             have a way out that is not the destructive button. */
          onClick={close}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-red-500/30 bg-[#0F0F0F] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" />
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-black text-white">Delete {name}?</h2>
                <p className="mt-1 text-sm text-gray-400">
                  {customerName ? <>{customerName}&rsquo;s quote</> : 'This quote'}
                  {Number(quote.totalCost) > 0 ? <> for <strong className="text-gray-200">${money(quote.totalCost)}</strong></> : null}
                  {quote.status ? <> &middot; {quote.status}</> : null}
                </p>
              </div>
              <button
                type="button" onClick={close} title="Cancel"
                className="rounded-lg p-1 text-gray-500 transition hover:bg-white/5 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <ul className="mt-4 space-y-1.5 text-[13px] text-gray-400">
              <li>• This cannot be undone.</li>
              {/* The one consequence people do not expect, and the one that
                  reaches the customer rather than the office. */}
              <li>• Any share link already sent stops working.</li>
              <li>• A record of the deletion is kept, with who did it.</li>
            </ul>

            {/*
              What the server named, when it refused. Shown rather than
              summarised: "signed" and "already a contract" mean different
              things and the person deciding needs the actual one.
            */}
            {del.step === 3 && del.blockers.length > 0 && (
              <div className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3">
                <p className="text-[13px] font-bold text-amber-200">One more confirmation needed</p>
                {del.blockers.map((b) => (
                  <p key={b.reason} className="mt-1 text-[12px] leading-5 text-amber-100/80">{b.detail}</p>
                ))}
              </div>
            )}

            {/* The opportunity, which is a separate decision from its price.
                Off by default: losing a live job nobody meant to lose is the
                worse of the two mistakes. */}
            <label className="mt-4 flex cursor-pointer select-none items-center gap-2 text-[13px] text-gray-400">
              <input
                type="checkbox"
                checked={alsoRemoveJob}
                onChange={(e) => setAlsoRemoveJob(e.target.checked)}
                disabled={del.deleting}
                className="h-4 w-4 accent-red-500"
              />
              Remove the job from the pipeline too
            </label>

            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button" onClick={close} disabled={del.deleting}
                className="min-h-[40px] rounded-xl border border-[#2A2A2A] px-4 text-sm font-bold text-gray-300 transition hover:border-gray-500 hover:text-white disabled:opacity-50"
              >
                Keep it
              </button>
              <button
                type="button"
                /*
                 * SEND, not arm. This dialog has already named the quote, its
                 * customer and its value — that is the confirmation Eric asked
                 * for ("a second prompt to confirm for fail safe"), and
                 * `del.press` would have wanted two more clicks of this very
                 * button before sending anything. On 2026-12-13 five
                 * deletions were lost to exactly that.
                 */
                onClick={del.send}
                disabled={del.deleting}
                title={del.title}
                className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 text-sm font-bold text-white transition disabled:opacity-60 ${
                  del.step >= 2 ? 'bg-red-600 hover:bg-red-500' : 'bg-red-700/80 hover:bg-red-600'
                }`}
              >
                {del.deleting
                  ? <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Deleting…</>
                  : <><Trash2 className="h-3.5 w-3.5" /> {
                      /* Once the server has named a blocker, `del.label` says
                         which — "Delete a SIGNED quote". Before that this
                         dialog has already asked, so the button simply says
                         what it will do. */
                      del.step === 3 ? del.label : (alsoRemoveJob ? 'Delete quote and job' : 'Delete quote')
                    }</>}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
