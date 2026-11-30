/**
 * Offering somebody a few days, and letting them say "none of those".
 *
 * Eric, 2026-11-29: *"i would like to choose a few dates and times and send it
 * to the customer to confirm or request back a date and time"*.
 *
 * WHY AN OFFER AND NOT A BOOKING
 *
 * The office knows who is working and what else is on that morning; the
 * customer knows when they will be home. Neither one of them can answer the
 * other's half, and the previous shape made the office guess: it booked a day
 * and the customer found out afterwards. So the office proposes, the customer
 * picks, and the appointment is written at the moment those two agree.
 *
 * WHY THE CUSTOMER MAY COUNTER
 *
 * Because *"or request back a date and time"* is the half that saves the job.
 * Three dates that are all wrong, with no way to say so, leaves somebody who
 * has paid a non-refundable deposit with nothing to do but ring and complain.
 * A counter is not a booking and deliberately cannot become one on its own: it
 * goes back to the office, who know whether anybody can work it.
 *
 * WHY THE IDS ARE RANDOM
 *
 * An offer can be replaced — the office sends three dates, nothing comes
 * back, they send three better ones. A stale page still showing the first set
 * must not be able to accept the second set's second slot by position, which is
 * exactly what `slot_2` would do. Random ids make a stale acceptance a refusal
 * that says the dates have changed, instead of a silent booking of a day the
 * customer never saw.
 *
 * WHAT IS NOT HERE
 *
 * Whether anybody can actually work a day. That is `availabilityOn`, which
 * `MasterScheduling`, `ServiceScheduling` and the junk booking route already
 * share, and a fourth copy of it written here would be the one that drifts.
 * This file validates shapes and decides what the customer may see.
 */

/** Eric asked for "a few". Four is a few; a wall of dates is a form. */
export const MAX_JUNK_SLOTS = 4;

/** Default length of a junk job when the office does not say. */
export const DEFAULT_JUNK_HOURS = 2;

export interface JunkSlot {
  id: string;
  /** YYYY-MM-DD, the same shape every appointment in this system stores. */
  date: string;
  /** HH:MM, 24-hour. */
  time: string;
  hours: number;
  employeeId: string;
  employeeName: string;
}

export interface JunkSlotOffer {
  offeredAt: string;
  offeredBy: string;
  slots: JunkSlot[];
}

