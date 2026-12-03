/**
 * The light Eric asked for, as a section that is always there.
 *
 * Eric, 2026-11-30: "how dont we have some kind of blinking light or update on
 * the unitfied dashboard to show admin and owner actions are needed?"
 *
 * Eric, 2026-12-01, having had the first version for a day: "i still dont see
 * anything on the unified dash that updates every 30 seconds to alert someone
 * that things need attention it just gets lost in the app. wwe should be a
 * decicated section."
 *
 * WHAT WAS WRONG WITH THE FIRST VERSION
 *
 * It loaded once on mount and returned `null` whenever there was nothing to
 * say. Both were deliberate and both were wrong for what he needed.
 *
 *   loaded once      "an update every 30 seconds" was the ask, and a panel
 *                    read at page load is a panel that is already stale by
 *                    the time something happens. A $17,000 deposit sat
 *                    unrecorded for 31 minutes; the whole point is to notice
 *                    without being asked.
 *   rendered nothing the reasoning was that a quiet day should be silent, so
 *                    the light stays worth looking at. But a section that is
 *                    absent most of the time cannot be FOUND, and an owner
 *                    who has never seen it has no reason to believe it works.
 *                    "It just gets lost in the app" is what that feels like.
 *
 * So the section is permanent and the ALARM is still conditional. A quiet day
 * is one calm line saying so, with the time it last checked — which is also
 * the only honest way to show a thing is live. Only urgent items pulse.
 *
 * WHAT HAS NOT CHANGED, because it is what makes the panel trustworthy:
 *
 *   - every item is a count of real records (`attentionItems.ts`, tested).
 *     There was a badge here before that was a number typed into a component,
 *     removed along with demo alerts that rendered identically to real ones —
 *     an owner with a quiet system saw a $45,000 figure somebody invented.
 *     `AdminAlertsPanel` still carries the note.
 *   - "nothing needs you" and "we could not find out" stay different
 *     sentences. A failed read says so; it never shows all-clear.
 *   - a 403 renders nothing at all. This is an owner and administrator panel,
 *     and for anybody else it should simply not exist.
 *   - `prefers-reduced-motion` turns the pulse off; the colour and the count
 *     still carry it.
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import {
  AlertTriangle, Clock, ChevronRight, RefreshCw, Loader2, CheckCircle2, CloudOff,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { publicAnonKey } from '../../utils/supabase/info';
import { API_BASE_URL } from '../../lib/apiConfig';

const SERVER = `${API_BASE_URL}/make-server-3eae23a6`;

/**
 * Thirty seconds, because that is what he asked for.
 *
 * It is a cheap request — one read of records this server already holds — and
 * it only runs while the tab is actually in front of somebody. A dashboard
 * left open on a second monitor overnight makes no requests at all.
 */
const EVERY_MS = 30_000;

interface Item {
  kind: string;
  severity: 'urgent' | 'soon';
  count: number;
  title: string;
  detail?: string;
  route?: string;
  amount?: number;
}

type State =
  | { phase: 'first-load' }
  | { phase: 'ready'; items: Item[]; urgent: boolean; at: Date }
  | { phase: 'unreadable'; why: string }
  /** Not an administrator. The panel is absent, not empty. */
  | { phase: 'hidden' };

