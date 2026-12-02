/**
 * How the junk pricer is doing, and what people are pricing.
 *
 * Eric, 2026-12-01: *"can we please create a page that i can see how the junk
 * pricer in doing and what people are pricing?"*
 *
 * WHY A PAGE AND NOT A FOURTH PANEL ON THE TRASH TAB
 *
 * The three panels already there each answer a question about ONE record:
 * which estimates are waiting (`JunkEstimatesPanel`), what we charge
 * (`TrashRatesPanel`), who holds a link (`JunkLinksPanel`). This answers a
 * question about all of them at once, and it is the screen you open when
 * nothing is wrong — to see whether the thing is being used, and what people
 * are throwing out. That is a different visit, and it is linked from that tab
 * rather than buried in it.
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
 * be a list of one. The material class is the fixed vocabulary the pricer
 * charges disposal by, so it both tallies and maps onto the money. The prose
 * names still appear, as the first few items on each recent row, because that
 * is what makes "what people are pricing" concrete.
 *
 * TWO COUNTS OF ANONYMOUS USE ARE SHOWN, NOT RECONCILED
 *
 * The estimate records say one thing and `anon_pricer:day:*` can say another.
 * Where they differ the screen says so instead of choosing — see the server
 * route, which makes the same argument at more length.
 *
 * SPACING NOTE: `p-*` and `m-*` compute to 0px application-wide — see the
 * comment on the reset in `globals.css`. Hence the named CSS below.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Loader2, AlertCircle, ChevronLeft, Trash2, RefreshCw, ShieldAlert, Ban,
  CalendarCheck, Eye, Link2, Camera, TrendingUp, Users,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { EXCHANGE_CSS } from './exchangeStyles';
import { BROWSE_CSS } from './exchangeBrowseStyles';
import { API_BASE_URL } from '../lib/apiConfig';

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
  };
  byDay: { day: string; priced: number; anonymous: number; value: number }[];
  anonDays: { day: string; count: number }[];
  ceiling: {
    perIpDaily: number; globalDaily: number; today: string;
    todayCount: number; countedTotal: number;
  };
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
    cuYd: number; loads: number; labourHours: number; images: number;
    verified: boolean; needsSiteVisit: boolean;
    confirmationRequestedAt: string | null;
    scheduledFor: { date: string; time: string; who: string } | null;
    itemCount: number; materials: string[]; topItems: string[];
    refused: string[]; scope: string | null; notes: string | null;
  }[];
}

const money = (n: number) =>
  '$' + Math.round(Number(n) || 0).toLocaleString();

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

/** `mixed-household` reads badly in a column heading. */
const prettyClass = (name: string) =>
  String(name || '').replace(/[-_]+/g, ' ').replace(/^./, (ch) => ch.toUpperCase());