export interface JunkSlotRequest {
  requestedAt: string;
  date: string;
  time: string | null;
  note: string | null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Today where the server stands, as the same string shape as a slot date. */
export function todayStamp(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Read a proposed set of slots off a request body.
 *
 * Shapes only, and the office's own figures are still checked: `hours` is
 * clamped rather than trusted, because a twenty-hour junk job is a typo and a
 * zero-hour one books a van for no time at all.
 *
 * A date in the past is refused rather than clamped. The office picking last
 * Tuesday is a slip, and offering it would put a day on the customer's screen
 * that can never be worked.
 */
export function readSlotProposals(
  body: any,
  now: Date = new Date(),
): { ok: true; slots: Array<Omit<JunkSlot, 'id' | 'employeeName'>> } | { ok: false; error: string } {
  const raw = Array.isArray(body?.slots) ? body.slots : null;
  if (!raw || raw.length === 0) {
    return { ok: false, error: 'Pick at least one date and time to offer.' };
  }
  if (raw.length > MAX_JUNK_SLOTS) {
    return { ok: false, error: `Offer up to ${MAX_JUNK_SLOTS} dates at a time, not ${raw.length}.` };
  }

  const today = todayStamp(now);
  const seen = new Set<string>();
  const slots: Array<Omit<JunkSlot, 'id' | 'employeeName'>> = [];

  for (const entry of raw) {
    const date = String(entry?.date || '').trim();
    const time = String(entry?.time || '').trim();
    const employeeId = String(entry?.employeeId || '').trim();

    if (!DATE.test(date)) return { ok: false, error: 'Every date has to be a real date, as YYYY-MM-DD.' };
    if (!TIME.test(time)) return { ok: false, error: `Give ${date} a time, as HH:MM.` };
    if (date < today) return { ok: false, error: `${date} is in the past, so nobody can be offered it.` };
    if (!employeeId) return { ok: false, error: `Say who is going on ${date}.` };

    /*
     * The same day, time and person twice is one slot, not two. Offering a
     * duplicate would show the customer two identical buttons and book
     * whichever they pressed, which looks like the page is broken.
     */
    const key = `${date}T${time}:${employeeId}`;
    if (seen.has(key)) continue;
    seen.add(key);

    slots.push({
      date,
      time,
      employeeId,
      hours: Math.min(12, Math.max(1, Number(entry?.hours) || DEFAULT_JUNK_HOURS)),
    });
  }

  if (slots.length === 0) return { ok: false, error: 'Pick at least one date and time to offer.' };
  return { ok: true, slots };
}

/** The stored offer. Ids minted here, so nothing downstream invents one. */
export function slotOfferRecord(
  slots: Array<Omit<JunkSlot, 'id'>>,
  opts: { offeredBy: string; offeredAt: string },
): JunkSlotOffer {
  return {
    offeredAt: opts.offeredAt,
    offeredBy: opts.offeredBy,
    slots: slots.map((s) => ({
      ...s,
      id: `s_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
    })),
  };
}

/**
 * The offer as the customer may see it.
 *
 * WITHOUT THE CREW. Who is coming is an operational detail that changes when
 * somebody calls in sick, and putting a name on the customer's screen turns a
 * reassignment into a broken promise. The hours go too: "two crew hours" is the
 * figure the labour rate is read off, which is the whole point of
 * `customerFacingLines`.
 */
export function customerSlotOffer(estimate: any): Array<{ id: string; date: string; time: string }> {
  const slots = estimate?.slotOffer?.slots;
  if (!Array.isArray(slots)) return [];
  return slots
    .filter((s: any) => s?.id && s?.date && s?.time)
    .map((s: any) => ({ id: String(s.id), date: String(s.date), time: String(s.time) }));
}

/** The slot the customer pressed, or null when the offer has moved on. */
export function findOfferedSlot(estimate: any, slotId: unknown): JunkSlot | null {
  const wanted = String(slotId || '').trim();
  if (!wanted) return null;
  const slots = estimate?.slotOffer?.slots;
  if (!Array.isArray(slots)) return null;
  return slots.find((s: any) => String(s?.id) === wanted) || null;
}

/**
 * Read a customer's counter-proposal.
 *
 * A date is required and a time is not: "Thursday, any time" is a useful answer
 * and demanding HH:MM from somebody on a phone in a basement is how the answer
 * never arrives. The note is their words and is kept verbatim, bounded, and
 * never read as an instruction by anything.
 */
export function readSlotRequest(
  body: any,
  now: Date = new Date(),
): { ok: true; request: Omit<JunkSlotRequest, 'requestedAt'> } | { ok: false; error: string } {
  const date = String(body?.date || '').trim();
  const time = String(body?.time || '').trim();

  if (!DATE.test(date)) return { ok: false, error: 'Tell us which day suits you.' };
  if (date < todayStamp(now)) return { ok: false, error: 'That day has already gone — pick one coming up.' };
  if (time && !TIME.test(time)) return { ok: false, error: 'That time did not read as a time.' };

  return {
    ok: true,
    request: {
      date,
      time: time || null,
      note: String(body?.note || '').slice(0, 500) || null,
    },
  };
}

/**
 * The message the office sends.
 *
 * WHY THE SERVER WRITES IT
 *
 * Texting is still waiting on carrier approval and most of these callers leave
 * a phone and no email, so the office copies this into whatever they are using.
 * It is built here rather than in the browser for the reason the deposit terms
 * are: the sentence a customer is sent should not depend on which screen sent
 * it. `A failed send left the deposit link on the clipboard and nowhere else`
 * is the other half of that lesson — the caller shows this on the page, so a
 * failed clipboard write never loses it.
 */
export function slotOfferMessage(offer: JunkSlotOffer, portalUrl: string): string {
  const lines = offer.slots.map((s) => `  ${prettyDay(s.date)} at ${prettyTime(s.time)}`);
  return [
    'We can take your junk removal on any of these:',
    ...lines,
    '',
    `Pick one here, or send us a day that suits you better: ${portalUrl}`,
  ].join('\n');
}

/** Monday 1 December, from a plain date string and no timezone surprises. */
export function prettyDay(date: string): string {
  if (!DATE.test(date)) return date;
  const [y, m, d] = date.split('-').map(Number);
  /* Constructed as local parts rather than parsed as UTC: `new Date('2026-12-01')`
     is midnight UTC, which is the previous evening in New Hampshire and prints
     the wrong day for half the year. */
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    weekday: 'long', day: 'numeric', month: 'long',
  });
}

/** 9:00 AM from 09:00. */
export function prettyTime(time: string): string {
  if (!TIME.test(time)) return time;
  const [h, min] = time.split(':').map(Number);
  const suffix = h < 12 ? 'AM' : 'PM';
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(min).padStart(2, '0')} ${suffix}`;
}
