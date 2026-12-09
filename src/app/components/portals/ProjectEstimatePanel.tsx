/**
 * An instant price for construction work, and what it says about itself.
 *
 * Eric, 2026-12-08: *"lets upgrade the junk pricer to also to all construction
 * projects to but make sure its it states that we will need to make a site
 * visit and approve the instant price is acurate to the full extent and scope
 * of the job"*, then *"account for the construction. give a price but suggest
 * a visit for a propper estimate, 3 a day, 30 day expire but estimates will
 * need approval by us"*.
 *
 * WHY A SECOND PANEL BESIDE THE JUNK ONE RATHER THAN A MODE INSIDE IT
 *
 * The two flows ask different questions. Junk is *photograph the pile* — the
 * pictures ARE the input, and `TrashEstimatePanel` is built around getting four
 * usable ones out of somebody standing in a garage. Construction is *describe
 * the job*: `runEstimator` is a text estimator with no vision input at all, so
 * a photograph would not change its figure by a penny. Folding two different
 * intakes into one widget would make the junk flow — which is live, working and
 * the one people actually use — carry a branch it has no need of.
 *
 * SO PHOTOGRAPHS ARE DELIBERATELY NOT ASKED FOR HERE YET. They would be
 * collected for the visit rather than for the price, which is a different
 * feature and belongs with the work request that already requires them.
 *
 * THE TERMS ARE FETCHED, NOT TYPED HERE. One copy of the promise, server-side
 * in `constructionEstimate.ts`, so the sentence somebody accepts is the same
 * sentence stored on their record. A screen reciting it from memory is how the
 * two end up saying different things.
 */
