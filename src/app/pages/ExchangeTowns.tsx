/**
 * Phoenix Exchange — the towns, and opening new ones.
 *
 * Staff only, and deliberately NOT in App's public route list. Every route
 * behind it refuses a non-staff caller server-side, so this screen's job is to
 * explain rather than to protect.
 *
 * WHY IT EXISTS
 *
 * Opening a town used to be three steps across two tools: hand-written SQL for
 * the territory, a curl call with a staff session for the ingest, and more SQL
 * to make it visible. Two of those need database access and one needs a staff
 * session, and nothing has both — so in practice nobody could do the whole job
 * alone. This is the whole job in one place.
 *
 * THE ORDER OF THE BUTTONS IS THE ORDER OF THE WORK
 *
 *   look it up    where is it, and is it actually a town
 *   open it       create it HIDDEN — residents see nothing yet
 *   see what it would find    a dry run, which writes nothing
 *   compile it    the ingest, for real
 *   show it       promote to active once it is worth visiting
 *
 * Nothing skips ahead. A town is hidden from the moment it is created until
 * somebody looks at what the ingest found and decides it is worth a resident's
 * time — a town with nine businesses reads as a broken product rather than a
 * new one, and that is a judgement rather than a threshold.
 *
 * SPACING NOTE: `p-*` and `m-*` compute to 0px application-wide — see the
 * comment on the reset in `globals.css`.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Loader2, AlertCircle, ChevronLeft, MapPin, Search, Plus, Eye, EyeOff,
  Download, ShieldCheck, Activity, Sparkles, CheckCircle2, RefreshCw,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { EXCHANGE_CSS } from './exchangeStyles';
import { BROWSE_CSS } from './exchangeBrowseStyles';
import { API_BASE_URL } from '../lib/apiConfig';

const SERVER = `${API_BASE_URL}/make-server-3eae23a6`;

interface Territory {
  slug: string;
  name: string;
  state: string | null;
  postcodes: string[];
  center: { lat: number; lng: number } | null;
  status: string;
  listings: number;
}

interface Match {
  label: string;
  kind: string;
  center: { lat: number; lng: number };
  postcode: string | null;
}

/**
 * What somebody asked for here and did not find.
 *
 * No actor, deliberately and all the way down: the route does not select
 * `actor_user_id`, so there is nothing to show even by accident. The promise
 * made when the demand ledger was designed was the phrase and the town.
 */
interface Gap {
  categoryId: string | null;
  category: string | null;
  territorySlug: string | null;
  town: string | null;
  searches: number;
  phrases: string[];
}

/**
 * A FIGURE FROM A REPORT, RENDERED SAFELY.
 *
 * These pages print numbers straight out of a server report, and React refuses
 * to render an object — "Objects are not valid as a React child (found: object
 * with keys {total, revenue})" took this screen down whenever a count came
 * back shaped differently. A dash is the honest rendering of a figure we did
 * not get.
 */
const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : '—');

