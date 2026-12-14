/**
 * Deleting a quote, as a hook, so there is one implementation of the failsafe.
 *
 * WHY IT MOVED OUT OF THE EDITOR
 *
 * Eric, 2026-11-30: "i also want the ability to delete quotes from the quote
 * editor" — which had existed since 17 October, in the editor's toolbar, as one
 * tile among five. He could not find it. A control nobody can find is not a
 * feature, so delete now also appears on the pipeline detail panel, where you
 * are when you decide a quote should go.
 *
 * Two buttons, and the failsafe is the thing that must not be written twice.
 * Eric asked for it specifically — "i should be able to delete any quote with a
 * fail safe of two confirmations" — and the server half is a protocol, not a
 * flag: a 409 naming what has to be accepted, and the caller echoing exactly
 * those reasons back. A second copy of that handshake is how one surface ends
 * up sending a blanket "yes to everything" and the failsafe quietly stops
 * meaning anything.
 *
 * THE STEPS
 *
 *   0  idle
 *   1  armed — "are you sure?"
 *   2  the last ordinary step — the next click actually sends
 *   3  the server refused and named what it is: a signed quote, or one already
 *      turned into a contract. The label names which, and the next click sends
 *      the acknowledgement for it
 *
 * A step counter rather than a pile of booleans, so exactly one value says how
 * far through somebody is and there is no way to be half-armed.
 */

import { useState, useEffect, useCallback } from 'react';
import { toast } from 'sonner';
import { supabase } from './supabase';
import { publicAnonKey } from '../utils/supabase/info';
import { API_BASE_URL } from './apiConfig';

export interface DeleteBlocker {
  reason: string;
  detail: string;
}

/** How long an armed delete stays armed. */
const LAPSE_MS = 12000;

export interface QuoteDelete {
  /** 0 idle, 1–2 confirming, 3 acknowledging what the server named. */
  step: number;
  deleting: boolean;
  blockers: DeleteBlocker[];
  /**
   * Call on each click of a BARE button that arms itself and relabels.
   * Nothing is sent before step 2.
   *
   * Prefer `send`, behind a dialog. Eric, 2026-12-13: *"i just deleted 5
   * quotes and they are still there why?"* — he pressed a relabelling button
   * once per quote. Nothing was sent, and nothing said so.
   */
  press: () => void;
  /**
   * Delete now, because the caller has already asked.
   *
   * A dialog that names the quote, its customer and its value IS the
   * confirmation; asking for two more clicks of a button inside it is how five
   * deletions became none. The server's own gate is untouched — a signed or
   * contracted quote still answers 409 and still needs one more deliberate
   * click with its reasons echoed back.
   */
  send: () => void;
  /** Back to idle, for a cancel button or a closing panel. */
  reset: () => void;
  /** What the button should say right now. */
  label: string;
  /** What the control's tooltip should say right now. */
  title: string;
}