import { useEffect, useState } from 'react';
import { Loader2, HardHat, AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import { toast } from 'sonner';
import { authedHeaders } from '../../utils/authHeaders';
import { API_BASE_URL } from '../../lib/apiConfig';

const SERVER = `${API_BASE_URL}/make-server-3eae23a6`;

/**
 * The same five kinds of work the request form has always offered, minus junk,
 * which has its own pricer above this one. Taken from `ProjectCategory` in
 * `ClientWorkRequestForm` rather than invented, so a customer who prices a
 * kitchen here and then submits a request describes it the same way twice.
 */
const KINDS: Array<{ id: string; label: string; hint: string }> = [
  { id: 'Simple service', label: 'Painting, flooring, basic work', hint: 'One trade, one room or one surface.' },
  { id: 'Kitchen or bathroom remodel', label: 'Kitchen or bathroom', hint: 'Strip out and rebuild, several trades.' },
  { id: 'Full renovation', label: 'Whole-home renovation', hint: 'Multiple rooms, likely structural.' },
  { id: 'Addition or new construction', label: 'Addition, ADU or new build', hint: 'New footprint, foundation and framing.' },
];

const money = (n: unknown) => '$' + Math.round(Number(n) || 0).toLocaleString();

export default function ProjectEstimatePanel({ onNavigate }: {
  onNavigate?: (page: string) => void;
} = {}) {
  const [terms, setTerms] = useState('');
  const [limit, setLimit] = useState(3);
  const [validDays, setValidDays] = useState(30);
  const [needsAccount, setNeedsAccount] = useState(false);
  const [loading, setLoading] = useState(true);

  const [kind, setKind] = useState('');
  const [description, setDescription] = useState('');
  const [address, setAddress] = useState('');
  const [zip, setZip] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [pricing, setPricing] = useState(false);
  const [result, setResult] = useState<any>(null);

  /*
   * The words first. A 401 here is the whole answer to "may I use this" — the
   * route is account-only by Eric's decision, and saying so up front beats a
   * filled-in form refused at the end.
   */
  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch(`${SERVER}/project-estimate/terms`, { headers: await authedHeaders() });
        const json = await res.json().catch(() => ({}));
        if (res.status === 401 || !json?.success) {
          setNeedsAccount(true);
        } else {
          setTerms(String(json.terms || ''));
          setLimit(Number(json.dailyLimit) || 3);
          setValidDays(Number(json.validDays) || 30);
        }
      } catch {
        /* An unreachable server is not a missing account. The form still shows
           and the price attempt says what went wrong. */
        setNeedsAccount(false);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const price = async () => {
    if (!kind) { toast.error('Pick what kind of work it is.'); return; }
    if (description.trim().length < 20) {
      toast.error('Tell us a bit more about the job — what you want done and roughly how big.');
      return;
    }
    if (!agreed) { toast.error('Read and accept the estimate terms first.'); return; }

    setPricing(true);
    try {
      const res = await fetch(`${SERVER}/project-estimate/price`, {
        method: 'POST',
        headers: await authedHeaders(),
        body: JSON.stringify({
          serviceType: kind,
          description: description.trim(),
          address: address.trim(),
          zip: zip.trim(),
          acknowledged: true,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        /* The server's wording is kept: it knows whether this is the daily
           ceiling, a description too thin to price, or a model that would not
           answer, and those are three different things to do next. */
        toast.error(json?.error || 'That could not be priced.');
        if (json?.needsAccount) setNeedsAccount(true);
        return;
      }
      setResult(json.estimate);
    } catch (err: any) {
      toast.error(err?.message || 'That could not be priced.');
    } finally {
      setPricing(false);
    }
  };

  const input = 'w-full rounded-lg border border-[#2A2A2A] bg-[#0a0a0a] px-3 py-2 text-sm text-white outline-none focus:border-orange-500';

  if (loading) {
    return (
      <p className="flex items-center gap-2 text-sm text-gray-400">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading the project pricer…
      </p>
    );
  }

  if (needsAccount) {
    return (
      <div className="rounded-2xl border border-[#2A2A2A] bg-[#0d0d0d] p-5">
        <div className="flex items-center gap-2">
          <HardHat className="h-5 w-5 text-orange-500" />
          <h3 className="text-lg font-black text-white">Price a construction project</h3>
        </div>
        <p className="mt-2 text-sm text-gray-400">
          Additions, ADUs, kitchens, bathrooms and whole-home renovations. This one needs an
          account — junk and demolition above does not.
        </p>
        <button
          onClick={() => (onNavigate ? onNavigate('sign-up?next=trash-estimate') : (window.location.href = '/sign-up?next=trash-estimate'))}
          className="mt-4 rounded-lg px-4 py-2.5 text-sm font-black text-black"
          style={{ background: 'linear-gradient(135deg,#f97316,#ea580c)' }}
        >
          Create an account
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-[#2A2A2A] bg-[#0d0d0d] p-5 space-y-4">
      <div className="flex items-center gap-2">
        <HardHat className="h-5 w-5 text-orange-500" />
        <h3 className="text-lg font-black text-white">Price a construction project</h3>
      </div>
      <p className="text-sm text-gray-400">
        Additions, ADUs, kitchens, bathrooms, renovations. Describe the job and we will price it
        with our own labour rates and margins — then we come and see it before anything is firm.
      </p>

      {result ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#2A2A2A] bg-[#0a0a0a] p-4">
            <p className="text-xs uppercase tracking-wide text-gray-500">Estimated</p>
            <p className="text-3xl font-black text-white">{money(result?.cost?.likely)}</p>
            <p className="mt-1 text-xs text-gray-500">
              {result?.serviceType}
              {result?.validUntil ? ` · good for ${validDays} days, until ${new Date(result.validUntil).toLocaleDateString()}` : ''}
            </p>
          </div>

          {/*
            THE PART ERIC ASKED FOR, beside the figure rather than below the
            fold. The flag, the reasons and the terms all come off the record,
            so what is shown here is what was stored.
          */}
          <div className="rounded-xl border border-amber-900/50 bg-amber-950/30 p-4">
            <p className="flex items-center gap-2 text-sm font-black text-amber-200">
              <AlertTriangle className="h-4 w-4" /> This is not a final price yet
            </p>
            <p className="mt-2 text-xs text-amber-100/90">{result?.terms || terms}</p>
            {Array.isArray(result?.siteVisitReasons) && result.siteVisitReasons.length > 0 && (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-amber-100/80">
                {result.siteVisitReasons.map((r: string, i: number) => <li key={i}>{r}</li>)}
              </ul>
            )}
            <p className="mt-2 flex items-center gap-2 text-xs text-amber-200">
              <Clock className="h-3.5 w-3.5" />
              Waiting on our review — we will confirm this figure or tell you what changed.
            </p>
          </div>

          {Array.isArray(result?.lines) && result.lines.length > 0 && (
            <div className="rounded-xl border border-[#2A2A2A] bg-[#0a0a0a] p-4">
              <p className="text-xs font-black uppercase tracking-wide text-gray-400">How it breaks down</p>
              <div className="mt-2 space-y-1">
                {result.lines.map((l: any, i: number) => (
                  <div key={i} className="flex items-center justify-between gap-3 text-sm">
                    <span className="min-w-0 text-gray-300">{l.label}</span>
                    <span className="shrink-0 text-gray-400">{money(l.cost)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => { setResult(null); setAgreed(false); }}
              className="rounded-lg border border-[#2A2A2A] px-4 py-2 text-sm font-bold text-gray-200 hover:border-orange-500"
            >
              Price another
            </button>
            <button
              onClick={() => (onNavigate ? onNavigate('my-estimate') : (window.location.href = '/my-estimate'))}
              className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-black text-black"
              style={{ background: 'linear-gradient(135deg,#f97316,#ea580c)' }}
            >
              <CheckCircle2 className="h-4 w-4" /> See it on my estimates
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <p className="mb-2 text-xs uppercase tracking-wide text-gray-500">What kind of work</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {KINDS.map((k) => (
                <button
                  key={k.id}
                  onClick={() => setKind(k.id)}
                  className={`rounded-xl border p-3 text-left transition ${
                    kind === k.id ? 'border-orange-500 bg-orange-500/10' : 'border-[#2A2A2A] bg-[#0a0a0a] hover:border-gray-600'
                  }`}
                >
                  <p className="text-sm font-bold text-white">{k.label}</p>
                  <p className="mt-0.5 text-xs text-gray-500">{k.hint}</p>
                </button>
              ))}
            </div>
          </div>

          <label className="block">
            <span className="text-xs uppercase tracking-wide text-gray-500">Describe the job</span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={5}
              placeholder="Two storey addition off the back, about 24 by 16. Existing deck has to come off first. Kitchen stays where it is."
              className={`${input} mt-1`}
            />
            <span className="mt-1 block text-[11px] text-gray-500">
              Sizes, what is there now, and anything that has to come out. The more of this, the
              closer the number.
            </span>
          </label>

          <div className="grid gap-2 sm:grid-cols-3">
            <label className="sm:col-span-2">
              <span className="text-xs uppercase tracking-wide text-gray-500">Where it is</span>
              <input value={address} onChange={(e) => setAddress(e.target.value)} className={`${input} mt-1`} placeholder="Street address" />
            </label>
            <label>
              <span className="text-xs uppercase tracking-wide text-gray-500">Postcode</span>
              <input value={zip} onChange={(e) => setZip(e.target.value)} inputMode="numeric" className={`${input} mt-1`} placeholder="03101" />
            </label>
          </div>

          {/*
            THE TICK, AND WHY IT IS NOT OPTIONAL. The server refuses without it
            and records when it was given — showing a promise on a screen is not
            evidence of having made it.
          */}
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#2A2A2A] bg-[#0a0a0a] p-3">
            <input
              type="checkbox"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-orange-500"
            />
            <span className="text-xs text-gray-300">{terms}</span>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-gray-500">{limit} project estimates a day.</p>
            <button
              onClick={() => void price()}
              disabled={pricing}
              className="inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-black text-black disabled:opacity-60"
              style={{ background: 'linear-gradient(135deg,#f97316,#ea580c)' }}
            >
              {pricing ? <Loader2 className="h-4 w-4 animate-spin" /> : <HardHat className="h-4 w-4" />}
              {pricing ? 'Pricing it…' : 'Price this project'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
