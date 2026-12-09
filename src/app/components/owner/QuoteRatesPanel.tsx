/**
 * What every construction quote is priced with.
 *
 * Eric, 2026-12-08: *"all of these quotes need to have priamiters we can set
 * just like junk removal"*.
 *
 * WHY THIS SCREEN HAD TO EXIST
 *
 * `POST /pricing-config/save` was already written — bounded field by field,
 * administrator-only, merging the labour burden rather than overwriting it —
 * and **nothing in the app called it.** Measured 2026-12-08: six takeoff panels
 * READ `pricing-config/get` (the deck, flooring, openings, siding, room and
 * scope panels), the auto-draft on a new work request reads the same record
 * through `loadQuotePricingContext`, and there was no screen anywhere to set
 * it. So every construction quote was priced at `STANDARD_PRICING` — 30%
 * material markup, 15% profit, 10% overhead, no contingency — or at whatever
 * the model guessed when it was asked for margins.
 *
 * `quoteRates.ts` says what that cost: *"a language model has been choosing the
 * company's profit margin"*, and all three quotes in production once went out
 * at direct cost. The save route was the fix for that and it had no door.
 *
 * SO THE FIELDS ARE THE SAVE ROUTE'S FIELDS, EXACTLY. Nothing is computed here
 * and nothing is defaulted here: the server bounds every percentage on the way
 * in, and the standards it falls back to live in `pricingDefaults.ts`. A second
 * opinion about what 10% means is how two screens disagree.
 *
 * AND IT SAYS WHOSE NUMBER IS IN EACH BOX, which is the same job
 * `TrashRatesPanel` does for junk: a published standard figure is defensible
 * but it is not THIS company's number, and a screen that cannot tell the
 * difference hides the gap rather than showing it.
 *
 * THE BURDEN IS THE ONE WITH NO STANDARD. `resolveBurden` returns an empty
 * object when nobody has set one, and that means every labour figure on the
 * platform is a bare wage — no payroll tax, no workers' comp, no liability, no
 * benefits. That is worth saying out loud on the screen rather than showing a
 * comfortable zero.
 */