const PAGE_CSS = `
.bpxj-grid { display:grid; gap:14px; grid-template-columns:1fr; }
@media (min-width:900px){ .bpxj-grid { grid-template-columns:repeat(2,minmax(0,1fr)); } }

.bpxj-panel { border:1px solid var(--bpx-line); border-radius:18px; background:var(--bpx-raised);
  padding:17px; display:flex; flex-direction:column; gap:13px; min-width:0; }
.bpxj-panel-head { display:flex; align-items:baseline; justify-content:space-between; gap:10px; flex-wrap:wrap; }
.bpxj-panel-name { font-size:14.5px; font-weight:750; letter-spacing:-.01em; display:flex; align-items:center; gap:8px; }

/* a day column chart, built from divs because it is eight bars and not a library */
.bpxj-days { display:flex; align-items:flex-end; gap:5px; height:132px; overflow-x:auto; padding-bottom:2px; }
.bpxj-days::-webkit-scrollbar { height:5px; }
.bpxj-day { display:flex; flex-direction:column; justify-content:flex-end; align-items:center; gap:6px;
  flex:1 0 34px; min-width:34px; height:100%; }
.bpxj-day-bars { display:flex; flex-direction:column; justify-content:flex-end; width:100%; height:100%; gap:2px; }
.bpxj-bar { width:100%; border-radius:5px 5px 0 0; min-height:3px; }
.bpxj-bar-signed { background:linear-gradient(180deg,var(--bpx-orange-lit),var(--bpx-orange)); }
.bpxj-bar-anon { background:rgba(234,88,12,.32); border-radius:0 0 5px 5px; }
.bpxj-day-k { font-size:10px; color:var(--bpx-faint); white-space:nowrap; }
.bpxj-day-n { font-size:11px; font-weight:800; font-variant-numeric:tabular-nums; }

.bpxj-legend { display:flex; flex-wrap:wrap; gap:14px; font-size:11.5px; color:var(--bpx-dim); }
.bpxj-swatch { display:inline-block; width:10px; height:10px; border-radius:3px; margin-right:6px; vertical-align:-1px; }

/* a ranked row: name, a proportional track, a figure */
.bpxj-rows { display:flex; flex-direction:column; gap:9px; }
.bpxj-row { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:4px 12px; align-items:baseline; }
.bpxj-row-name { font-size:13px; min-width:0; overflow-wrap:anywhere; }
.bpxj-row-v { font-size:12.5px; font-weight:750; font-variant-numeric:tabular-nums; white-space:nowrap; }
.bpxj-track { grid-column:1 / -1; height:5px; border-radius:3px; background:rgba(255,255,255,.07); overflow:hidden; }
.bpxj-fill { height:100%; border-radius:3px; background:linear-gradient(90deg,var(--bpx-orange),var(--bpx-orange-lit)); }
.bpxj-fill[data-tone="cool"] { background:linear-gradient(90deg,#0ea5e9,#38bdf8); }
.bpxj-fill[data-tone="warn"] { background:linear-gradient(90deg,#b45309,#f59e0b); }
.bpxj-sub { font-size:11.5px; color:var(--bpx-faint); }

.bpxj-meter { display:flex; flex-direction:column; gap:7px; padding:12px 13px; border-radius:14px;
  border:1px solid var(--bpx-line); background:rgba(255,255,255,.025); }
.bpxj-meter-top { display:flex; justify-content:space-between; align-items:baseline; gap:10px; font-size:12.5px; }

.bpxj-recent { display:grid; gap:11px; grid-template-columns:1fr; }
@media (min-width:1120px){ .bpxj-recent { grid-template-columns:repeat(2,minmax(0,1fr)); } }
.bpxj-items { font-size:12.5px; color:var(--bpx-dim); line-height:1.5; overflow-wrap:anywhere; }
.bpxj-chips { display:flex; flex-wrap:wrap; gap:5px; }
.bpxj-chip { font-size:10.5px; padding:3px 8px; border-radius:8px; background:rgba(255,255,255,.055);
  color:var(--bpx-dim); white-space:nowrap; }
.bpxj-pill-live { background:rgba(234,88,12,.16); color:#fdba74; }
.bpxj-pill-ok { background:rgba(34,197,94,.14); color:#86efac; }
.bpxj-pill-warn { background:rgba(245,158,11,.15); color:#fcd34d; }
.bpxj-pill-stop { background:rgba(239,68,68,.15); color:#fca5a5; }
`;

/** One ranked bar. Shared by every breakdown, so they read as one list. */
function Row({ name, value, sub, share, tone }: {
  name: string; value: string; sub?: string; share: number; tone?: 'cool' | 'warn';
}) {
  return (
    <div className="bpxj-row">
      <div className="bpxj-row-name">
        {name}
        {sub ? <div className="bpxj-sub">{sub}</div> : null}
      </div>
      <div className="bpxj-row-v">{value}</div>
      <div className="bpxj-track">
        <div
          className="bpxj-fill"
          data-tone={tone}
          style={{ width: `${Math.max(2, Math.min(100, share * 100))}%` }}
        />
      </div>
    </div>
  );
}