export default function NeedsYouPanel({ onNavigate }: { onNavigate?: (route: string) => void }) {
  const [state, setState] = useState<State>({ phase: 'first-load' });
  const [checking, setChecking] = useState(false);
  /* So an in-flight poll cannot write over a newer manual refresh. */
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setChecking(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`${SERVER}/attention`, {
        headers: { Authorization: `Bearer ${session?.access_token || publicAnonKey}` },
      });
      if (mine !== seq.current) return;

      /*
       * 401 and 403 are not failures, they are "this panel is not yours".
       * Rendering an error box to a crew member who opened the dashboard
       * would be telling them about a wall they are not meant to see.
       */
      if (res.status === 401 || res.status === 403) {
        setState({ phase: 'hidden' });
        return;
      }

      const body = await res.json().catch(() => ({} as any));
      if (res.ok && body?.success) {
        setState({
          phase: 'ready',
          items: Array.isArray(body.items) ? body.items : [],
          urgent: Boolean(body.urgent),
          at: new Date(),
        });
      } else {
        setState({
          phase: 'unreadable',
          why: String(body?.error || `The server answered ${res.status}.`),
        });
      }
    } catch (e: any) {
      if (mine !== seq.current) return;
      setState({ phase: 'unreadable', why: e?.message || 'The server could not be reached.' });
    } finally {
      if (mine === seq.current) setChecking(false);
    }
  }, []);

  /**
   * The thirty seconds, and nothing while nobody is looking.
   *
   * `visibilitychange` does two jobs: it stops the polling on a backgrounded
   * tab, and it refreshes IMMEDIATELY on return — which is the moment the
   * answer matters, and the moment a 30-second timer would otherwise make him
   * wait for.
   */
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;

    const start = () => {
      if (timer !== null) return;
      timer = setInterval(() => { void load(); }, EVERY_MS);
    };
    const stop = () => {
      if (timer === null) return;
      clearInterval(timer);
      timer = null;
    };

    const onVisibility = () => {
      if (document.hidden) { stop(); return; }
      void load();
      start();
    };

    void load();
    if (!document.hidden) start();
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [load]);

  if (state.phase === 'hidden') return null;

  const go = (route?: string) => {
    if (!route) return;
    if (onNavigate) onNavigate(route);
    else window.location.href = `/${route}`;
  };

  const items = state.phase === 'ready' ? state.items : [];
  const urgent = state.phase === 'ready' && state.urgent;
  const clear = state.phase === 'ready' && items.length === 0;
  const broken = state.phase === 'unreadable';

  const frame = urgent
    ? 'border-red-500/40 bg-red-500/[0.04]'
    : items.length > 0
      ? 'border-amber-500/40 bg-amber-500/[0.04]'
      : broken
        ? 'border-[#2A2A2A] bg-black/20'
        : 'border-emerald-500/25 bg-emerald-500/[0.03]';

  const dot = urgent
    ? 'bg-red-500'
    : items.length > 0
      ? 'bg-amber-400'
      : broken
        ? 'bg-gray-500'
        : 'bg-emerald-400';

  const heading = state.phase === 'first-load'
    ? 'Checking what needs you'
    : broken
      ? 'Could not check what needs you'
      : items.length === 0
        ? 'Nothing needs you'
        : `${items.length} thing${items.length === 1 ? '' : 's'} need you`;

  const headingTone = urgent
    ? 'text-red-200'
    : items.length > 0
      ? 'text-amber-200'
      : broken
        ? 'text-gray-300'
        : 'text-emerald-200';

  return (
    <section aria-label="Needs you" className={`mb-4 rounded-2xl border p-4 ${frame}`}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        {/* The light. A dot, so it reads from across a room without making
            the text underneath hard to read. */}
        <span className="relative flex h-2.5 w-2.5 shrink-0">
          {urgent && (
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-75 motion-reduce:hidden" />
          )}
          <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${dot}`} />
        </span>

        <h2 className={`text-sm font-black ${headingTone}`}>{heading}</h2>

        {/*
          The clock is the point of the quiet state. "Nothing needs you" on its
          own is indistinguishable from a panel that has stopped working, which
          is the complaint this is answering — so the section says when it last
          looked, and that line moves every thirty seconds.
        */}
        {state.phase === 'ready' && (
          <span className="text-[11px] font-semibold text-gray-500">
            checked {state.at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' })}
          </span>
        )}

        <button
          type="button"
          onClick={() => { void load(); }}
          disabled={checking}
          title="Check again now"
          className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2 py-1 text-[11px] font-bold text-gray-400 transition hover:border-white/25 hover:text-white disabled:opacity-50"
        >
          {checking ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
          {checking ? 'Checking' : 'Recheck'}
        </button>
      </div>

      {clear && (
        <p className="mt-2 flex items-center gap-2 text-[12px] text-gray-400">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          No unconfirmed payments, no schedule that disagrees with its contract,
          nothing unquoted and nobody waiting to be added to the team.
        </p>
      )}

      {broken && (
        <p className="mt-2 flex items-start gap-2 text-[12px] text-gray-400">
          <CloudOff className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gray-500" />
          <span>
            {state.why}
            {' '}This is not an all-clear — it means the check itself did not run.
          </span>
        </p>
      )}

      {items.length > 0 && (
        <ul className="mt-3 space-y-2">
          {items.map((item) => (
            <li key={item.kind}>
              <button
                type="button"
                onClick={() => go(item.route)}
                disabled={!item.route}
                className={`flex w-full items-start gap-2.5 rounded-xl border p-3 text-left transition ${
                  item.route ? 'hover:border-white/25 hover:bg-white/[0.03]' : 'cursor-default'
                } ${item.severity === 'urgent'
                  ? 'border-red-500/25 bg-red-500/[0.03]'
                  : 'border-[#2A2A2A] bg-black/20'}`}
              >
                {item.severity === 'urgent'
                  ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                  : <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />}
                <span className="min-w-0 flex-1">
                  <span className={`block text-[13px] font-bold ${
                    item.severity === 'urgent' ? 'text-red-100' : 'text-gray-200'
                  }`}>
                    {item.title}
                  </span>
                  {item.detail && (
                    <span className="mt-0.5 block text-[11px] leading-4 text-gray-400">{item.detail}</span>
                  )}
                </span>
                {item.route && <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-gray-600" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