import { useEffect, useState } from 'react';
import { Loader2, Save, RotateCcw, Info, Percent, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import { authedHeaders } from '../../utils/authHeaders';
import { API_BASE_URL } from '../../lib/apiConfig';

const SERVER = `${API_BASE_URL}/make-server-3eae23a6`;

/** Label, the key on the config, and what the number means. */
const MARGIN_FIELDS: Array<{ key: string; label: string; hint: string }> = [
  {
    key: 'materialMarkup',
    label: 'Material markup',
    hint: 'Added to what a material costs you. The per-category figures (cabinetry, countertops, tile) are set in the takeoff panels and override this one.',
  },
  {
    key: 'laborMarkup',
    label: 'Labour markup',
    hint: 'On top of the burdened labour rate. Leave at 0 if your hourly rates are already charge-out prices — a markup here would bill the margin twice.',
  },
  {
    key: 'overheadPercentage',
    label: 'Overhead',
    hint: 'What it costs to run the business, spread across the work. Kept separate from profit on purpose: a business that folds one into the other cannot tell a bad job from a lean month.',
  },
  {
    key: 'profitMargin',
    label: 'Profit',
    hint: 'What the company earns on the job, after overhead.',
  },
  {
    key: 'contingencyPercentage',
    label: 'Contingency',
    hint: 'For the unknowns. Raise it for demolition and anything opening up an old building; a new quote starts from this figure and can be changed per job.',
  },
  {
    key: 'taxRate',
    label: 'Sales tax',
    hint: 'Applied to MATERIALS only. New Hampshire charges none — set this deliberately for a job in another state rather than leaving a wrong tax line on a quote.',
  },
];

/** The burden fields, which have no standard behind them. */
const BURDEN_FIELDS: Array<{ key: string; label: string; hint: string }> = [
  { key: 'payrollTaxPercent', label: 'Payroll tax', hint: 'Employer side — FICA, FUTA, SUTA.' },
  { key: 'workersCompPercent', label: "Workers' comp", hint: 'Varies hugely by trade; roofing is not framing.' },
  { key: 'liabilityPercent', label: 'Liability', hint: 'General liability, as a percentage of wages.' },
  { key: 'benefitsPercent', label: 'Benefits', hint: 'Anything you pay on top of the wage itself.' },
];

type Config = Record<string, any>;

export default function QuoteRatesPanel() {
  const [config, setConfig] = useState<Config>({});
  const [burden, setBurden] = useState<Record<string, any>>({});
  const [usingStandards, setUsingStandards] = useState(false);
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true); setError('');
    try {
      const res = await fetch(`${SERVER}/pricing-config/get`, { headers: await authedHeaders() });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) throw new Error(json?.error || 'The pricing settings could not be read.');
      setConfig(json.config && typeof json.config === 'object' ? json.config : {});
      setBurden(json.burden && typeof json.burden === 'object' ? json.burden : {});
      setUsingStandards(Boolean(json.usingStandards));
      setLastSaved(json.lastSaved || null);
    } catch (err: any) {
      setError(err?.message || 'The pricing settings could not be read.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const save = async () => {
    setSaving(true);
    try {
      /*
       * Sent as the route expects it — `{ config: { … , burden } }` — and the
       * burden inside the config, which is where the save route merges it. It
       * is read from a separate field on the way out because it resolves
       * differently; writing it back in the wrong place would leave every
       * labour figure a bare wage and say nothing.
       */
      const res = await fetch(`${SERVER}/pricing-config/save`, {
        method: 'POST',
        headers: await authedHeaders(),
        body: JSON.stringify({ config: { ...config, burden } }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) throw new Error(json?.error || 'They could not be saved.');
      toast.success('Saved. Every quote from now on is priced with these.');
      setConfig(json.config || config);
      setLastSaved(json.lastSaved || null);
      setUsingStandards(false);
    } catch (err: any) {
      toast.error(err?.message || 'They could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const field = 'w-24 rounded-lg border border-[#2A2A2A] bg-[#0a0a0a] px-3 py-2 text-sm text-white outline-none focus:border-orange-500';
  const num = (v: unknown) => (v === undefined || v === null || v === '' ? '' : String(v));
  const burdenTotal = BURDEN_FIELDS.reduce((t, f) => t + (Number(burden[f.key]) || 0), 0);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Percent className="h-5 w-5 text-orange-500" />
          <h3 className="text-lg font-black text-white">What construction quotes are priced with</h3>
        </div>
        <button onClick={() => void load()} className="text-xs text-gray-400 hover:text-white">
          <RotateCcw className="mr-1 inline h-3 w-3" />Reload
        </button>
      </div>

      {loading && (
        <p className="flex items-center gap-2 text-sm text-gray-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Reading the settings…
        </p>
      )}

      {!loading && error && (
        <p className="flex items-start gap-2 rounded-lg border border-amber-900/50 bg-amber-950/30 p-3 text-sm text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
        </p>
      )}

      {!loading && !error && (
        <>
          {/*
            WHOSE NUMBERS THESE ARE. The same point `TrashRatesPanel` makes:
            a standard figure is defensible and it is not this company's.
          */}
          {usingStandards ? (
            <p className="flex items-start gap-2 rounded-lg border border-amber-900/50 bg-amber-950/30 p-3 text-xs text-amber-200">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Nothing has been set here yet, so every quote is being priced with the published
              standard figures below — not with yours. Change any of them and save.
            </p>
          ) : (
            <p className="text-xs text-gray-500">
              These are your figures{lastSaved ? `, last saved ${new Date(lastSaved).toLocaleDateString()}` : ''}.
              Every quote generated from now on uses them — the pricer, the design centre takeoffs
              and the draft a new work request writes itself.
            </p>
          )}

          <div className="space-y-3">
            {MARGIN_FIELDS.map((f) => (
              <div key={f.key} className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-[#2A2A2A] bg-[#0d0d0d] p-4">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-white">{f.label}</p>
                  <p className="mt-1 text-xs text-gray-500">{f.hint}</p>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    inputMode="decimal"
                    value={num(config[f.key])}
                    onChange={(e) => setConfig((c) => ({ ...c, [f.key]: e.target.value }))}
                    className={field}
                  />
                  <span className="text-xs text-gray-500">%</span>
                </div>
              </div>
            ))}
          </div>

          {/*
            THE BURDEN, AND WHAT A ZERO HERE MEANS.

            `resolveBurden` has no standard to fall back on, so an unset burden
            is not a safe default — it is every hour on every quote costed at a
            bare wage, with the payroll tax, the comp and the liability coming
            out of the margin instead.
          */}
          <div className="rounded-xl border border-[#2A2A2A] bg-[#0d0d0d] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-bold text-white">Labour burden</p>
              <p className="text-xs text-gray-400">
                {burdenTotal > 0 ? `${burdenTotal.toFixed(1)}% on top of every wage` : 'nothing set'}
              </p>
            </div>
            {burdenTotal <= 0 && (
              <p className="mt-2 flex items-start gap-2 rounded-lg border border-amber-900/50 bg-amber-950/30 p-2 text-xs text-amber-200">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                With nothing here, every labour hour on every quote is costed at the bare wage —
                payroll tax, workers' comp and liability come out of your margin instead of being
                priced into the job.
              </p>
            )}
            <div className="mt-3 space-y-2">
              {BURDEN_FIELDS.map((f) => (
                <div key={f.key} className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-gray-200">{f.label}</p>
                    <p className="text-[11px] text-gray-500">{f.hint}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      inputMode="decimal"
                      value={num(burden[f.key])}
                      onChange={(e) => setBurden((b) => ({ ...b, [f.key]: e.target.value }))}
                      className={field}
                    />
                    <span className="text-xs text-gray-500">%</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-gray-500">
              Hourly rates per trade are set under Labour Rates. These are the percentages applied
              on top of them.
            </p>
            <button
              onClick={() => void save()}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-black text-black disabled:opacity-60"
              style={{ background: 'linear-gradient(135deg,#f97316,#ea580c)' }}
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {saving ? 'Saving…' : 'Save these'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
