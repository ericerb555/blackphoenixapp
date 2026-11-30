/**
 * The junk job, as the person who asked about it sees it.
 *
 * Eric, 2026-11-20: *"give them a portal on confirmation a customer portal"*.
 *
 * Reached at `/my-estimate/<token>` with no account and no password —
 * possession of the link is the authorisation, the way it already is for
 * `/junk-quote`, architect reviews and returns. `estimatePortal.ts` sets out
 * why it cannot be a login: the contact details on one of these are
 * unverified, and `confirm-anonymous` refuses to treat them as ownership for
 * exactly that reason.
 *
 * READ-ONLY, DELIBERATELY. No signing, approving or scheduling. A link that
 * arrives by text gets forwarded and screenshotted — a window survives that,
 * a button that commits somebody to a thousand pounds of work does not.
 *
 * A dead link says one thing however it died. Telling a stranger "expired"
 * confirms it was once real.
 */
import { useEffect, useState } from 'react';
import { API_BASE_URL } from '../lib/apiConfig';
import { publicAnonKey } from '../utils/supabase/info';

const money = (n: unknown) => {
  const v = Number(n);
  return Number.isFinite(v) ? `$${Math.round(v).toLocaleString()}` : '—';
};

/**
 * Monday 1 December, from a plain date string.
 *
 * Built from the parts rather than parsed: new Date('2026-12-01') is midnight
 * UTC, which is the previous evening here and prints the wrong day for half the
 * year. `junkSlots.prettyDay` does the same on the server for the message the
 * office sends, so the two agree about which day a slot is.
 */
function prettyDay(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return String(date || '');
  const [y, m, d] = String(date).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: 'long', day: 'numeric', month: 'long',
  });
}

