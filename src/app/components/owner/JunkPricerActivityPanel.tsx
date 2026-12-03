/**
 * How the junk pricer is doing, and what people are pricing.
 *
 * Eric, 2026-12-01: *"can we please create a page that i can see how the junk
 * pricer in doing and what people are pricing?"* — and then, having seen it on
 * its own URL: *"the junk pricer activity show only be in the owner dash"*.
 *
 * WHY A PANEL AND NOT A PAGE
 *
 * It was a page first, at `/junk-pricer-activity`, and that was wrong twice
 * over. The three panels it sits beside — the queue waiting to be confirmed,
 * the rate card, the pricing links — are the junk removal business on one tab,
 * and a figure about all of them belongs with them rather than a click away.
 * A route of its own is also a second way in to customer names and the phone
 * numbers visitors left, which is a surface to keep closed when the panel is
 * already behind the dashboard somebody has to be an owner to open.
 *
 * So there is no route, and no link. The only way here is the junk tab, and
 * `GET /trash-estimator/pricer-activity` still refuses anybody below owner or
 * admin server-side — the gate was never the page.
 *
 * THE TWO HALVES, AND WHY THEY ARE NOT MIXED
 *
 *   IS IT WORKING        prices produced, what they came to, how many turned
 *                        into a request for us to confirm, how many got
 *                        booked. Plus the free pricer's own daily counter
 *                        against its ceiling — the one figure that exists
 *                        whether or not an estimate record survived.
 *
 *   WHAT IS IN THE PILE  material classes, disposal spend, the surcharges
 *                        that fired, what we refused to take, and why
 *                        anything needed a site visit.
 *
 * WHY MATERIAL CLASS AND NOT ITEM NAME
 *
 * The reader names what it sees in prose — "Zero-turn riding mower, yellow
 * (Cub Cadet)" — which never repeats, so a league table of item names would
 * be a list of one. The material class is the fixed vocabulary the rate card
 * charges disposal by, so it both tallies and maps onto the money. The prose
 * names still appear, as the first few items on each recent row, because that
 * is what makes "what people are pricing" concrete.
 *
 * TWO COUNTS OF ANONYMOUS USE ARE SHOWN, NOT RECONCILED
 *
 * The estimate records say one thing and `anon_pricer:day:*` can say another.
 * Where they differ this says so instead of choosing — see the server route,
 * which makes the same argument at more length.
 *
 * SPACING NOTE: `p-*` and `m-*` compute to 0px application-wide — see the
 * comment on the reset in `globals.css`. Everything here that needs padding
 * is named in the stylesheet below or set inline; its siblings on this tab
 * lean on `gap-*`, which the reset leaves alone.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Loader2, AlertTriangle, BarChart3, Ban, Camera, ShieldAlert, MapPin,
} from 'lucide-react';
import { authedHeaders } from '../../utils/authHeaders';
import { API_BASE_URL } from '../../lib/apiConfig';

const SERVER = `${API_BASE_URL}/make-server-3eae23a6`;

/* The windows worth asking for. 0 is everything — see the server route. */
const WINDOWS: { label: string; days: number }[] = [
  { label: '7 days', days: 7 },
  { label: '30 days', days: 30 },
  { label: '90 days', days: 90 },
  { label: 'All time', days: 0 },
];

interface Activity {
  generatedAt: string;
  windowDays: number;
  totals: {
    priced: number; anonymous: number; signedIn: number; needsVisit: number;
    confirmationRequested: number; scheduled: number; images: number;
    cuYd: number; likelyValue: number; requestedValue: number;
    unverified: number; avgLikely: number; avgCuYd: number;
    withZip: number; travelCharged: number; travelMiles: number; outsideArea: number;
    /*
     * The three-way split, counted once each so it adds up to `priced`.
     * `confirmationRequested` above counts a booked job as a request too,
     * which is right for "how many asked" and wrong for this.
     */
    outcomes?: { checked: number; submitted: number; scheduled: number };
  };
  byDay: { day: string; priced: number; anonymous: number; value: number }[];
  anonDays: { day: string; count: number }[];
  ceiling: {
    perIpDaily: number; globalDaily: number; today: string;
    todayCount: number; countedTotal: number;
  };
  zips: { zip: string; jobs: number; miles: number; value: number; outside: boolean }[];
  materials: { name: string; jobs: number; items: number; cuYd: number }[];
  disposal: { label: string; jobs: number; value: number; tons: number }[];
  surcharges: { label: string; jobs: number; value: number }[];
  refusals: { label: string; jobs: number }[];
  visitReasons: { reason: string; jobs: number }[];
  confidence: { high: number; medium: number; low: number };
  links: { total: number; live: number; uses: number };
  recent: {
    id: string; createdAt: string | null; anonymous: boolean; who: string;
    contact: string | null; status: string;
    cost: { low: number; likely: number; high: number };
    zip: string | null; travelMiles: number | null; travelCost: number;
    outsideServiceArea: boolean;
    cuYd: number; loads: number; labourHours: number; images: number;
    verified: boolean; needsSiteVisit: boolean;
    confirmationRequestedAt: string | null;
    /** How far they got, decided server-side by `pricerOutcome.ts`. */
    outcome?: 'checked' | 'submitted' | 'scheduled';
    scheduledFor: { date: string; time: string; who: string } | null;
    itemCount: number; materials: string[]; topItems: string[];
    refused: string[]; scope: string | null; notes: string | null;
  }[];
}

