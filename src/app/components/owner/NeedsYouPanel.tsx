/**
 * The light Eric asked for, and it is off most of the time.
 *
 * Eric, 2026-11-30: "how dont we have some kind of blinking light or update on
 * the unitfied dashboard to show admin and owner actions are needed?"
 *
 * WHY THE LAST ONE WAS DELETED
 *
 * There was a badge. It was a number typed into a component, removed earlier
 * the same day along with the demo alerts that rendered identically to real
 * ones — so an owner with a quiet system did not see a quiet system, he saw a
 * $45,000 figure somebody had invented. `AdminAlertsPanel` still carries the
 * note about it.
 *
 * So this one draws NOTHING unless the server counted something. Every item is
 * a filter over real records (`attentionItems.ts`, tested), and the rule that
 * makes the light worth looking at is that a quiet day is silent.
 *
 * THE BLINK IS RESERVED
 *
 * Only `urgent` items pulse: money taken and not recorded, mail not sending, a
 * schedule that disagrees with its own contract, work sitting unquoted for
 * days. A draft invoice nobody has sent is worth showing and not worth
 * flashing at somebody. A light that flashes for everything is a light that
 * gets covered with tape.
 *
 * `prefers-reduced-motion` turns the pulse off — the badge and the colour still
 * carry it, so nothing is lost by not animating.
 */

import { useState, useEffect, useCallback } from 'react';
import { AlertTriangle, Clock, ChevronRight, RefreshCw, Loader2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { publicAnonKey } from '../../utils/supabase/info';
import { API_BASE_URL } from '../../lib/apiConfig';

const SERVER = `${API_BASE_URL}/make-server-3eae23a6`;

interface Item {
  kind: string;
  severity: 'urgent' | 'soon';
  count: number;
  title: string;
  detail?: string;
  route?: string;
  amount?: number;
}

export default function NeedsYouPanel({ onNavigate }: { onNavigate?: (route: string) => void }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [urgent, setUrgent] = useState(false);
  const [checking, setChecking] = useState(false);

  const load = useCallback(async () => {
    setChecking(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`${SERVER}/attention`, {
        headers: { Authorization: `Bearer ${session?.access_token || publicAnonKey}` },
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body?.success) {
        setItems(Array.isArray(body.items) ? body.items : []);
        setUrgent(Boolean(body.urgent));
      } else {
        /*
         * A failed read shows NOTHING, not an empty state. "Nothing needs you"
         * and "we could not find out" are different sentences and only one of
         * them is reassuring — and a 403 for a non-admin should simply mean
         * this panel is absent.
         */
        setItems(null);
      }
    } catch {
      setItems(null);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  /* Silent on a quiet day. The whole point. */
  if (!items || items.length === 0) return null;

  const go = (route?: string) => {
    if (!route) return;
    if (onNavigate) onNavigate(route);
    else window.location.href = `/${route}`;
  };

  return (
    <div className={`mb-4 rounded-2xl border p-4 ${
      urgent ? 'border-red-500/40 bg-red-500/[0.04]' : 'border-amber-500/40 bg-amber-500/[0.04]'
    }`}>
      <div className="mb-3 flex items-center gap-2.5">
        {/*
          The light. A dot rather than a whole flashing panel: it reads at a
          glance from across a room and does not make the text hard to read.
        */}
        <span className="relative flex h-2.5 w-2.5 shrink-0">
          {urgent && (
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-75 motion-reduce:hidden" />
          )}
          <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${urgent ? 'bg-red-500' : 'bg-amber-400'}`} />
        </span>
        <h2 className={`text-sm font-black ${urgent ? 'text-red-200' : 'text-amber-200'}`}>
          {items.length} thing{items.length === 1 ? '' : 's'} need you
        </h2>
        <button
          type="button"
          onClick={load}
          disabled={checking}
          title="Check again"
          className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2 py-1 text-[11px] font-bold text-gray-400 transition hover:border-white/25 hover:text-white disabled:opacity-50"
        >
          {checking ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
          {checking ? 'Checking' : 'Recheck'}
        </button>
      </div>

      <ul className="space-y-2">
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
    </div>
  );
}