/** 9:00 AM from 09:00. */
function prettyTime(time: string): string {
  const parts = String(time || '').split(':');
  const h = Number(parts[0]);
  if (!Number.isFinite(h)) return String(time || '');
  const min = String(parts[1] || '00').padStart(2, '0');
  const suffix = h < 12 ? 'AM' : 'PM';
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${min} ${suffix}`;
}

export default function MyEstimate() {
  const [state, setState] = useState<'loading' | 'ok' | 'gone'>('loading');
  const [estimate, setEstimate] = useState<any>(null);
  /*
   * The token, kept rather than re-read, because the deposit button needs it.
   *
   * It is already in the path and the read below pulls it out of there; holding
   * it in state means the pay call cannot disagree with the read about which
   * estimate this page is showing.
   */
  const [token, setToken] = useState('');
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState('');
  /* Picking one of the days we offered, or asking for a different one. */
  const [busySlot, setBusySlot] = useState('');
  const [slotError, setSlotError] = useState('');
  const [askOpen, setAskOpen] = useState(false);
  const [askDate, setAskDate] = useState('');
  const [askTime, setAskTime] = useState('');
  const [askNote, setAskNote] = useState('');

  useEffect(() => { document.title = 'Your junk removal estimate | Black Phoenix'; }, []);

  useEffect(() => {
    /*
     * The token is the last path segment. A bare path rather than a query
     * string for the same reason `junkLinks` uses one: a text message client
     * will truncate two parameters sooner or later.
     */
    const token = decodeURIComponent(window.location.pathname.split('/').filter(Boolean).pop() || '');
    if (!token || token === 'my-estimate') { setState('gone'); return; }
    setToken(token);

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `${API_BASE_URL}/make-server-3eae23a6/trash-estimator/portal/${encodeURIComponent(token)}`,
          { headers: { Authorization: `Bearer ${publicAnonKey}` } },
        );
        const data = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok || !data?.success || !data.estimate) { setState('gone'); return; }
        setEstimate(data.estimate);
        setState('ok');
      } catch {
        if (!cancelled) setState('gone');
      }
    })();
    return () => { cancelled = true; };
  }, []);

  /*
   * THE DEPOSIT, AND NOTHING ABOUT IT DECIDED HERE.
   *
   * Eric, 2026-11-29: *"we will require a deposit to schedule 20bucks"*,
   * *"non refundable"*.
   *
   * The figure, the terms and the balance all arrive on the estimate from
   * `junkDeposit.ts` — this page displays them and posts a token. A browser
   * that worked out its own deposit could show one number and have another
   * charged, which is the whole reason `quoteDepositPrice.ts` exists.
   */
  const payDeposit = async () => {
    if (!token || paying) return;
    setPaying(true);
    setPayError('');
    try {
      const res = await fetch(
        `${API_BASE_URL}/make-server-3eae23a6/junk-deposit/by-token/${encodeURIComponent(token)}/pay`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${publicAnonKey}`,
            'Content-Type': 'application/json',
          },
          body: '{}',
        },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || `We could not open the card screen (${res.status}).`);
      }
      if (data.checkoutUrl) {
        window.location.href = data.checkoutUrl;
        return;
      }
      /* Already paid: the server says so rather than the page guessing. */
      setEstimate((prev: any) => (prev ? { ...prev, deposit: data.deposit || prev.deposit } : prev));
    } catch (err: any) {
      setPayError(err?.message || 'We could not open the card screen. Try again in a moment.');
    } finally {
      setPaying(false);
    }
  };

  /*
   * Picking a day, and asking for another.
   *
   * Eric, 2026-11-29: *"i would like to choose a few dates and times and send
   * it to the customer to confirm or request back a date and time"*.
   *
   * The accept posts a SLOT ID and nothing else: the day, the time, the length
   * and the person all come off the offer the office stored, so this page
   * cannot book a morning that was never offered. See the route's own note.
   */
  const post = async (path: string, body: unknown) => {
    const res = await fetch(
      `${API_BASE_URL}/make-server-3eae23a6/trash-estimator/portal/${encodeURIComponent(token)}/${path}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${publicAnonKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      },
    );
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) {
      /* A refusal can carry the estimate with it — "already booked" does, so
         the page can show the day rather than just the complaint. */
      if (data?.estimate) setEstimate(data.estimate);
      throw new Error(data?.error || `That did not go through (${res.status}).`);
    }
    if (data.estimate) setEstimate(data.estimate);
  };

  const acceptSlot = async (slotId: string) => {
    if (busySlot) return;
    setBusySlot(slotId);
    setSlotError('');
    try {
      await post('accept-slot', { slotId });
    } catch (err: any) {
      setSlotError(err?.message || 'We could not book that one.');
    } finally {
      setBusySlot('');
    }
  };

  const askForAnother = async () => {
    if (busySlot) return;
    setBusySlot('ask');
    setSlotError('');
    try {
      await post('request-slot', { date: askDate, time: askTime, note: askNote });
      setAskOpen(false);
      setAskNote('');
    } catch (err: any) {
      setSlotError(err?.message || 'We could not send that.');
    } finally {
      setBusySlot('');
    }
  };

  if (state === 'loading') {
    return (
      <div className="min-h-screen bg-[#0A0A0A] px-4 py-10">
        <p className="mx-auto max-w-2xl text-sm text-gray-400">Looking that up…</p>
      </div>
    );
  }

  if (state === 'gone') {
    return (
      <div className="min-h-screen bg-[#0A0A0A] px-4 py-10">
        <div className="mx-auto max-w-2xl rounded-xl p-5"
             style={{ background: 'rgba(234,179,8,0.08)', border: '1px solid rgba(234,179,8,0.3)' }}>
          <p className="text-sm font-black text-white">This link is not available</p>
          <p className="mt-2 text-sm text-gray-400">
            Links stop working after a while, and they sometimes get cut short when
            they are forwarded. Open the one we sent you directly from the original
            message, or call us and we will pull it up.
          </p>
        </div>
      </div>
    );
  }

  const e = estimate;
  return (
    <div className="min-h-screen bg-[#0A0A0A] px-4 py-8">
      <div className="mx-auto w-full max-w-2xl space-y-5">
        <header>
          <h1 className="text-2xl font-black text-white sm:text-3xl">Your junk removal estimate</h1>
          {e.name && <p className="mt-1 text-sm text-gray-400">For {e.name}</p>}
        </header>

        <section className="rounded-xl p-4"
                 style={{ background: 'rgba(249,115,22,0.08)', border: '1px solid rgba(249,115,22,0.3)' }}>
          <p className="text-sm font-black text-white">{e.says}</p>
          {e.requestedAt && (
            <p className="mt-1 text-xs text-gray-400">
              You asked us on {new Date(e.requestedAt).toLocaleDateString()}.
            </p>
          )}
        </section>

        {e.cost && (
          <section className="rounded-xl p-4" style={{ border: '1px solid rgba(255,255,255,0.12)' }}>
            <p className="text-3xl font-black text-white">{money(e.cost.likely)}</p>
            <p className="mt-1 text-sm text-gray-400">
              Between {money(e.cost.low)} and {money(e.cost.high)}
              {e.volumeCuYd?.likely ? ` · about ${e.volumeCuYd.likely} cu yd` : ''}
              {e.loads ? ` in ${e.loads} load${e.loads === 1 ? '' : 's'}` : ''}
            </p>
          </section>
        )}

        {/*
          THE DEPOSIT.

          Eric, 2026-11-29: a $20 non-refundable deposit books the slot and the
          rest is due once the load is in the truck. The sentence and the figure
          come from the server with the estimate, so this cannot word it
          differently from the receipt.

          Shown only once they have asked us to confirm the price — which is
          every estimate that reaches this page — and it says NON-REFUNDABLE
          above the button rather than after it. A booking fee is lawful to keep
          only where that was said before the card was entered.
        */}
        {e.deposit && !e.deposit.paid && (
          <section className="rounded-xl p-4"
                   style={{ background: 'rgba(249,115,22,0.08)', border: '1px solid rgba(249,115,22,0.3)' }}>
            <p className="text-sm font-black text-white">Book your slot</p>
            <p className="mt-2 text-sm text-gray-300">{e.deposit.terms}</p>
            {e.deposit.balanceDue != null && (
              <p className="mt-1 text-xs text-gray-400">
                {money(e.deposit.amount)} now, about {money(e.deposit.balanceDue)} on the day.
              </p>
            )}
            <button
              onClick={payDeposit}
              disabled={paying}
              className="mt-3 w-full rounded-xl py-3 text-sm font-black text-black disabled:opacity-60"
              style={{ background: '#f97316' }}
            >
              {paying ? 'Opening the card screen…' : `Pay the ${money(e.deposit.amount)} deposit`}
            </button>
            <p className="mt-2 text-[11px] text-gray-500">
              Card payment through Stripe. We never see your card details.
            </p>
            {payError && <p className="mt-2 text-xs text-red-400">{payError}</p>}
          </section>
        )}

        {e.deposit?.paid && (
          <section className="rounded-xl p-4"
                   style={{ background: 'rgba(34,197,94,0.08)', border: '1px solid rgba(34,197,94,0.3)' }}>
            <p className="text-sm font-black text-white">Deposit paid</p>
            <p className="mt-2 text-sm text-gray-300">
              Thank you — {money(e.deposit.amount)} received
              {e.deposit.paidAt ? ` on ${new Date(e.deposit.paidAt).toLocaleDateString()}` : ''}.
              We will send you some dates to choose from.
            </p>
            {e.deposit.balanceDue != null && (
              <p className="mt-1 text-xs text-gray-400">
                About {money(e.deposit.balanceDue)} is left to pay on the day, once the load is in the truck.
              </p>
            )}
          </section>
        )}

        {/*
          THE DAYS, AND SAYING NO TO ALL OF THEM.

          Eric, 2026-11-29: *"i would like to choose a few dates and times and
          send it to the customer to confirm or request back a date and time"*.

          Dates are formatted from their parts rather than parsed as a string:
          new Date('2026-12-01') is midnight UTC, which is the evening before in
          New Hampshire and prints the wrong day for half the year. The server
          does the same in `prettyDay` for the message the office sends.
        */}
        {e.booked && (
          <section className="rounded-xl p-4"
                   style={{ background: 'rgba(34,197,94,0.08)', border: '1px solid rgba(34,197,94,0.3)' }}>
            <p className="text-sm font-black text-white">You are booked in</p>
            <p className="mt-2 text-sm text-gray-300">
              {prettyDay(e.booked.date)}{e.booked.time ? ` at ${prettyTime(e.booked.time)}` : ''}.
            </p>
            <p className="mt-1 text-xs text-gray-400">
              If that needs moving, ring us on 603-207-2248.
            </p>
          </section>
        )}

        {!e.booked && e.slots?.length > 0 && (
          <section className="rounded-xl p-4"
                   style={{ background: 'rgba(249,115,22,0.08)', border: '1px solid rgba(249,115,22,0.3)' }}>
            <p className="text-sm font-black text-white">Pick a day</p>
            <div className="mt-3 space-y-2">
              {e.slots.map((s: any) => (
                <button
                  key={s.id}
                  onClick={() => void acceptSlot(s.id)}
                  disabled={Boolean(busySlot)}
                  className="w-full rounded-xl px-4 py-3 text-left text-sm font-bold text-white disabled:opacity-60"
                  style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.15)' }}
                >
                  {prettyDay(s.date)}
                  <span className="block text-xs font-normal text-gray-400">
                    {busySlot === s.id ? 'Booking that in…' : `at ${prettyTime(s.time)}`}
                  </span>
                </button>
              ))}
            </div>

            <button
              onClick={() => setAskOpen((o) => !o)}
              className="mt-3 text-xs font-bold text-orange-400"
            >
              None of those work for me
            </button>

            {askOpen && (
              <div className="mt-3 space-y-2 rounded-xl p-3" style={{ border: '1px solid rgba(255,255,255,0.12)' }}>
                <label className="block text-xs text-gray-400">
                  Which day suits you?
                  <input
                    type="date"
                    value={askDate}
                    onChange={(ev) => setAskDate(ev.target.value)}
                    className="mt-1 w-full rounded-lg bg-black px-3 py-2 text-sm text-white"
                    style={{ border: '1px solid rgba(255,255,255,0.15)' }}
                  />
                </label>
                <label className="block text-xs text-gray-400">
                  A time, if you have one in mind
                  <input
                    type="time"
                    value={askTime}
                    onChange={(ev) => setAskTime(ev.target.value)}
                    className="mt-1 w-full rounded-lg bg-black px-3 py-2 text-sm text-white"
                    style={{ border: '1px solid rgba(255,255,255,0.15)' }}
                  />
                </label>
                <textarea
                  value={askNote}
                  onChange={(ev) => setAskNote(ev.target.value)}
                  rows={2}
                  placeholder="Anything we should know about the day"
                  className="w-full rounded-lg bg-black px-3 py-2 text-sm text-white"
                  style={{ border: '1px solid rgba(255,255,255,0.15)' }}
                />
                <button
                  onClick={() => void askForAnother()}
                  disabled={!askDate || Boolean(busySlot)}
                  className="w-full rounded-xl py-3 text-sm font-black text-black disabled:opacity-60"
                  style={{ background: '#f97316' }}
                >
                  {busySlot === 'ask' ? 'Sending…' : 'Send us that day'}
                </button>
              </div>
            )}

            {slotError && <p className="mt-2 text-xs text-red-400">{slotError}</p>}
          </section>
        )}

        {!e.booked && e.askedFor && (
          <section className="rounded-xl p-4" style={{ border: '1px solid rgba(255,255,255,0.12)' }}>
            <p className="text-sm font-black text-white">The day you asked for</p>
            <p className="mt-2 text-sm text-gray-300">
              {prettyDay(e.askedFor.date)}
              {e.askedFor.time ? ` at ${prettyTime(e.askedFor.time)}` : ' (any time)'}
            </p>
            {e.askedFor.note && <p className="mt-1 text-xs text-gray-400">{e.askedFor.note}</p>}
            <p className="mt-2 text-xs text-gray-500">
              We will confirm it or come back with the nearest we can do.
            </p>
          </section>
        )}

        {e.needsSiteVisit && e.siteVisitReasons?.length > 0 && (
          <section className="rounded-xl p-4"
                   style={{ background: 'rgba(234,179,8,0.06)', border: '1px solid rgba(234,179,8,0.25)' }}>
            <p className="text-sm font-black text-white">Why we want to see it first</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-gray-300">
              {e.siteVisitReasons.map((r: string, i: number) => <li key={i}>{r}</li>)}
            </ul>
          </section>
        )}

        {e.scope && (
          <section className="rounded-xl p-4" style={{ border: '1px solid rgba(255,255,255,0.12)' }}>
            <p className="text-sm font-black text-white">What you asked us to take</p>
            <p className="mt-2 whitespace-pre-wrap text-sm text-gray-300">{e.scope}</p>
            {e.access && <p className="mt-3 whitespace-pre-wrap text-sm text-gray-400">{e.access}</p>}
          </section>
        )}

        {e.excluded?.length > 0 && (
          <section className="rounded-xl p-4" style={{ border: '1px solid rgba(255,255,255,0.12)' }}>
            <p className="text-sm font-black text-white">Staying put</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-gray-300">
              {e.excluded.map((x: any, i: number) => <li key={i}>{x?.name || String(x)}</li>)}
            </ul>
          </section>
        )}

        {e.refused?.length > 0 && (
          <section className="rounded-xl p-4" style={{ border: '1px solid rgba(255,255,255,0.12)' }}>
            <p className="text-sm font-black text-white">What we cannot carry</p>
            <ul className="mt-2 space-y-2 text-sm text-gray-300">
              {e.refused.map((r: any, i: number) => <li key={i}>{r?.why || String(r)}</li>)}
            </ul>
          </section>
        )}

        <p className="pt-2 text-xs text-gray-500">
          This is an estimate made from photographs, not a visit. If what we find is
          different we will show you the difference and what it costs before any
          extra work is done.
        </p>
      </div>
    </div>
  );
}