export function useQuoteDelete(
  quoteId: string | null | undefined,
  onDeleted?: () => void,
  /**
   * `removeFromPipeline` — whether the opportunity goes with its price.
   *
   * Eric, 2026-12-02, on four rows left behind: *"denise can be closed out and
   * the other three are open"*. The quote always goes; the job only goes if the
   * caller asks. A function rather than a value, so a checkbox ticked while the
   * dialog is open is the one that counts rather than whatever it was when the
   * hook last rendered.
   */
  options?: { removeFromPipeline?: () => boolean },
): QuoteDelete {
  const [step, setStep] = useState(0);
  const [blockers, setBlockers] = useState<DeleteBlocker[]>([]);
  const [deleting, setDeleting] = useState(false);

  const reset = useCallback(() => { setStep(0); setBlockers([]); }, []);

  /**
   * An armed delete LAPSES rather than cancelling on blur.
   *
   * The rebuild button had exactly this bug: disarming in `onBlur` meant
   * anything that took focus between clicks silently reset it, so the next
   * click re-armed instead of confirming and you could go round forever.
   * Nothing is destroyed by the timer running out, so lapsing is safe and
   * blur-cancelling is not.
   */
  useEffect(() => {
    if (step === 0) return;
    const timer = setTimeout(reset, LAPSE_MS);
    return () => clearTimeout(timer);
  }, [step, reset]);

  /* A quote that changes under the control disarms it: the steps counted so
     far were about a different quote. */
  useEffect(() => { reset(); }, [quoteId, reset]);

  /**
   * The request itself, with no opinion about how many clicks came first.
   *
   * Split out of `press` on 2026-12-13 so that a dialog can send on its own
   * confirmation rather than arming a button twice more behind it.
   */
  const dispatch = useCallback(async () => {
    if (!quoteId) { toast.error('This job has no saved quote to delete.'); return; }
    if (deleting) return;

    setDeleting(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(
        `${API_BASE_URL}/make-server-3eae23a6/quotes/${encodeURIComponent(quoteId)}`,
        {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${session?.access_token || publicAnonKey}`,
            'Content-Type': 'application/json',
          },
          /*
           * Only ever the reasons the SERVER named, echoed back. A blanket
           * "yes to everything" would make the acknowledgement meaningless —
           * the point is that deleting a signed quote requires the word
           * "signed" to have been shown to somebody and sent back on purpose.
           */
          body: JSON.stringify({
            acknowledge: blockers.map((b) => b.reason),
            /* The field name the route actually reads. It was written as
               `removePipelineRow` once and the checkbox never reached the
               server, so every delete silently kept the row. */
            removeFromPipeline: options?.removeFromPipeline?.() === true,
          }),
        },
      );
      const data = await res.json().catch(() => ({} as any));

      /*
       * Not a failure. The server is saying this quote is one of the dangerous
       * ones and naming what has to be accepted. Arm the extra step with its
       * words; the next click sends them back.
       */
      if (res.status === 409 && data?.code === 'QUOTE_DELETE_NEEDS_ACKNOWLEDGEMENT') {
        setBlockers(Array.isArray(data.details) ? data.details : []);
        setStep(3);
        toast.warning(data?.error || 'This quote needs one more confirmation.');
        return;
      }

      if (!res.ok || data?.success === false) {
        toast.error(data?.error || `Could not delete the quote (HTTP ${res.status}).`);
        reset();
        return;
      }

      toast.success('Quote deleted.', {
        description: data?.tokensRevoked
          ? `${data.tokensRevoked} share link${data.tokensRevoked === 1 ? '' : 's'} revoked with it.`
          : undefined,
      });
      reset();
      onDeleted?.();
    } catch (error: any) {
      toast.error(`Could not delete the quote: ${error?.message || error}`);
      reset();
    } finally {
      setDeleting(false);
    }
  }, [quoteId, blockers, deleting, reset, onDeleted, options]);

  /* A bare button arms itself: two clicks, then the request. */
  const press = useCallback(() => {
    if (!quoteId) { toast.error('This job has no saved quote to delete.'); return; }
    if (deleting) return;
    if (step < 2) { setStep(step + 1); return; }
    void dispatch();
  }, [quoteId, deleting, step, dispatch]);

  /* A dialog has already asked. Send, and let the server's 409 be the only
     thing that asks again. */
  const send = useCallback(() => { void dispatch(); }, [dispatch]);

  /*
   * `label` describes the ARMING flow, which only `press` uses. A dialog
   * supplies its own wording for the first click — it has the quote's name and
   * value in front of the reader, which no button label can carry — and falls
   * back to this one once the server has named a blocker.
   */
  const label = deleting
    ? 'Deleting…'
    : step === 0 ? 'Delete'
      : step === 1 ? 'Delete — are you sure?'
        : step === 2 ? 'Permanently delete'
          /*
           * The last step NAMES what it is overriding. "Are you sure?" a third
           * time teaches people to click through it; "Delete a SIGNED quote" is
           * the only wording that can actually stop somebody.
           */
          : `Delete a ${blockers.map((b) => b.reason.toUpperCase()).join(' and ')} quote`;

  const title = step === 0
    ? 'Delete this quote'
    : step === 3
      ? blockers.map((b) => b.detail).join(' ')
      : 'Click again to continue — nothing is deleted until the last step';

  return { step, deleting, blockers, press, send, reset, label, title };
}