export default function ExchangeTowns() {
  const [towns, setTowns] = useState<Territory[]>([]);
  const [gaps, setGaps] = useState<Gap[]>([]);
  const [gapDays, setGapDays] = useState(90);
  /* Distinguishes "nobody asked for anything" from "we could not ask". The
     two look identical on screen and mean opposite things. */
  const [gapsAsked, setGapsAsked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refused, setRefused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);

  /**
   * Is the Exchange actually working?
   *
   * Everything on this panel is computed server-side by `assessExchange`
   * from the clock's run log, the towns, the listings and the demand
   * ledger. Nothing here decides anything — it renders findings and offers
   * the fixes those findings came with.
   *
   * Its own request, like the demand list below and for the same reason: a
   * health check that is slow or failing must not stop somebody opening a
   * town.
   */
  const [health, setHealth] = useState<any>(null);
  const [healthErr, setHealthErr] = useState<string | null>(null);
  /**
   * What the scheduled clock has actually been doing.
   *
   * `GET /exchange/upkeep/status` has recorded every run and every refusal
   * since the clock was armed, and until now NOTHING rendered it. That is how
   * the Exchange went from 2026-10-06 to 2026-11-13 — thirty-eight days —
   * with Hudson chosen correctly every single night, Overpass refusing every
   * single night, and no screen anywhere saying so. The towns list went on
   * showing its counts, a month stale, with nothing to suggest it.
   *
   * Its own request, like health and demand below: a clock that cannot be
   * read must not stop somebody opening a town.
   */
  const [clock, setClock] = useState<any>(null);
  const [clockErr, setClockErr] = useState<string | null>(null);
  const [brief, setBrief] = useState<string | null>(null);
  const [briefNote, setBriefNote] = useState<string | null>(null);
  const [briefing, setBriefing] = useState(false);
  /** The finding whose approval prompt is open. One at a time, on purpose. */
  const [confirming, setConfirming] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [state, setState] = useState('NH');
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [chosen, setChosen] = useState<Match | null>(null);
  const [postcodes, setPostcodes] = useState('');

  const auth = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    return session?.access_token ? `Bearer ${session.access_token}` : null;
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setRefused(false);
    try {
      const token = await auth();
      if (!token) { setRefused(true); return; }
      const res = await fetch(`${SERVER}/exchange/admin/territories`, { headers: { Authorization: token } });
      if (res.status === 403) { setRefused(true); return; }
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.success) { setError(body?.error || 'We could not read the towns.'); return; }
      setTowns(Array.isArray(body.territories) ? body.territories : []);
    } catch {
      setError('We could not reach the Exchange just now.');
    } finally {
      setLoading(false);
    }
  }, [auth]);

  /**
   * The recruitment worklist.
   *
   * Its own request, so a demand query that fails or runs slowly cannot stop
   * somebody opening a town — which is what this screen is actually for.
   */
  const loadGaps = useCallback(async () => {
    try {
      const token = await auth();
      if (!token) return;
      const res = await fetch(
        `${SERVER}/exchange/admin/demand?days=${gapDays}`,
        { headers: { Authorization: token } },
      );
      const body = await res.json().catch(() => ({}));
      if (res.ok && body?.success) {
        setGaps(Array.isArray(body.gaps) ? body.gaps : []);
        setGapsAsked(true);
      }
    } catch {
      /* The worklist is a bonus on this screen, not the job. Silence beats an
         error panel in front of the town controls — but the empty state below
         says which silence this is. */
    }
  }, [auth, gapDays]);

  const loadHealth = useCallback(async () => {
    setHealthErr(null);
    try {
      const token = await auth();
      if (!token) return;
      const res = await fetch(`${SERVER}/exchange/admin/health`, {
        headers: { Authorization: token },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.success) {
        setHealthErr(body?.error || 'The health check did not answer.');
        return;
      }
      setHealth(body);
    } catch {
      setHealthErr('We could not reach the health check just now.');
    }
  }, [auth]);

  const loadClock = useCallback(async () => {
    setClockErr(null);
    try {
      const token = await auth();
      if (!token) return;
      const res = await fetch(`${SERVER}/exchange/upkeep/status`, {
        headers: { Authorization: token },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.success) {
        setClockErr(body?.error || 'The clock did not answer.');
        return;
      }
      setClock(body);
    } catch {
      setClockErr('We could not reach the clock just now.');
    }
  }, [auth]);

  /**
   * Ask the assistant to write the briefing.
   *
   * On a button rather than on load, because it costs money every time and
   * the findings are complete sentences without it.
   */
  const askBrief = useCallback(async () => {
    if (!health?.findings?.length) return;
    setBriefing(true);
    setBrief(null);
    setBriefNote(null);
    try {
      const token = await auth();
      if (!token) return;
      const res = await fetch(`${SERVER}/exchange/admin/health/brief`, {
        method: 'POST',
        headers: { Authorization: token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ findings: health.findings }),
      });
      const body = await res.json().catch(() => ({}));
      setBrief(body?.brief || null);
      setBriefNote(body?.note || null);
    } catch {
      setBriefNote('The briefing could not be generated. The findings are unaffected.');
    } finally {
      setBriefing(false);
    }
  }, [auth, health]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void loadHealth(); }, [loadHealth]);
  useEffect(() => { void loadClock(); }, [loadClock]);
  useEffect(() => { void loadGaps(); }, [loadGaps]);

  const call = useCallback(async (path: string, init: RequestInit, label: string) => {
    setBusy(label);
    setSaid(null);
    try {
      const token = await auth();
      if (!token) { setSaid({ ok: false, text: 'Sign in first.' }); return null; }
      const res = await fetch(`${SERVER}${path}`, {
        ...init,
        headers: { Authorization: token, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.success) {
        setSaid({ ok: false, text: body?.error || 'That did not work.' });
        return null;
      }
      return body;
    } catch {
      setSaid({ ok: false, text: 'We could not reach the Exchange just now.' });
      return null;
    } finally {
      setBusy(null);
    }
  }, [auth]);

  const lookUp = useCallback(async () => {
    setMatches(null);
    setChosen(null);
    const body = await call('/exchange/admin/territories/lookup', {
      method: 'POST', body: JSON.stringify({ name, state }),
    }, 'lookup');
    if (body?.matches) {
      setMatches(body.matches);
      if (body.matches.length === 1) {
        setChosen(body.matches[0]);
        if (body.matches[0].postcode) setPostcodes(body.matches[0].postcode);
      }
    }
  }, [call, name, state]);

  const open = useCallback(async () => {
    if (!chosen) return;
    const slug = `${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${state.toLowerCase()}`;
    const body = await call('/exchange/admin/territories', {
      method: 'POST',
      body: JSON.stringify({
        name: name.trim(), state, slug,
        lat: chosen.center.lat, lng: chosen.center.lng,
        postcodes: postcodes.split(',').map((p) => p.trim()).filter(Boolean),
      }),
    }, 'open');
    if (body) {
      setSaid({ ok: true, text: `${name.trim()} is open and hidden. Compile it, then show it when it is worth visiting.` });
      setName(''); setMatches(null); setChosen(null); setPostcodes('');
      await load();
    }
  }, [call, chosen, name, state, postcodes, load]);

  const ingest = useCallback(async (slug: string, apply: boolean) => {
    const body = await call(`/exchange/ingest/${encodeURIComponent(slug)}`, {
      method: 'POST', body: JSON.stringify(apply ? { apply: true } : {}),
    }, `${apply ? 'compile' : 'dry'}:${slug}`);
    if (body?.outcome) {
      const o = body.outcome;

      /*
        A TOWN NOW COMPILES OVER SEVERAL TICKS, AND A PART-WAY RUN MUST NOT
        REPORT ITSELF AS A FINISHED ONE.

        Overpass answers each of a town's four feature classes in 34 to 70
        seconds, so a run takes whatever fits in its budget and the next one
        carries on. On such a run every count below is zero, and the sentence
        this used to produce was "Compiled hudson-nh: 0 new, 0 filled in, 0
        left alone, 0 with no category" — which reads as a town that holds
        nothing, the exact reading that let eleven weeks of failure look like
        eleven weeks of an empty town.

        Same reasoning as the hidden-town note below: a run that did not
        finish the job has to say which part it did.
      */
      if (o.complete === false) {
        const got: string[] = o.progress?.fetched ?? [];
        const owed: string[] = o.progress?.remaining ?? [];
        setSaid({
          ok: true,
          text: `${slug}: ${got.length} of ${got.length + owed.length} feature classes fetched`
            + `${got.length ? ` (${got.join(', ')})` : ''}, still to get ${owed.join(', ') || 'none'}. `
            + 'Nothing is written until all of them are in. The hourly clock carries on from here, '
            + 'or press compile again.',
        });
        return;
      }

      setSaid({
        ok: true,
        text: `${apply ? 'Compiled' : 'A dry run of'} ${slug}: ${o.created ?? 0} new, ${o.filled ?? 0} filled in, `
          + `${o.untouched ?? 0} left alone, ${o.uncategorised ?? 0} with no category`
          + (o.truncated?.length ? `. Overpass capped: ${o.truncated.join(', ')}` : '')
          /*
            A compile that produced a town nobody can see has to say so.

            Without this, "Compiled hudson-nh: 412 new" reads as finished, and
            the last step — showing it — is the one left undone. Which is
            exactly the state Hudson and Windham sat in: created, hidden, and
            nothing anywhere suggesting anything was outstanding.
          */
          + (apply && o.status === 'hidden'
            ? '. Still hidden — press "show it" when the town is worth visiting.'
            : ''),
      });
      if (apply) await load();
    }
  }, [call, load]);

  const setStatus = useCallback(async (slug: string, status: string) => {
    const body = await call(`/exchange/admin/territories/${encodeURIComponent(slug)}/status`, {
      method: 'POST', body: JSON.stringify({ status }),
    }, `status:${slug}`);
    if (body) { setSaid({ ok: true, text: `${slug} is now ${status}.` }); await load(); }
  }, [call, load]);

  /**
   * Perform one of the fixes a finding came with.
   *
   * `approved` is passed through, but it is the SERVER that decides whether
   * it was needed — it re-derives the finding and refuses a withheld
   * approval with 428. This flag only saves the round trip; it is not the
   * guard.
   */
  const act = useCallback(async (findingId: string, approved = false) => {
    const body = await call('/exchange/admin/health/act', {
      method: 'POST',
      body: JSON.stringify({ findingId, approved }),
    }, `act:${findingId}`);
    setConfirming(null);
    if (body) {
      setSaid({ ok: true, text: typeof body.summary === 'string' && body.summary ? body.summary : 'Done.' });
      await Promise.all([load(), loadHealth(), loadClock()]);
    }
  }, [call, load, loadHealth]);

  return (
    <div className="bpx">
      <style>{EXCHANGE_CSS}</style>
      <style>{BROWSE_CSS}</style>

      <div className="bpx-shell">
        <a className="bpxb-crumb" href="/exchange"><ChevronLeft size={14} /> All of Phoenix Exchange</a>

        <div className="bpx-masthead">
          <div className="bpx-masthead-row">
            <div className="bpx-brand">
              <div className="bpx-mark"><MapPin size={23} color="#fff" /></div>
              <div style={{ minWidth: 0 }}>
                <div className="bpx-card-title">Towns</div>
                <div className="bpxb-section-tag">Where the Exchange operates, and opening somewhere new</div>
              </div>
            </div>
          </div>
        </div>

        {loading && (
          <div className="bpx-empty">
            <Loader2 size={24} className="animate-spin" color="#9ca3af" />
            <div className="bpx-desc">Looking…</div>
          </div>
        )}

        {!loading && refused && (
          <div className="bpx-empty">
            <ShieldCheck size={26} color="#9ca3af" />
            <div className="bpx-card-title">Company access is required</div>
            <div className="bpx-desc" style={{ maxWidth: 440 }}>
              Opening a town compiles hundreds of real businesses, so it is kept
              to staff. If you need it, ask an administrator.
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

        {!loading && !refused && !error && (
          <>
            {said && <div className={said.ok ? 'bpxb-said' : 'bpxb-failed'}>{said.text}</div>}

            {/*
              ── is it running, and what needs doing ──────────────────────

              First on the page, above the demand list and the controls for
              opening a town, because a stopped clock is the reason the rest
              of this screen would be misleading. A directory that has not
              compiled in a week still shows its towns and its counts; they
              are simply a week old and nothing says so.
            */}
            <section className="bpx-card" style={{ marginBottom: 18 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                <Activity size={18} color="#34d399" />
                <div className="bpx-card-title" style={{ margin: 0 }}>
                  {health?.headline || (healthErr ? 'Health unavailable' : 'Checking…')}
                </div>
                <button
                  className="bpx-btn"
                  style={{ marginLeft: 'auto' }}
                  onClick={() => void loadHealth()}
                  title="Re-read the clock, the towns and the demand ledger"
                >
                  <RefreshCw size={14} /> Refresh
                </button>
                {!!health?.findings?.length && (
                  <button className="bpx-btn" onClick={() => void askBrief()} disabled={briefing}>
                    {briefing ? <Loader2 size={14} className="bpx-spin" /> : <Sparkles size={14} />}
                    {briefing ? 'Thinking…' : 'Ask the assistant'}
                  </button>
                )}
              </div>

              {healthErr && <div className="bpxb-failed">{healthErr}</div>}

              {health && (
                <div className="bpx-desc" style={{ marginBottom: 10 }}>
                  {/* A COUNT, OR A DASH. The health report is rendered
                      straight into the page, so a field that comes back as an
                      object — a renamed server shape, `{total, revenue}` —
                      threw "Objects are not valid as a React child" and took
                      the screen down rather than showing an unknown figure. */}
                  {count(health.towns)} town(s),
                  {' '}{count(health.listings)} listing(s).{' '}
                  {health.lastRun
                    ? `Last run ${new Date(health.lastRun.at).toLocaleString()} — ${health.lastRun.why}`
                    : 'The upkeep clock has no recorded run.'}
                </div>
              )}

              {/* The assistant's words, clearly marked as commentary on the
                  findings rather than as a finding itself. */}
              {brief && (
                <div
                  className="bpx-desc"
                  style={{
                    whiteSpace: 'pre-wrap', borderLeft: '3px solid #a78bfa',
                    padding: '8px 12px', margin: '0 0 12px', background: 'rgba(167,139,250,0.06)',
                  }}
                >
                  {brief}
                </div>
              )}
              {briefNote && <div className="bpx-desc" style={{ marginBottom: 12 }}>{briefNote}</div>}

              {/* `health.findings` on a health report that carries no findings
                  array at all — a renamed field, an older server — threw
                  `reading 'length'` and took the page down. */}
              {health && !health.findings?.length && (
                <div className="bpx-desc" style={{ color: '#34d399' }}>
                  <CheckCircle2 size={14} /> Nothing outstanding.
                </div>
              )}

              <div style={{ display: 'grid', gap: 8 }}>
                {(health?.findings || []).map((f: any) => {
                  const tone = f.severity === 'critical' ? '#f87171'
                    : f.severity === 'warning' ? '#fbbf24' : '#60a5fa';
                  const asking = confirming === f.id;
                  return (
                    <div
                      key={f.id}
                      style={{
                        border: `1px solid ${tone}55`, borderLeft: `3px solid ${tone}`,
                        borderRadius: 8, padding: '10px 12px', background: 'rgba(255,255,255,0.02)',
                      }}
                    >
                      <div style={{ fontWeight: 700, color: tone, fontSize: 13 }}>{f.title}</div>
                      <div className="bpx-desc" style={{ margin: '4px 0 0' }}>{f.detail}</div>

                      {f.action && !asking && (
                        <button
                          className="bpx-btn"
                          style={{ marginTop: 8 }}
                          disabled={busy === `act:${f.id}`}
                          onClick={() => (f.action.approval === 'ask'
                            ? setConfirming(f.id)
                            : void act(f.id))}
                        >
                          {busy === `act:${f.id}`
                            ? <Loader2 size={14} className="bpx-spin" />
                            : <CheckCircle2 size={14} />}
                          {f.action.label}
                          {f.action.approval === 'ask' && ' …'}
                        </button>
                      )}

                      {/*
                        The approval prompt says what pressing it will do in
                        the world, in the words the rule itself supplied. A
                        confirmation that only says "are you sure" teaches
                        people to click through it.
                      */}
                      {f.action && asking && (
                        <div
                          style={{
                            marginTop: 8, padding: 10, borderRadius: 6,
                            background: 'rgba(251,191,36,0.08)', border: '1px solid rgba(251,191,36,0.35)',
                          }}
                        >
                          <div className="bpx-desc" style={{ margin: 0, color: '#fde68a' }}>
                            {f.action.whyApproval}
                          </div>
                          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                            <button
                              className="bpx-btn"
                              disabled={busy === `act:${f.id}`}
                              onClick={() => void act(f.id, true)}
                            >
                              {busy === `act:${f.id}`
                                ? <Loader2 size={14} className="bpx-spin" />
                                : <CheckCircle2 size={14} />}
                              Yes — {f.action.label}
                            </button>
                            <button className="bpx-btn" onClick={() => setConfirming(null)}>
                              Not now
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            {/*
              ── the clock ──────────────────────────────────────────────

              Every scheduled run, with the reason it gave. The record has
              existed since the clock was armed and nothing rendered it, which
              is how thirty-eight days of identical nightly failures passed
              unnoticed while the towns list went on looking healthy.

              A failing run is shown in full, including what the endpoint
              said. That sentence is the whole diagnosis when it next breaks —
              "Overpass refused 406 ... our User-Agent did not arrive" names
              the cause and whose it is, where "nothing compiled" names
              neither.
            */}
            <section className="bpx-card" style={{ marginBottom: 18 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                <RefreshCw size={18} color={clock?.last?.ok === false ? '#f87171' : '#34d399'} />
                <div className="bpx-card-title" style={{ margin: 0 }}>The clock</div>
                <button
                  className="bpx-btn"
                  style={{ marginLeft: 'auto' }}
                  onClick={() => void loadClock()}
                  title="Re-read what the scheduled refresh has been doing"
                >
                  <RefreshCw size={14} /> Refresh
                </button>
              </div>

              {clockErr && <div className="bpxb-failed">{clockErr}</div>}

              {clock && (
                <>
                  <div className="bpx-desc" style={{ marginBottom: 10 }}>
                    {/* A SENTENCE, OR THE FALLBACK. `|| 'The clock has not
                        run yet.'` passes an OBJECT straight through, and a
                        summary that came back as `{total, revenue}` is what
                        React refused to render. */}
                    {typeof clock.summary === 'string' && clock.summary
                      ? clock.summary
                      : 'The clock has not run yet.'}
                  </div>

                  {/* The two counts mean different things and have different
                      fixes, which is why the route separates them. */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginBottom: 12 }}>
                    <span className="bpx-desc">
                      Refreshes a town every <strong>{count(clock.refreshAfterDays)}</strong> days
                    </span>
                    {!clock.secretConfigured && (
                      <span className="bpxb-failed" style={{ margin: 0 }}>
                        No cron secret — every scheduled tick is being refused.
                      </span>
                    )}
                    {clock.failedRecently > 0 && (
                      <span style={{ color: '#f87171' }}>
                        {count(clock.failedRecently)} recent run(s) failed
                      </span>
                    )}
                    {clock.refusedRecently > 0 && (
                      <span style={{ color: '#fbbf24' }}>
                        {count(clock.refusedRecently)} recent tick(s) refused
                      </span>
                    )}
                  </div>

                  {!Array.isArray(clock.recent) || !clock.recent.length ? (
                    <div className="bpx-desc">
                      Nothing recorded yet. A tick that has never run and a tick that
                      runs and does nothing look the same from the towns list, which
                      is the reason this panel exists.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {clock.recent.slice(0, 8).map((r: any, i: number) => (
                        <div
                          key={`${r?.at || i}`}
                          style={{
                            display: 'flex',
                            flexWrap: 'wrap',
                            alignItems: 'baseline',
                            gap: 8,
                            paddingBottom: 8,
                            borderBottom: '1px solid #2A2A2A',
                          }}
                        >
                          {r?.ok === false
                            ? <AlertCircle size={14} color="#f87171" />
                            : <CheckCircle2 size={14} color="#34d399" />}
                          <span className="bpx-desc" style={{ minWidth: 150 }}>
                            {r?.at ? new Date(r.at).toLocaleString() : 'unknown time'}
                          </span>
                          <span style={{ color: r?.ok === false ? '#f87171' : '#d1d5db', flex: '1 1 240px' }}>
                            {r?.error || r?.why || 'No reason recorded.'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </section>

            {/*
              ── what people asked for and did not find ─────────────────

              Above the controls for opening a town, because it is the
              evidence for using them. `rankDemandGaps` was written with the
              ledger, tested, and then never called by anything: the worklist
              existed as arithmetic nobody could read. This is the screen it
              was waiting for.

              410 of the 413 rows carry a category and no words, because the
              "tell us who is missing" box was one nobody ever filled in. The
              find assistant is the only thing that has ever recorded what
              somebody actually said, which is why the phrases matter more
              than their number suggests.
            */}
            <div className="bpxb-section">
              <div className="bpxb-section-head">
                <div className="bpxb-section-name">Asked for, and not found</div>
                <div className="bpxb-section-tag">
                  who to recruit, and where to open next
                </div>
              </div>

              <div className="bpx-row">
                <span className="bpxb-note">Over the last</span>
                {[30, 90, 365].map((days) => (
                  <button
                    key={days}
                    className="bpx-chip"
                    data-on={gapDays === days}
                    onClick={() => setGapDays(days)}
                  >
                    {days === 365 ? 'year' : `${days} days`}
                  </button>
                ))}
              </div>

              {gaps.length === 0 && gapsAsked && (
                <div className="bpxb-note">
                  Nothing recorded in this window. A row lands here when
                  somebody searches, or asks the find assistant, and the
                  directory has nobody for it.
                </div>
              )}

              {/* Not the same thing at all, and saying "nothing recorded"
                  when the question never reached the server would be a
                  comfortable lie. */}
              {!gapsAsked && (
                <div className="bpxb-note">
                  We could not read the worklist. The server may be running an
                  older build than this screen.
                </div>
              )}

              {gaps.map((gap, index) => (
                <div key={`${gap.categoryId ?? 'none'}-${gap.territorySlug ?? 'none'}-${index}`} className="bpx-card">
                  <div className="bpx-card-body bpxb-biz">
                    <div className="bpxb-biz-top">
                      <div style={{ minWidth: 0, flex: '1 1 auto' }}>
                        <div className="bpxb-biz-name">
                          {/* A gap with no category is a phrase nothing could
                              be made of — the most interesting kind, and not
                              to be hidden for having no name. */}
                          {gap.category ?? 'No category matched'}
                        </div>
                        {gap.phrases?.length > 0 && (
                          <div className="bpxb-tile-services">
                            {/* Their words. "47 people asked for this" lands
                                harder with two of them beside it. */}
                            {gap.phrases.map((phrase) => `"${phrase}"`).join(' · ')}
                          </div>
                        )}
                      </div>
                      <div className="bpx-tags">
                        {gap.town && <span className="bpx-pill bpxb-pill-listed">{gap.town}</span>}
                        <span className="bpx-pill bpxb-pill-claimed">
                          {count(gap.searches)} {gap.searches === 1 ? 'search' : 'searches'}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* ── open a new one ──────────────────────────────────────── */}
            <div className="bpxb-section">
              <div className="bpxb-section-head">
                <div className="bpxb-section-name">Open a town</div>
                <div className="bpxb-section-tag">it starts hidden</div>
              </div>

              <div className="bpxb-form">
                <div className="bpxb-form-row">
                  <label>
                    Town
                    <input type="text" value={name} placeholder="Windham"
                      onChange={(e) => setName(e.target.value)} />
                  </label>
                  <label style={{ flex: '0 0 90px' }}>
                    State
                    <input type="text" value={state} maxLength={2}
                      onChange={(e) => setState(e.target.value.toUpperCase())} />
                  </label>
                </div>

                <button className="bpx-btn" disabled={busy === 'lookup' || name.trim().length < 2}
                  onClick={() => void lookUp()}>
                  {busy === 'lookup' ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}
                  Look it up
                </button>

                {/*
                  The matches, with what KIND of place each is. Asking for
                  "Merrimack, New Hampshire" offers the county, forty-five miles
                  from the town — so the kind is shown rather than assumed, and
                  the server refuses a county outright.
                */}
                {matches && matches.map((m) => (
                  <button
                    key={m.label}
                    className="bpx-btn"
                    data-on={chosen?.label === m.label}
                    style={{ textAlign: 'left', height: 'auto', minHeight: 44 }}
                    onClick={() => { setChosen(m); if (m.postcode) setPostcodes(m.postcode); }}
                  >
                    <MapPin size={14} />
                    <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <span>{m.label}</span>
                      <span className="bpxb-note">
                        {m.kind} · {m.center.lat.toFixed(4)}, {m.center.lng.toFixed(4)}
                        {m.postcode ? ` · ${m.postcode}` : ''}
                      </span>
                    </span>
                  </button>
                ))}

                {chosen && (
                  <>
                    <label>
                      Postcodes, comma separated
                      <input type="text" value={postcodes} placeholder="03087"
                        onChange={(e) => setPostcodes(e.target.value)} />
                    </label>
                    <div className="bpxb-note">
                      These bound the town. Without them the compile cannot tell
                      this town from the next one — and from Pelham the next one
                      is sometimes in Massachusetts.
                    </div>
                    <button className="bpx-btn bpx-btn-primary"
                      disabled={busy === 'open' || !postcodes.trim()}
                      onClick={() => void open()}>
                      {busy === 'open' ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />}
                      Open {name.trim()}
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* ── what we cover ───────────────────────────────────────── */}
            <div className="bpxb-section">
              <div className="bpxb-section-head">
                <div className="bpxb-section-name">Where the Exchange operates</div>
                <div className="bpxb-section-tag">{towns.length} towns</div>
              </div>

              <div className="bpx-list">
                {towns.map((t) => (
                  <div key={t.slug} className="bpx-card">
                    <div className="bpx-card-body bpxb-biz">
                      <div className="bpxb-biz-top">
                        <div style={{ minWidth: 0 }}>
                          <div className="bpxb-biz-name">{t.name}{t.state ? `, ${t.state}` : ''}</div>
                          <div className="bpxb-note">
                            {/* A count, or a dash — same reason as the health
                                report above: this came back as an object and
                                React refuses to render one. */}
                            {count(t.listings)}
                            {' '}listing{t.listings === 1 ? '' : 's'}
                            {t.postcodes?.length ? ` · ${t.postcodes.join(', ')}` : ' · no postcodes'}
                            {t.center ? ` · ${t.center.lat.toFixed(3)}, ${t.center.lng.toFixed(3)}` : ' · no centre'}
                          </div>
                        </div>
                        <span className={`bpx-pill ${t.status === 'active' ? 'bpxb-pill-claimed' : 'bpxb-pill-listed'}`}>
                          {t.status === 'active' ? 'Residents see it' : 'Hidden'}
                        </span>
                      </div>

                      <div className="bpxb-contact">
                        <button className="bpx-btn" disabled={busy === `dry:${t.slug}`}
                          onClick={() => void ingest(t.slug, false)}>
                          {busy === `dry:${t.slug}` ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
                          See what it would find
                        </button>
                        <button className="bpx-btn" disabled={busy === `compile:${t.slug}`}
                          onClick={() => void ingest(t.slug, true)}>
                          {busy === `compile:${t.slug}` ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                          Compile it
                        </button>
                        {t.status === 'active' ? (
                          <button className="bpx-btn" onClick={() => void setStatus(t.slug, 'hidden')}>
                            <EyeOff size={13} /> Hide it
                          </button>
                        ) : (
                          <button className="bpx-btn bpx-btn-primary" onClick={() => void setStatus(t.slug, 'active')}>
                            <Eye size={13} /> Show it to residents
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="bpxb-note">
                A dry run writes nothing. Compiling fills empty fields and adds
                businesses it has not seen — it never overwrites a claimed
                listing, and never replaces a detail we already hold.
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