/**
 * Just looked, or asked us to do it.
 *
 * Eric, 2026-12-02: "can we please mork in the activity pricer traker if some
 * one checked and submitted or just checked".
 *
 * Two of the three states were already clear on a row — "booked" and "wants us
 * to confirm". The third printed the raw internal status, so somebody who
 * priced a job and wandered off showed up as "needs-visit" or "priced", which
 * says nothing about whether anybody asked for the work.
 *
 * The server decides which (`pricerOutcome.ts`, tested) and this only draws
 * it, so a tile and a row cannot disagree about the same week.
 */
const OUTCOME = {
  checked: { badge: 'just checked', cls: 'bpjp-pill-flat' },
  submitted: { badge: 'checked and submitted', cls: 'bpjp-pill-warn' },
  scheduled: { badge: 'booked in', cls: 'bpjp-pill-ok' },
} as const;

const money = (n: number) => '$' + Math.round(Number(n) || 0).toLocaleString();

const pct = (part: number, whole: number) =>
  whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—';

const num = (n: number, dp = 1) =>
  (Number(n) || 0).toLocaleString(undefined, { maximumFractionDigits: dp });

const shortDay = (day: string) => {
  const at = Date.parse(`${day}T12:00:00Z`);
  if (!Number.isFinite(at)) return day;
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};

const when = (value: string | null) => {
  if (!value) return '—';
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return '—';
  return new Date(at).toLocaleString(undefined, {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });
};

/** `mixed-household` reads badly in a heading. */
const prettyClass = (name: string) =>
  String(name || '').replace(/[-_]+/g, ' ').replace(/^./, (ch) => ch.toUpperCase());

/*
 * Self-contained, and scoped to `.bpjp`.
 *
 * It does NOT pull in the Exchange stylesheet the way the page version did.
 * That sheet defines its palette on a `.bpx` wrapper and restyles cards,
 * pills and lists by class name; dropping it into the owners dashboard would
 * put a second set of card rules in the same tree as the panels either side
 * of this one. Every colour here is literal for the same reason.
 */
