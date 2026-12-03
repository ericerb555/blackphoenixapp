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
  /** Call on each click. Nothing is sent before step 2. */
  press: () => void;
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

  const press = useCallback(async () => {
    if (!quoteId) { toast.error('This job has no saved quote to delete.'); return; }
    if (deleting) return;

    /* Two confirmations before anything is sent at all. */
    if (step < 2) { setStep(step + 1); return; }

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
          body: JSON.stringify({ acknowledge: blockers.map((b) => b.reason) }),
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
  }, [quoteId, step, blockers, deleting, reset, onDeleted]);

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

  return { step, deleting, blockers, press, reset, label, title };
}