export default function JunkPricerActivity() {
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
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) { setRefused(true); return; }

      const res = await fetch(`${SERVER}/trash-estimator/pricer-activity?days=${days}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      // 403 is the gate doing its job, not a failure to apologise for.
      if (res.status === 403) { setRefused(true); return; }
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.success) {
        setError(body?.error || 'We could not read the pricer activity.');
        return;
      }
      setData(body as Activity);
    } catch {
      setError('We could not reach the server.');
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => { void load(); }, [load]);

  const t = data?.totals;

  /*
   * The tallest day sets the scale for every bar. Computed once, and from the
   * max rather than the sum, so a quiet day next to a busy one still shows.
   */
  const peakDay = useMemo(
    () => Math.max(1, ...(data?.byDay || []).map((d) => d.priced)),
    [data],
  );

  /*
   * Where the two counts of anonymous use disagree. Stated on the screen
   * rather than reconciled — the records and the ceiling counter are
   * different sources and a dashboard that picks one is lying quietly.
   */
  const anonGap = data
    ? data.ceiling.countedTotal - data.totals.anonymous
    : 0;

  const maxMaterial = Math.max(1, ...(data?.materials || []).map((m) => m.items));
  const maxDisposal = Math.max(1, ...(data?.disposal || []).map((d) => d.value));
  const maxSurcharge = Math.max(1, ...(data?.surcharges || []).map((s) => s.jobs));
  const maxRefusal = Math.max(1, ...(data?.refusals || []).map((r) => r.jobs));
  const maxReason = Math.max(1, ...(data?.visitReasons || []).map((r) => r.jobs));

  return (
    <div className="bpx">
      <style>{EXCHANGE_CSS}</style>
      <style>{BROWSE_CSS}</style>
      <style>{PAGE_CSS}</style>

      <div className="bpx-shell">
        <a className="bpxb-crumb" href="/owners-dashboard"><ChevronLeft size={14} /> Back</a>

        <div className="bpx-masthead">
          <div className="bpx-masthead-row">
            <div className="bpx-brand">
              <div className="bpx-mark"><Trash2 size={23} color="#fff" /></div>
              <div style={{ minWidth: 0 }}>
                <div className="bpx-title">Junk pricer</div>
                <div className="bpx-sub">
                  What it has priced, and what people are throwing out
                  {data ? ` · read ${when(data.generatedAt)}` : ''}
                </div>
              </div>
            </div>
            <button className="bpx-btn" onClick={() => void load()} disabled={loading}>
              {loading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
              Refresh
            </button>
          </div>

          {t && (
            <div className="bpx-stats">
              <div className="bpx-stat">
                <div className="bpx-stat-k"><TrendingUp size={12} /> Prices produced</div>
                <div className="bpx-stat-v">{t.priced}</div>
                <div className="bpxj-sub">
                  {t.anonymous} without an account · {t.signedIn} signed in
                </div>
              </div>
              <div className="bpx-stat">
                <div className="bpx-stat-k"><Users size={12} /> Asked us to confirm</div>
                <div className="bpx-stat-v">{t.confirmationRequested}</div>
                <div className="bpxj-sub">
                  {pct(t.confirmationRequested, t.priced)} of prices · {money(t.requestedValue)} asked for
                </div>
              </div>
              <div className="bpx-stat">
                <div className="bpx-stat-k"><CalendarCheck size={12} /> Booked in</div>
                <div className="bpx-stat-v">{t.scheduled}</div>
                <div className="bpxj-sub">
                  {t.confirmationRequested
                    ? `${pct(t.scheduled, t.confirmationRequested)} of the requests`
                    : 'nothing has been requested yet'}
                </div>
              </div>
              <div className="bpx-stat">
                <div className="bpx-stat-k"><Eye size={12} /> Average price</div>
                <div className="bpx-stat-v">{money(t.avgLikely)}</div>
                <div className="bpxj-sub">
                  {money(t.likelyValue)} priced · {num(t.avgCuYd)} cu yd a job
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="bpx-row">
          <span className="bpxb-note">Over the last</span>
          {WINDOWS.map((w) => (
            <button
              key={w.days}
              className="bpx-chip"
              data-on={days === w.days}
              onClick={() => setDays(w.days)}
            >
              {w.label}
            </button>
          ))}
        </div>

        {loading && !data && (
          <div className="bpx-empty">
            <Loader2 size={24} className="animate-spin" color="#9ca3af" />
            <div className="bpx-desc">Reading…</div>
          </div>
        )}

        {!loading && refused && (
          <div className="bpx-empty">
            <ShieldAlert size={26} color="#9ca3af" />
            <div className="bpx-card-title">Owner or administrator access is required</div>
            <div className="bpx-desc" style={{ maxWidth: 480 }}>
              These rows name customers and carry the phone numbers visitors
              left on the public pricer, so the server keeps this to owners and
              administrators — not everybody with a company role.
            </div>
          </div>
        )}

        {!loading && !refused && error && (
          <div className="bpx-empty">
            <AlertCircle size={26} color="#fca5a5" />
            <div className="bpx-card-title">{error}</div>
            <button className="bpx-btn" onClick={() => void load()}>Try again</button>
          </div>
        )}

        {data && !refused && !error && data.totals.priced === 0 && (
          <div className="bpx-empty">
            <Camera size={26} color="#9ca3af" />
            <div className="bpx-card-title">Nothing priced in this window</div>
            <div className="bpx-desc" style={{ maxWidth: 480 }}>
              {days === 0
                ? 'No photographs have been priced yet. Text somebody a pricing link from the junk tab and the first one lands here.'
                : 'Try a longer window — All time shows everything on file.'}
            </div>
          </div>
        )}

        {data && !refused && !error && data.totals.priced > 0 && (
          <>
            {/* ── is it working ───────────────────────────────────────────── */}
            <div className="bpxb-section">
              <div className="bpxb-section-head">
                <div className="bpxb-section-name">Is it being used</div>
                <div className="bpxb-section-tag">
                  prices produced per day, and how much headroom the free pricer has
                </div>
              </div>

              <div className="bpxj-grid">
                <div className="bpxj-panel">
                  <div className="bpxj-panel-head">
                    <div className="bpxj-panel-name">Prices a day</div>
                    <div className="bpxj-sub">{data.byDay.length} days with activity</div>
                  </div>

                  <div className="bpxj-days">
                    {data.byDay.map((d) => {
                      const signed = Math.max(0, d.priced - d.anonymous);
                      return (
                        <div key={d.day} className="bpxj-day" title={`${d.day} · ${d.priced} priced · ${money(d.value)}`}>
                          <div className="bpxj-day-n">{d.priced}</div>
                          <div className="bpxj-day-bars">
                            {signed > 0 && (
                              <div
                                className="bpxj-bar bpxj-bar-signed"
                                style={{ height: `${(signed / peakDay) * 100}%` }}
                              />
                            )}
                            {d.anonymous > 0 && (
                              <div
                                className="bpxj-bar bpxj-bar-anon"
                                style={{ height: `${(d.anonymous / peakDay) * 100}%` }}
                              />
                            )}
                          </div>
                          <div className="bpxj-day-k">{shortDay(d.day)}</div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="bpxj-legend">
                    <span><i className="bpxj-swatch" style={{ background: '#f97316' }} />signed in</span>
                    <span><i className="bpxj-swatch" style={{ background: 'rgba(234,88,12,.32)' }} />no account</span>
                  </div>
                </div>

                <div className="bpxj-panel">
                  <div className="bpxj-panel-head">
                    <div className="bpxj-panel-name">The free pricer</div>
                    <div className="bpxj-sub">counted by the ceiling, not by the records</div>
                  </div>

                  <div className="bpxj-meter">
                    <div className="bpxj-meter-top">
                      <span>Today, against the daily ceiling</span>
                      <strong>{data.ceiling.todayCount} / {data.ceiling.globalDaily}</strong>
                    </div>
                    <div className="bpxj-track">
                      <div
                        className="bpxj-fill"
                        data-tone={data.ceiling.todayCount / data.ceiling.globalDaily > 0.7 ? 'warn' : undefined}
                        style={{ width: `${Math.min(100, (data.ceiling.todayCount / Math.max(1, data.ceiling.globalDaily)) * 100)}%` }}
                      />
                    </div>
                    <div className="bpxj-sub">
                      One address gets {data.ceiling.perIpDaily} free prices a day; the whole
                      internet gets {data.ceiling.globalDaily}. Both are backstops against
                      somebody looping the model, not quotas a real visitor will meet.
                    </div>
                  </div>

                  <div className="bpxj-rows">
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
                      value={`${data.totals.needsVisit} · ${pct(data.totals.needsVisit, data.totals.priced)}`}
                      share={data.totals.needsVisit / Math.max(1, data.totals.priced)}
                      tone="warn"
                    />
                    <Row
                      name="Read once, not double-checked"
                      sub="the verify pass did not come back, so the number is a single unchecked reading"
                      value={String(data.totals.unverified)}
                      share={data.totals.unverified / Math.max(1, data.totals.priced)}
                      tone={data.totals.unverified ? 'warn' : 'cool'}
                    />
                    <Row
                      name="Photographs read"
                      sub={`${num(data.totals.images / Math.max(1, data.totals.priced))} a job · two model passes each`}
                      value={String(data.totals.images)}
                      share={1}
                      tone="cool"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* ── what is in the pile ─────────────────────────────────────── */}
            <div className="bpxb-section">
              <div className="bpxb-section-head">
                <div className="bpxb-section-name">What people are pricing</div>
                <div className="bpxb-section-tag">
                  by material class, which is what the rate card charges disposal by
                </div>
              </div>

              <div className="bpxj-grid">
                <div className="bpxj-panel">
                  <div className="bpxj-panel-head">
                    <div className="bpxj-panel-name">The pile, by material</div>
                    <div className="bpxj-sub">{num(data.totals.cuYd)} cu yd in total</div>
                  </div>
                  <div className="bpxj-rows">
                    {data.materials.length === 0 && (
                      <div className="bpxb-note">
                        Nothing classified. These estimates predate the reader keeping
                        its observations, or the pass did not come back.
                      </div>
                    )}
                    {data.materials.map((m) => (
                      <Row
                        key={m.name}
                        name={prettyClass(m.name)}
                        sub={`in ${m.jobs} of ${data.totals.priced} jobs · about ${num(m.cuYd)} cu yd`}
                        value={`${m.items} item${m.items === 1 ? '' : 's'}`}
                        share={m.items / maxMaterial}
                      />
                    ))}
                  </div>
                </div>

                <div className="bpxj-panel">
                  <div className="bpxj-panel-head">
                    <div className="bpxj-panel-name">Where the disposal money goes</div>
                    <div className="bpxj-sub">priced, not yet spent</div>
                  </div>
                  <div className="bpxj-rows">
                    {data.disposal.length === 0 && (
                      <div className="bpxb-note">No disposal lines in this window.</div>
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

                <div className="bpxj-panel">
                  <div className="bpxj-panel-head">
                    <div className="bpxj-panel-name">Surcharges that fired</div>
                    <div className="bpxj-sub">mattresses, tyres, freon and the rest</div>
                  </div>
                  <div className="bpxj-rows">
                    {data.surcharges.length === 0 && (
                      <div className="bpxb-note">
                        No surcharge has fired in this window. That is either a clean
                        run of jobs or a rule that never matches — worth a look at the
                        rate card either way.
                      </div>
                    )}
                    {data.surcharges.map((s) => (
                      <Row
                        key={s.label}
                        name={s.label}
                        sub={money(s.value) + ' charged'}
                        value={`${s.jobs} job${s.jobs === 1 ? '' : 's'}`}
                        share={s.jobs / maxSurcharge}
                        tone="warn"
                      />
                    ))}
                  </div>
                </div>

                <div className="bpxj-panel">
                  <div className="bpxj-panel-head">
                    <div className="bpxj-panel-name">
                      <Ban size={15} color="#fca5a5" /> What we turned away
                    </div>
                    <div className="bpxj-sub">by rule, not by what the photo showed</div>
                  </div>
                  <div className="bpxj-rows">
                    {data.refusals.length === 0 && (
                      <div className="bpxb-note">Nothing refused in this window.</div>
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
                        <div className="bpxj-panel-name" style={{ marginTop: 6 }}>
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

              <div className="bpxb-note">
                Confidence across every item the reader kept:{' '}
                <strong>{data.confidence.high}</strong> high,{' '}
                <strong>{data.confidence.medium}</strong> medium,{' '}
                <strong>{data.confidence.low}</strong> low. A pile of low-confidence
                items is why an estimate asks for a site visit rather than why the
                price is wrong.
              </div>
            </div>

            {/* ── the prices themselves ───────────────────────────────────── */}
            <div className="bpxb-section">
              <div className="bpxb-section-head">
                <div className="bpxb-section-name">Recent prices</div>
                <div className="bpxb-section-tag">
                  newest first · the first few items the reader named on each
                </div>
              </div>

              <div className="bpxj-recent">
                {data.recent.map((r) => {
                  const span = Math.max(1, r.cost.high - r.cost.low);
                  const tick = ((r.cost.likely - r.cost.low) / span) * 100;
                  return (
                    <div key={r.id} className="bpx-card">
                      <div className="bpx-card-body">
                        <div className="bpx-card-top">
                          <div style={{ minWidth: 0 }}>
                            <div className="bpx-card-title">{money(r.cost.likely)}</div>
                            <div className="bpxj-sub">
                              {when(r.createdAt)} · {r.who}
                              {r.contact ? ` · ${r.contact}` : ''}
                            </div>
                          </div>
                          <div className="bpx-tags">
                            {r.anonymous && <span className="bpx-pill bpxj-pill-live">no account</span>}
                            {r.scheduledFor
                              ? <span className="bpx-pill bpxj-pill-ok">booked {r.scheduledFor.date}</span>
                              : r.confirmationRequestedAt
                                ? <span className="bpx-pill bpxj-pill-warn">wants us to confirm</span>
                                : <span className="bpx-pill bpxb-pill-listed">{r.status || 'issued'}</span>}
                            {r.needsSiteVisit && <span className="bpx-pill bpxj-pill-warn">site visit</span>}
                            {!r.verified && <span className="bpx-pill bpxj-pill-stop">unchecked read</span>}
                          </div>
                        </div>

                        <div className="bpx-spread">
                          <div className="bpx-spread-nums">
                            <span>{money(r.cost.low)}</span>
                            <span>{money(r.cost.high)}</span>
                          </div>
                          <div className="bpx-spread-track">
                            <div className="bpx-spread-fill" style={{ left: 0, right: 0 }} />
                            <div className="bpx-spread-tick" style={{ left: `${Math.max(0, Math.min(100, tick))}%` }} />
                          </div>
                        </div>

                        {r.topItems.length > 0 && (
                          <div className="bpxj-items">
                            {r.topItems.join(' · ')}
                            {r.itemCount > r.topItems.length
                              ? ` · and ${r.itemCount - r.topItems.length} more`
                              : ''}
                          </div>
                        )}

                        {(r.scope || r.notes) && (
                          <div className="bpxj-sub">
                            {r.scope ? <>Their scope: “{r.scope}”</> : null}
                            {r.scope && r.notes ? <br /> : null}
                            {r.notes ? <>Their notes: “{r.notes}”</> : null}
                          </div>
                        )}

                        <div className="bpxj-chips">
                          <span className="bpxj-chip">{num(r.cuYd)} cu yd</span>
                          <span className="bpxj-chip">{r.loads} load{r.loads === 1 ? '' : 's'}</span>
                          <span className="bpxj-chip">{num(r.labourHours)} crew hours</span>
                          <span className="bpxj-chip">{r.itemCount} items</span>
                          <span className="bpxj-chip">
                            <Camera size={10} style={{ verticalAlign: -1, marginRight: 4 }} />
                            {r.images}
                          </span>
                          {r.materials.slice(0, 4).map((m) => (
                            <span key={m} className="bpxj-chip">{prettyClass(m)}</span>
                          ))}
                          {r.refused.map((x) => (
                            <span key={x} className="bpxj-chip bpxj-pill-stop">refused: {x}</span>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {data.totals.priced > data.recent.length && (
                <div className="bpxb-note">
                  Showing the {data.recent.length} most recent of {data.totals.priced}.
                  The figures above cover the whole window.
                </div>
              )}
            </div>

            <div className="bpxb-note">
              <Link2 size={12} style={{ verticalAlign: -2, marginRight: 5 }} />
              Every figure here is computed from the estimate records themselves, plus
              the free pricer's own daily counters. Prices are what the estimator
              produced — not invoiced work. The queue waiting to be confirmed, the rate
              card and the pricing links all live on the junk tab of the owners
              dashboard.
            </div>
          </>
        )}
      </div>
    </div>
  );
}