const PANEL_CSS = `
.bpjp { --o:#ea580c; --o-lit:#f97316; --line:#2A2A2A; --dim:#9ca3af; --faint:#6b7280; }
.bpjp-chips { display:flex; flex-wrap:wrap; gap:7px; align-items:center; }
.bpjp-chip { border:1px solid var(--line); border-radius:999px; background:#161616; color:var(--dim);
  font-size:12px; padding:6px 12px; cursor:pointer; }
.bpjp-chip[data-on="true"] { border-color:rgba(234,88,12,.6); background:rgba(234,88,12,.12); color:#fdba74; }

.bpjp-tiles { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
@media (min-width:860px){ .bpjp-tiles { grid-template-columns:repeat(4,minmax(0,1fr)); } }
.bpjp-tile { border:1px solid var(--line); border-radius:15px; background:#0d0d0d; padding:13px 15px;
  display:flex; flex-direction:column; gap:6px; min-width:0; }
.bpjp-tile-k { font-size:10.5px; letter-spacing:.09em; text-transform:uppercase; color:var(--faint); }
.bpjp-tile-v { font-size:24px; font-weight:800; font-variant-numeric:tabular-nums; line-height:1; color:#fff; }
.bpjp-sub { font-size:11.5px; color:var(--faint); line-height:1.5; }

.bpjp-grid { display:grid; gap:12px; grid-template-columns:1fr; }
@media (min-width:1000px){ .bpjp-grid { grid-template-columns:repeat(2,minmax(0,1fr)); } }

.bpjp-box { border:1px solid var(--line); border-radius:16px; background:#0d0d0d; padding:15px;
  display:flex; flex-direction:column; gap:12px; min-width:0; }
.bpjp-box-head { display:flex; align-items:baseline; justify-content:space-between; gap:10px; flex-wrap:wrap; }
.bpjp-box-name { font-size:13.5px; font-weight:750; color:#f5f5f5; display:flex; align-items:center; gap:7px; }

/* a day column chart, built from divs because it is a handful of bars */
.bpjp-days { display:flex; align-items:flex-end; gap:5px; height:126px; overflow-x:auto; }
.bpjp-day { display:flex; flex-direction:column; justify-content:flex-end; align-items:center; gap:5px;
  flex:1 0 32px; min-width:32px; height:100%; }
.bpjp-day-bars { display:flex; flex-direction:column; justify-content:flex-end; width:100%; height:100%; gap:2px; }
.bpjp-bar { width:100%; min-height:3px; }
.bpjp-bar-signed { border-radius:5px 5px 0 0; background:linear-gradient(180deg,var(--o-lit),var(--o)); }
.bpjp-bar-anon { border-radius:0 0 5px 5px; background:rgba(234,88,12,.32); }
.bpjp-day-k { font-size:10px; color:var(--faint); white-space:nowrap; }
.bpjp-day-n { font-size:11px; font-weight:800; font-variant-numeric:tabular-nums; color:#e5e5e5; }

.bpjp-legend { display:flex; flex-wrap:wrap; gap:14px; font-size:11.5px; color:var(--dim); }
.bpjp-swatch { display:inline-block; width:10px; height:10px; border-radius:3px; margin-right:6px; vertical-align:-1px; }

/* a ranked row: name, a proportional track, a figure */
.bpjp-rows { display:flex; flex-direction:column; gap:9px; }
.bpjp-row { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:4px 12px; align-items:baseline; }
.bpjp-row-name { font-size:12.5px; color:#e5e5e5; min-width:0; overflow-wrap:anywhere; }
.bpjp-row-v { font-size:12.5px; font-weight:750; font-variant-numeric:tabular-nums; white-space:nowrap; color:#fff; }
.bpjp-track { grid-column:1 / -1; height:5px; border-radius:3px; background:rgba(255,255,255,.07); overflow:hidden; }
.bpjp-fill { height:100%; border-radius:3px; background:linear-gradient(90deg,var(--o),var(--o-lit)); }
.bpjp-fill[data-tone="cool"] { background:linear-gradient(90deg,#0ea5e9,#38bdf8); }
.bpjp-fill[data-tone="warn"] { background:linear-gradient(90deg,#b45309,#f59e0b); }

.bpjp-meter { display:flex; flex-direction:column; gap:7px; padding:12px 13px; border-radius:13px;
  border:1px solid var(--line); background:rgba(255,255,255,.025); }
.bpjp-meter-top { display:flex; justify-content:space-between; align-items:baseline; gap:10px;
  font-size:12.5px; color:#e5e5e5; }

.bpjp-recent { display:grid; gap:11px; grid-template-columns:1fr; }
@media (min-width:1200px){ .bpjp-recent { grid-template-columns:repeat(2,minmax(0,1fr)); } }
.bpjp-card { border:1px solid var(--line); border-radius:16px; background:#0d0d0d; padding:15px;
  display:flex; flex-direction:column; gap:10px; min-width:0; }
.bpjp-card-top { display:flex; align-items:flex-start; justify-content:space-between; gap:10px; flex-wrap:wrap; }
.bpjp-price { font-size:17px; font-weight:800; color:#fff; font-variant-numeric:tabular-nums; }
.bpjp-pills { display:flex; flex-wrap:wrap; gap:5px; }
.bpjp-pill { font-size:10px; font-weight:800; letter-spacing:.05em; text-transform:uppercase;
  padding:4px 8px; border-radius:8px; white-space:nowrap; }
.bpjp-pill-live { background:rgba(234,88,12,.16); color:#fdba74; }
.bpjp-pill-ok   { background:rgba(34,197,94,.14); color:#86efac; }
.bpjp-pill-warn { background:rgba(245,158,11,.15); color:#fcd34d; }
.bpjp-pill-stop { background:rgba(239,68,68,.15); color:#fca5a5; }
.bpjp-pill-flat { background:rgba(255,255,255,.06); color:var(--dim); }

/* where this price sits between its own low and high */
.bpjp-spread { display:flex; flex-direction:column; gap:6px; padding:10px 12px; border-radius:12px;
  background:rgba(255,255,255,.03); border:1px solid var(--line); }
.bpjp-spread-nums { display:flex; justify-content:space-between; font-size:11.5px; color:var(--dim);
  font-variant-numeric:tabular-nums; }
.bpjp-spread-track { position:relative; height:6px; border-radius:3px; background:rgba(255,255,255,.08); }
.bpjp-spread-fill { position:absolute; inset:0; border-radius:3px;
  background:linear-gradient(90deg,#34d399,#fbbf24,#f87171); }
.bpjp-spread-tick { position:absolute; top:-3px; width:2px; height:12px; border-radius:1px; background:#fff; }

.bpjp-items { font-size:12px; color:var(--dim); line-height:1.5; overflow-wrap:anywhere; }
.bpjp-tags { display:flex; flex-wrap:wrap; gap:5px; }
.bpjp-tag { font-size:10.5px; padding:3px 8px; border-radius:8px; background:rgba(255,255,255,.055);
  color:var(--dim); white-space:nowrap; }
.bpjp-note { font-size:11.5px; color:var(--faint); line-height:1.55; }
.bpjp-empty { display:flex; flex-direction:column; align-items:center; gap:8px; text-align:center;
  padding:26px 18px; border:1px dashed var(--line); border-radius:16px; }
.bpjp-band { display:flex; flex-direction:column; gap:11px; }
.bpjp-band-head { display:flex; align-items:baseline; gap:10px; flex-wrap:wrap;
  border-bottom:1px solid var(--line); padding-bottom:8px; }
.bpjp-band-name { font-size:15px; font-weight:750; color:#f5f5f5; }
.bpjp-band-tag { font-size:12px; color:var(--dim); }
`;

/** One ranked bar. Shared by every breakdown, so they read as one list. */
function Row({ name, value, sub, share, tone }: {
  name: string; value: string; sub?: string; share: number; tone?: 'cool' | 'warn';
}) {
  return (
    <div className="bpjp-row">
      <div className="bpjp-row-name">
        {name}
        {sub ? <div className="bpjp-sub">{sub}</div> : null}
      </div>
      <div className="bpjp-row-v">{value}</div>
      <div className="bpjp-track">
        <div
          className="bpjp-fill"
          data-tone={tone}
          style={{ width: `${Math.max(2, Math.min(100, share * 100))}%` }}
        />
      </div>
    </div>
  );
}

export default function JunkPricerActivityPanel() {
  const [data, setData] = useState<Activity | null>(null);
  const [days, setDays] = useState(90);
  const [loading, setLoading] = useState(true);
  const [refused, setRefused] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setRefused(false);
    try {
      const res = await fetch(`${SERVER}/trash-estimator/pricer-activity?days=${days}`, {
        headers: await authedHeaders(),
      });
      // 403 is the gate doing its job, not a failure to apologise for.
      if (res.status === 403) { setRefused(true); return; }
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.success) {
        setError(body?.error || 'We could not read the pricer activity.');
        return;
      }
      setData(body as Activity);
    } catch (err: any) {
      setError(err?.message || 'We could not reach the server.');
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => { void load(); }, [load]);

  const t = data?.totals;

  /*
   * The tallest day sets the scale for every bar. From the max rather than the
   * sum, so a quiet day next to a busy one still shows.
   */
  const peakDay = useMemo(
    () => Math.max(1, ...(data?.byDay || []).map((d) => d.priced)),
    [data],
  );

  /*
   * Where the two counts of anonymous use disagree. Stated rather than
   * reconciled — the records and the ceiling counter are different sources,
   * and picking one quietly is how a number becomes unfalsifiable.
   */
  const anonGap = data ? data.ceiling.countedTotal - data.totals.anonymous : 0;

  const maxZip = Math.max(1, ...(data?.zips || []).map((z) => z.jobs));
  const maxMaterial = Math.max(1, ...(data?.materials || []).map((m) => m.items));
  const maxDisposal = Math.max(1, ...(data?.disposal || []).map((d) => d.value));
  const maxSurcharge = Math.max(1, ...(data?.surcharges || []).map((s) => s.jobs));
  const maxRefusal = Math.max(1, ...(data?.refusals || []).map((r) => r.jobs));
  const maxReason = Math.max(1, ...(data?.visitReasons || []).map((r) => r.jobs));

  return (
    <div className="bpjp space-y-5">
      <style>{PANEL_CSS}</style>

      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-5 w-5 text-orange-500" />
          <h3 className="text-lg font-black text-white">How the pricer is doing</h3>
        </div>
        <button
          onClick={() => void load()}
          disabled={loading}
          className="text-xs text-gray-400 hover:text-white disabled:opacity-50"
        >
          {loading ? 'Reading…' : 'Refresh'}
        </button>
      </div>

      <div className="bpjp-chips">
        {WINDOWS.map((w) => (
          <button
            key={w.days}
            className="bpjp-chip"
            data-on={days === w.days}
            onClick={() => setDays(w.days)}
          >
            {w.label}
          </button>
        ))}
        {data && <span className="bpjp-sub">read {when(data.generatedAt)}</span>}
      </div>

      {loading && !data && (
        <p className="flex items-center gap-2 text-sm text-gray-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Counting what the pricer has done…
        </p>
      )}

      {!loading && refused && (
        <div className="bpjp-empty">
          <ShieldAlert className="h-6 w-6 text-gray-500" />
          <p className="text-sm font-bold text-white">Owner or administrator access is required</p>
          <p className="bpjp-sub" style={{ maxWidth: 460 }}>
            These rows name customers and carry the phone numbers visitors left on
            the public pricer, so the server keeps them to owners and administrators
            — not everybody with a company role.
          </p>
        </div>
      )}

      {!loading && !refused && error && (
        <p className="flex items-start gap-2 rounded-lg border border-amber-900/50 bg-amber-950/30 text-sm text-amber-200" style={{ padding: 12 }}>
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
        </p>
      )}

      {data && !refused && !error && data.totals.priced === 0 && (
        <div className="bpjp-empty">
          <Camera className="h-6 w-6 text-gray-500" />
          <p className="text-sm font-bold text-white">Nothing priced in this window</p>
          <p className="bpjp-sub" style={{ maxWidth: 460 }}>
            {days === 0
              ? 'No photographs have been priced yet. Text somebody a pricing link from the panel below and the first one lands here.'
              : 'Try a longer window — All time shows everything on file.'}
          </p>
        </div>
      )}

      {data && t && !refused && !error && t.priced > 0 && (
        <>
          <div className="bpjp-tiles">
            <div className="bpjp-tile">
              <div className="bpjp-tile-k">Prices produced</div>
              <div className="bpjp-tile-v">{t.priced}</div>
              <div className="bpjp-sub">{t.anonymous} without an account · {t.signedIn} signed in</div>
              {/*
                THE SPLIT, on the tile that owns the denominator.

                Eric: "mork in the activity pricer traker if some one checked
                and submitted or just checked". These three are counted once
                each and add up to the figure above them, which is the point —
                "asked us to confirm" beside it counts a booked job as a
                request too, so the two tiles cannot be subtracted from each
                other.

                Absent on a reply from an older build, so it draws nothing
                rather than three zeros that would read as a dead week.
              */}
              {t.outcomes && (
                <div className="bpjp-sub">
                  {t.outcomes.checked} just checked · {t.outcomes.submitted} submitted
                  {t.outcomes.scheduled ? ` · ${t.outcomes.scheduled} booked` : ''}
                </div>
              )}
            </div>
            <div className="bpjp-tile">
              <div className="bpjp-tile-k">Asked us to confirm</div>
              <div className="bpjp-tile-v">{t.confirmationRequested}</div>
              <div className="bpjp-sub">
                {pct(t.confirmationRequested, t.priced)} of prices · {money(t.requestedValue)} asked for
              </div>
            </div>
            <div className="bpjp-tile">
              <div className="bpjp-tile-k">Booked in</div>
              <div className="bpjp-tile-v">{t.scheduled}</div>
              <div className="bpjp-sub">
                {t.confirmationRequested
                  ? `${pct(t.scheduled, t.confirmationRequested)} of the requests`
                  : 'nothing has been requested yet'}
              </div>
            </div>
            <div className="bpjp-tile">
              <div className="bpjp-tile-k">Average price</div>
              <div className="bpjp-tile-v">{money(t.avgLikely)}</div>
              <div className="bpjp-sub">{money(t.likelyValue)} priced · {num(t.avgCuYd)} cu yd a job</div>
            </div>
          </div>

          {/* ── is it being used ───────────────────────────────────────────── */}
          <div className="bpjp-band">
            <div className="bpjp-band-head">
              <div className="bpjp-band-name">Is it being used</div>
              <div className="bpjp-band-tag">
                prices per day, and how much headroom the free pricer has
              </div>
            </div>

            <div className="bpjp-grid">
              <div className="bpjp-box">
                <div className="bpjp-box-head">
                  <div className="bpjp-box-name">Prices a day</div>
                  <div className="bpjp-sub">{data.byDay.length} days with activity</div>
                </div>

                <div className="bpjp-days">
                  {data.byDay.map((d) => {
                    const signed = Math.max(0, d.priced - d.anonymous);
                    return (
                      <div
                        key={d.day}
                        className="bpjp-day"
                        title={`${d.day} · ${d.priced} priced · ${money(d.value)}`}
                      >
                        <div className="bpjp-day-n">{d.priced}</div>
                        <div className="bpjp-day-bars">
                          {signed > 0 && (
                            <div
                              className="bpjp-bar bpjp-bar-signed"
                              style={{ height: `${(signed / peakDay) * 100}%` }}
                            />
                          )}
                          {d.anonymous > 0 && (
                            <div
                              className="bpjp-bar bpjp-bar-anon"
                              style={{ height: `${(d.anonymous / peakDay) * 100}%` }}
                            />
                          )}
                        </div>
                        <div className="bpjp-day-k">{shortDay(d.day)}</div>
                      </div>
                    );
                  })}
                </div>

                <div className="bpjp-legend">
                  <span><i className="bpjp-swatch" style={{ background: '#f97316' }} />signed in</span>
                  <span><i className="bpjp-swatch" style={{ background: 'rgba(234,88,12,.32)' }} />no account</span>
                </div>
              </div>

              <div className="bpjp-box">
                <div className="bpjp-box-head">
                  <div className="bpjp-box-name">The free pricer</div>
                  <div className="bpjp-sub">counted by the ceiling, not by the records</div>
                </div>

                <div className="bpjp-meter">
                  <div className="bpjp-meter-top">
                    <span>Today, against the daily ceiling</span>
                    <strong>{data.ceiling.todayCount} / {data.ceiling.globalDaily}</strong>
                  </div>
                  <div className="bpjp-track">
                    <div
                      className="bpjp-fill"
                      data-tone={data.ceiling.todayCount / Math.max(1, data.ceiling.globalDaily) > 0.7 ? 'warn' : undefined}
                      style={{ width: `${Math.max(2, Math.min(100, (data.ceiling.todayCount / Math.max(1, data.ceiling.globalDaily)) * 100))}%` }}
                    />
                  </div>
                  <div className="bpjp-sub">
                    One address gets {data.ceiling.perIpDaily} free prices a day; the whole
                    internet gets {data.ceiling.globalDaily}. Both are backstops against
                    somebody looping the model, not quotas a real visitor will meet.
                  </div>
                </div>

                <div className="bpjp-rows">
                  <Row
                    name="Anonymous prices counted in this window"
                    sub={anonGap !== 0
                      ? `the ceiling counter says ${data.ceiling.countedTotal}, the estimates on file say ${data.totals.anonymous} — ${anonGap > 0 ? `${anonGap} counted price${anonGap === 1 ? '' : 's'} has no record left` : `${-anonGap} record${anonGap === -1 ? '' : 's'} was never counted`}`
                      : 'the counter and the records agree'}
                    value={String(data.ceiling.countedTotal)}
                    share={data.ceiling.countedTotal / Math.max(1, data.totals.priced)}
                    tone={anonGap !== 0 ? 'warn' : undefined}
                  />
                  <Row
                    name="Pricing links live"
                    sub={`${data.links.total} minted all told · ${data.links.uses} use${data.links.uses === 1 ? '' : 's'} spent`}
                    value={String(data.links.live)}
                    share={data.links.live / Math.max(1, data.links.total)}
                    tone="cool"
                  />
                  <Row
                    name="Needed a site visit"
                    sub="too wide, or too little seen, to stand on photographs alone"
                    value={`${t.needsVisit} · ${pct(t.needsVisit, t.priced)}`}
                    share={t.needsVisit / Math.max(1, t.priced)}
                    tone="warn"
                  />
                  <Row
                    name="Read once, not double-checked"
                    sub="the verify pass did not come back, so the number is a single unchecked reading"
                    value={String(t.unverified)}
                    share={t.unverified / Math.max(1, t.priced)}
                    tone={t.unverified ? 'warn' : 'cool'}
                  />
                  <Row
                    name="Photographs read"
                    sub={`${num(t.images / Math.max(1, t.priced))} a job · two model passes each`}
                    value={String(t.images)}
                    share={1}
                    tone="cool"
                  />
                </div>
              </div>

              {/*
                Where they are.

                Eric asked whether this could show where people are when they
                test the pricer. It can, from the day the pricer started
                asking for a postcode and not one estimate earlier — so the
                count of estimates that carry one is stated beside the list.
                An older estimate is not somewhere unknown that could be
                guessed at; it is one nobody was asked about, and saying so
                is what stops this box describing a fraction of the traffic
                as though it were all of it.
              */}
              <div className="bpjp-box">
                <div className="bpjp-box-head">
                  <div className="bpjp-box-name">
                    <MapPin className="h-4 w-4 text-orange-400" /> Where they are
                  </div>
                  <div className="bpjp-sub">
                    {t.withZip} of {t.priced} gave a postcode
                  </div>
                </div>

                {t.withZip === 0 ? (
                  <div className="bpjp-note">
                    None of these were asked. The pricer started asking for a ZIP
                    on 1 December 2026, so this fills in from the next estimate
                    somebody prices — it cannot be backfilled, because the
                    postcode was never collected.
                  </div>
                ) : (
                  <>
                    <div className="bpjp-rows">
                      {data.zips.map((z) => (
                        <Row
                          key={z.zip}
                          name={z.zip}
                          sub={`${z.miles ? `${num(z.miles)} miles out` : 'distance not resolved'}${z.outside ? ' · outside the area we serve' : ''} · ${money(z.value)} priced`}
                          value={`${z.jobs} job${z.jobs === 1 ? '' : 's'}`}
                          share={z.jobs / maxZip}
                          tone={z.outside ? 'warn' : undefined}
                        />
                      ))}
                    </div>
                    <div className="bpjp-note">
                      {t.travelCharged > 0
                        ? `${money(t.travelCharged)} of travel charged across these, on ${num(t.travelMiles)} miles of driving.`
                        : 'No travel charged — the per-mile rate on the rate card below is still 0, so distance is recorded and priced at nothing.'}
                      {t.outsideArea > 0
                        ? ` ${t.outsideArea} ${t.outsideArea === 1 ? 'is' : 'are'} outside the service radius and flagged for a call rather than refused.`
                        : ''}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* ── what is in the pile ────────────────────────────────────────── */}
          <div className="bpjp-band">
            <div className="bpjp-band-head">
              <div className="bpjp-band-name">What people are pricing</div>
              <div className="bpjp-band-tag">
                by material class, which is what the rate card charges disposal by
              </div>
            </div>

            <div className="bpjp-grid">
              <div className="bpjp-box">
                <div className="bpjp-box-head">
                  <div className="bpjp-box-name">The pile, by material</div>
                  <div className="bpjp-sub">{num(t.cuYd)} cu yd in total</div>
                </div>
                <div className="bpjp-rows">
                  {data.materials.length === 0 && (
                    <div className="bpjp-note">
                      Nothing classified. These estimates predate the reader keeping its
                      observations, or the pass did not come back.
                    </div>
                  )}
                  {data.materials.map((m) => (
                    <Row
                      key={m.name}
                      name={prettyClass(m.name)}
                      sub={`in ${m.jobs} of ${t.priced} jobs · about ${num(m.cuYd)} cu yd`}
                      value={`${m.items} item${m.items === 1 ? '' : 's'}`}
                      share={m.items / maxMaterial}
                    />
                  ))}
                </div>
              </div>

              <div className="bpjp-box">
                <div className="bpjp-box-head">
                  <div className="bpjp-box-name">Where the disposal money goes</div>
                  <div className="bpjp-sub">priced, not yet spent</div>
                </div>
                <div className="bpjp-rows">
                  {data.disposal.length === 0 && (
                    <div className="bpjp-note">No disposal lines in this window.</div>
                  )}
                  {data.disposal.map((d) => (
                    <Row
                      key={d.label}
                      name={d.label}
                      sub={`${d.jobs} job${d.jobs === 1 ? '' : 's'} · ${num(d.tons, 2)} tons`}
                      value={money(d.value)}
                      share={d.value / maxDisposal}
                      tone="cool"
                    />
                  ))}
                </div>
              </div>

              <div className="bpjp-box">
                <div className="bpjp-box-head">
                  <div className="bpjp-box-name">Surcharges that fired</div>
                  <div className="bpjp-sub">mattresses, tyres, freon and the rest</div>
                </div>
                <div className="bpjp-rows">
                  {data.surcharges.length === 0 && (
                    <div className="bpjp-note">
                      No surcharge has fired in this window. That is either a clean run of
                      jobs or a rule that never matches — worth a look at the rate card
                      either way.
                    </div>
                  )}
                  {data.surcharges.map((s) => (
                    <Row
                      key={s.label}
                      name={s.label}
                      sub={`${money(s.value)} charged`}
                      value={`${s.jobs} job${s.jobs === 1 ? '' : 's'}`}
                      share={s.jobs / maxSurcharge}
                      tone="warn"
                    />
                  ))}
                </div>
              </div>

              <div className="bpjp-box">
                <div className="bpjp-box-head">
                  <div className="bpjp-box-name">
                    <Ban className="h-4 w-4 text-red-300" /> What we turned away
                  </div>
                  <div className="bpjp-sub">by rule, not by what the photo showed</div>
                </div>
                <div className="bpjp-rows">
                  {data.refusals.length === 0 && (
                    <div className="bpjp-note">Nothing refused in this window.</div>
                  )}
                  {data.refusals.map((r) => (
                    <Row
                      key={r.label}
                      name={r.label}
                      value={`${r.jobs} job${r.jobs === 1 ? '' : 's'}`}
                      share={r.jobs / maxRefusal}
                      tone="warn"
                    />
                  ))}

                  {data.visitReasons.length > 0 && (
                    <>
                      <div className="bpjp-box-name" style={{ marginTop: 6 }}>
                        Why a visit was needed
                      </div>
                      {data.visitReasons.map((r) => (
                        <Row
                          key={r.reason}
                          name={r.reason}
                          value={`${r.jobs}×`}
                          share={r.jobs / maxReason}
                          tone="warn"
                        />
                      ))}
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="bpjp-note">
              Confidence across every item the reader kept:{' '}
              <strong>{data.confidence.high}</strong> high,{' '}
              <strong>{data.confidence.medium}</strong> medium,{' '}
              <strong>{data.confidence.low}</strong> low. A pile of low-confidence items
              is why an estimate asks for a site visit rather than why the price is wrong.
            </div>
          </div>

          {/* ── the prices themselves ──────────────────────────────────────── */}
          <div className="bpjp-band">
            <div className="bpjp-band-head">
              <div className="bpjp-band-name">Recent prices</div>
              <div className="bpjp-band-tag">
                newest first · the first few items the reader named on each
              </div>
            </div>

            <div className="bpjp-recent">
              {data.recent.map((r) => {
                const span = Math.max(1, r.cost.high - r.cost.low);
                const tick = ((r.cost.likely - r.cost.low) / span) * 100;
                return (
                  <div key={r.id} className="bpjp-card">
                    <div className="bpjp-card-top">
                      <div style={{ minWidth: 0 }}>
                        <div className="bpjp-price">{money(r.cost.likely)}</div>
                        <div className="bpjp-sub">
                          {when(r.createdAt)} · {r.who}{r.contact ? ` · ${r.contact}` : ''}
                          {r.zip ? ` · ${r.zip}${r.travelMiles ? ` (${num(r.travelMiles)} mi)` : ''}` : ''}
                        </div>
                      </div>
                      <div className="bpjp-pills">
                        {r.anonymous && <span className="bpjp-pill bpjp-pill-live">no account</span>}
                        {/*
                          HOW FAR THEY GOT, in one phrase.

                          The last branch used to print `r.status` — so a
                          visitor who priced a garage and left read as
                          "needs-visit", which is a fact about the estimate and
                          not an answer to "did anybody ask us to do it".

                          The fallback chain repeats the server's rule for a
                          row served by an older build, rather than showing
                          nothing while the deploy catches up.
                        */}
                        {(() => {
                          const which = r.outcome
                            || (r.scheduledFor?.date ? 'scheduled' : r.confirmationRequestedAt ? 'submitted' : 'checked');
                          const o = OUTCOME[which] || OUTCOME.checked;
                          const label = which === 'scheduled' && r.scheduledFor?.date
                            ? `booked in ${r.scheduledFor.date}`
                            : o.badge;
                          return <span className={`bpjp-pill ${o.cls}`}>{label}</span>;
                        })()}
                        {r.outsideServiceArea && <span className="bpjp-pill bpjp-pill-warn">outside the area</span>}
                        {r.needsSiteVisit && <span className="bpjp-pill bpjp-pill-warn">site visit</span>}
                        {!r.verified && <span className="bpjp-pill bpjp-pill-stop">unchecked read</span>}
                      </div>
                    </div>

                    <div className="bpjp-spread">
                      <div className="bpjp-spread-nums">
                        <span>{money(r.cost.low)}</span>
                        <span>{money(r.cost.high)}</span>
                      </div>
                      <div className="bpjp-spread-track">
                        <div className="bpjp-spread-fill" />
                        <div
                          className="bpjp-spread-tick"
                          style={{ left: `${Math.max(0, Math.min(100, tick))}%` }}
                        />
                      </div>
                    </div>

                    {r.topItems.length > 0 && (
                      <div className="bpjp-items">
                        {r.topItems.join(' · ')}
                        {r.itemCount > r.topItems.length
                          ? ` · and ${r.itemCount - r.topItems.length} more`
                          : ''}
                      </div>
                    )}

                    {(r.scope || r.notes) && (
                      <div className="bpjp-sub">
                        {r.scope ? <>Their scope: “{r.scope}”</> : null}
                        {r.scope && r.notes ? <br /> : null}
                        {r.notes ? <>Their notes: “{r.notes}”</> : null}
                      </div>
                    )}

                    <div className="bpjp-tags">
                      <span className="bpjp-tag">{num(r.cuYd)} cu yd</span>
                      <span className="bpjp-tag">{r.loads} load{r.loads === 1 ? '' : 's'}</span>
                      <span className="bpjp-tag">{num(r.labourHours)} crew hours</span>
                      <span className="bpjp-tag">{r.itemCount} items</span>
                      <span className="bpjp-tag">{r.images} photo{r.images === 1 ? '' : 's'}</span>
                      {r.travelCost > 0 && <span className="bpjp-tag">{money(r.travelCost)} travel</span>}
                      {r.materials.slice(0, 4).map((m) => (
                        <span key={m} className="bpjp-tag">{prettyClass(m)}</span>
                      ))}
                      {r.refused.map((x) => (
                        <span key={x} className="bpjp-tag bpjp-pill-stop">refused: {x}</span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            {t.priced > data.recent.length && (
              <div className="bpjp-note">
                Showing the {data.recent.length} most recent of {t.priced}. The figures
                above cover the whole window.
              </div>
            )}
          </div>

          <div className="bpjp-note">
            Every figure here comes from the estimate records themselves plus the free
            pricer's own daily counters. Prices are what the estimator produced — not
            invoiced work. The pricer asks for a postcode and nothing narrower — enough
            to work out the drive, not enough to be an address. The exact one is
            collected later, when there is a job to dispatch.
          </div>
        </>
      )}
    </div>
  );
}
