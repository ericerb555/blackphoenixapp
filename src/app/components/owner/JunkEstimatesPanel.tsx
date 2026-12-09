/**
 * The estimates waiting on us: booking a junk job in, and approving a project.
 *
 * Eric, 2026-11-17: *"can we add a scheduling feature to the junk removal once
 * a price is submitted for review by us?"*
 *
 * WHY THIS PANEL HAD TO EXIST BEFORE SCHEDULING COULD
 *
 * `ask-us-to-confirm` wrote an admin alert and sent an email, and that was the
 * whole of the office's view. There was no screen anywhere that listed junk
 * estimates — so the queue existed, was recorded correctly, and could only be
 * read by scrolling the alert list or searching an inbox. A confirmation step
 * nobody can see is not a step, which is the same sentence the server route
 * already uses about the listing it added for exactly this reason.
 *
 * WHAT BOOKING ACTUALLY DOES
 *
 * `POST /trash-estimator/estimates/:id/schedule` writes an ordinary record
 * into `appointment:` — the same store the calendar, MasterScheduling and the
 * scheduling assistant all read — and links it to the estimate both ways. A
 * junk job in its own store would be invisible to the screen the crew checks
 * to find out who is working on Thursday.
 *
 * The server refuses a technician who cannot work that day, through the same
 * `availabilityOn` rule those screens display: a call-out counts immediately,
 * approved time off counts, a PENDING request does not. This panel does not
 * re-implement that check — it shows the refusal. A fourth copy of an
 * availability rule is the copy that drifts.
 *
 * WHY THE ROSTER IS FETCHED AND NOT INVENTED
 *
 * `time-tracking/employees`, which is the roster the timeclock punches
 * against. An empty roster says so rather than offering a name nobody
 * employs — the precedent set when the booking page was found sending three
 * fictional technicians, with ratings and certifications, to customers
 * choosing who comes to their house.
 */
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  CalendarClock, Loader2, MapPin, User, CheckCircle2, AlertTriangle, Clock,
  PencilLine, BadgeDollarSign,
} from 'lucide-react';
import { authedHeaders } from '../../utils/authHeaders';
import { API_BASE_URL } from '../../lib/apiConfig';
import RecordPaymentDialog, { type PayableDoc } from '../invoices/RecordPaymentDialog';

const SERVER = `${API_BASE_URL}/make-server-3eae23a6`;

interface Estimate {
  id: string;
  customerEmail?: string;
  status?: string;
  confirmationRequestedAt?: string | null;
  customerMessage?: string | null;
  address?: string;
  serviceAddress?: string;
  /** The postcode the pricer asked for, when it got one. */
  zip?: string | null;
  /** What the drive worked out to, and whether it is further than we serve. */
  travel?: { miles?: number; outsideServiceArea?: boolean } | null;
  needsSiteVisit?: boolean;
  cost?: { low?: number; likely?: number; high?: number };
  volumeCuYd?: { likely?: number };
  loads?: number;
  scheduledFor?: { date: string; time: string; employeeName?: string; hours?: number };
  /** Set when they asked us to confirm without making an account. */
  anonContact?: { name?: string; phone?: string; email?: string };
  /** The $20 booking deposit. Nothing is bookable until this is paid. */
  deposit?: { paidAt?: string | null; amount?: number };
  /** The days we offered them, and what they said back. */
  slotOffer?: { offeredAt?: string; slots?: Array<{ id: string; date: string; time: string; employeeName?: string }> };
  slotRequest?: { date?: string; time?: string | null; note?: string | null; requestedAt?: string };
  createdAt?: string;
  /**
   * 'construction' for a project priced through `/project-estimate`. Absent
   * means junk, which is every estimate written before 2026-12-08.
   */
  kind?: string;
  serviceType?: string;
  /** What they typed about the job, for a construction estimate. */
  customerScope?: string;
  /** Ours to give. Nothing is bookable until it says approved. */
  officeApproval?: { status?: string; at?: string; by?: string };
  validUntil?: string;
  /** The job this estimate opened, once one has been opened. */
  workRequestId?: string | null;
  /** Written by `/settled` once it has been billed, and paid. */
  invoiceId?: string;
  invoiceNumber?: string;
  settledAt?: string;
  settledTotal?: number;
}

/** What the server says this job is worth to bill, discount already applied. */
interface Payable {
  total: number;
  totalBeforeDiscount: number;
  amountOff: number;
  percent: number;
}

interface Employee { id: string; name?: string; email?: string; active?: boolean }

const money = (n: unknown) => '$' + Math.round(Number(n) || 0).toLocaleString();

const shortDate = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString();
};

export default function JunkEstimatesPanel({ onNavigate }: {
  /**
   * How this dashboard changes page. Passed down rather than reached for,
   * because the owner dashboard already holds one — and the fallback below is
   * a hard reload, which loses the dashboard's own state.
   */
  onNavigate?: (page: string) => void;
} = {}) {
  const [estimates, setEstimates] = useState<Estimate[]>([]);
  const [roster, setRoster] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  /*
   * The dates being offered, per estimate, and what came back.
   *
   * Eric, 2026-11-29: *"i would like to choose a few dates and times and send
   * it to the customer to confirm or request back a date and time"*.
   *
   * `sent` holds the message and the link the server built. Kept on the page
   * rather than written straight to the clipboard, because a clipboard write
   * can be refused — Safari withholds it outside a direct gesture — and that
   * is exactly how a deposit link was lost once already.
   */
  const [offerRows, setOfferRows] = useState<Record<string, Array<{ date: string; time: string; employeeId: string; hours: number }>>>({});
  const [sent, setSent] = useState<Record<string, { message: string; portalUrl: string }>>({});
  const [offering, setOffering] = useState('');
  /* A fresh copy of their link, for the one who closed the page before paying. */
  const [linking, setLinking] = useState('');
  /** Which estimate's form is open, and what is in it. */
  const [booking, setBooking] = useState<Record<string, { date: string; time: string; employeeId: string; hours: number; note: string }>>({});
  const [saving, setSaving] = useState('');
  /** Which estimate is being turned into a job right now. */
  const [opening, setOpening] = useState('');
  /** The invoice being paid, and the estimate it belongs to. */
  const [paying, setPaying] = useState<{ estimateId: string; doc: PayableDoc } | null>(null);
  /** A recipient typed in for a lead that only ever left a phone number. */
  const [emailFor, setEmailFor] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const headers = await authedHeaders();
      const [estRes, rosterRes] = await Promise.all([
        fetch(`${SERVER}/trash-estimator/estimates`, { headers }),
        fetch(`${SERVER}/time-tracking/employees`, { headers }),
      ]);
      const estJson = await estRes.json().catch(() => ({}));
      if (!estRes.ok || !estJson?.success) throw new Error(estJson?.error || 'The estimates could not be read.');
      setEstimates(Array.isArray(estJson.estimates) ? estJson.estimates : []);

      /*
       * The roster failing is not the estimates failing. A list you cannot
       * book from is still a list worth seeing, so this degrades to "no
       * roster" rather than taking the screen down with it.
       */
      const rosterJson = await rosterRes.json().catch(() => ({}));
      const people = rosterJson?.employees ?? rosterJson?.data ?? [];
      setRoster(Array.isArray(people) ? people.filter((p: Employee) => p?.active !== false) : []);
    } catch (err: any) {
      setError(err?.message || 'The estimates could not be read.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  /**
   * Submitted for review, and not yet booked — the queue this screen is for.
   *
   * A settled one leaves it: the job is done and the money is in, so it is no
   * longer waiting on anybody, and a finished job sitting in a queue called
   * "waiting on us" is how a real one gets missed.
   */
  /**
   * A construction estimate is waiting on us the moment it exists.
   *
   * Eric, 2026-12-08: *"estimates will need approval by us"*. A junk estimate
   * joins this queue when the customer asks us to confirm it; a construction
   * one has not been agreed by anybody until somebody here has looked at it,
   * so it arrives here on its own.
   */
  const isConstruction = (e: Estimate) => String(e.kind || '') === 'construction';
  const needsApproval = (e: Estimate) =>
    isConstruction(e) && String(e.officeApproval?.status || 'pending').toLowerCase() !== 'approved';

  const waiting = estimates.filter((e) =>
    (e.confirmationRequestedAt || needsApproval(e)) && !e.scheduledFor && !e.settledAt);
  const booked = estimates.filter((e) => e.scheduledFor || e.settledAt);

  /**
   * TURN A PRICE INTO A JOB.
   *
   * The server does the whole handoff — work request, quote draft, pipeline
   * record, back-link — through the same helper the customer's own
   * confirmation runs. This asks for it and is handed the id, whether it was
   * opened just now or months ago.
   */
  const openJob = async (e: Estimate): Promise<{ workRequestId: string; payable: Payable } | null> => {
    setOpening(e.id);
    try {
      const res = await fetch(`${SERVER}/trash-estimator/estimates/${encodeURIComponent(e.id)}/open-job`, {
        method: 'POST',
        headers: await authedHeaders(),
      });
      const json = await res.json().catch(() => ({}));
      /* The server's wording is kept: it knows whether the problem is the
         estimate, the contact details or the job already having moved. */
      if (!res.ok || !json?.success) throw new Error(json?.error || 'That estimate could not be opened as a job.');
      return { workRequestId: String(json.workRequestId || ''), payable: json.payable as Payable };
    } catch (err: any) {
      toast.error(err?.message || 'That estimate could not be opened as a job.');
      return null;
    } finally {
      setOpening('');
    }
  };

  const openInEditor = async (e: Estimate) => {
    const opened = await openJob(e);
    if (!opened?.workRequestId) return;
    try {
      /* The deep link the pipeline already reads — `AdminAlertsPanel` set the
         precedent. The second key asks for the editor rather than the
         submission modal. */
      localStorage.setItem('pipeline_open_item', opened.workRequestId);
      localStorage.setItem('pipeline_open_editor', opened.workRequestId);
    } catch { /* storage refused — the board still opens, just not on this job */ }
    toast.success('Opening it in the quote editor…');
    if (onNavigate) onNavigate('unified-project-pipeline');
    else window.location.href = '/unified-project-pipeline';
  };

  /**
   * BILL IT, AND WRITE DOWN WHAT ARRIVED.
   *
   * Eric, 2026-12-08, of a $393 job done and paid in cash: there was nowhere
   * in this section to put it. `RecordPaymentDialog` is that place and already
   * exists — it raises the invoice when none exists yet and then posts to
   * `record-payment`, which is the only route that keeps the amount, the
   * method, the date and the reference.
   *
   * The job is opened first so the invoice attaches to it. An invoice with no
   * job behind it opens a thin one of its own, and this estimate would then
   * have two.
   */
  const startInvoice = async (e: Estimate) => {
    /*
     * An invoice has to be addressed to somebody. `POST /invoices` refuses to
     * issue one without a recipient, and a draft cannot take a payment — so
     * asking here is the difference between the button working and a 400 the
     * office cannot act on. Typed in, not written back to the estimate: this
     * is the invoice's recipient, not a correction to their record.
     */
    const known = String(e.customerEmail || e.anonContact?.email || '').trim();
    const typed = String(emailFor[e.id] || '').trim();
    const email = known || typed;
    if (!email) {
      setEmailFor((m) => ({ ...m, [e.id]: '' }));
      toast.error('An invoice needs an email address to go to. Add one here first.');
      return;
    }

    const opened = await openJob(e);
    if (!opened?.workRequestId) return;

    const where = e.address || e.serviceAddress || e.zip || '';
    const off = opened.payable.percent > 0 ? ` (${opened.payable.percent}% discount applied)` : '';
    setPaying({
      estimateId: e.id,
      doc: {
        /* The invoice takes the estimate's id, so the two cannot end up as two
           documents for one job — the same rule the dialog already applies to
           a quote. */
        id: e.id,
        clientName: String(e.anonContact?.name || e.customerEmail || email),
        clientEmail: email,
        total: opened.payable.total,
        workRequestId: opened.workRequestId,
        lineItems: [{
          description: `Junk & demo removal${where ? ` — ${where}` : ''}${off}`,
          quantity: 1,
          unit_price: opened.payable.total,
        }],
      },
    });
  };

  /** The payment landed. Tell the estimate, and let the server decide if that settles it. */
  const paymentRecorded = async (invoice: any) => {
    const target = paying;
    setPaying(null);
    if (!target) return;
    try {
      const res = await fetch(`${SERVER}/trash-estimator/estimates/${encodeURIComponent(target.estimateId)}/settled`, {
        method: 'POST',
        headers: await authedHeaders(),
        body: JSON.stringify({ invoiceId: String(invoice?.id || target.doc.id) }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) throw new Error(json?.error || '');
    } catch (err: any) {
      /* The money is recorded either way — that write already succeeded. Only
         the mark-off failed, and saying so is better than a silent queue that
         still shows the job as outstanding. */
      toast.error(err?.message || 'The payment was recorded, but this estimate could not be marked off.');
    }
    void load();
  };

  /**
   * SOMEBODY HERE AGREES THE FIGURE.
   *
   * It does not change the price — that is the quote editor's job, and the
   * button beside this one opens it. Approving says we have read this and it
   * covers the work, which is the thing the customer's page is waiting to be
   * told.
   */
  const approve = async (e: Estimate) => {
    setOpening(e.id);
    try {
      const res = await fetch(`${SERVER}/project-estimate/${encodeURIComponent(e.id)}/approve`, {
        method: 'POST',
        headers: await authedHeaders(),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) throw new Error(json?.error || 'It could not be approved.');
      toast.success(json.already ? 'That one was already approved.' : 'Approved. The customer can see it is confirmed.');
      void load();
    } catch (err: any) {
      toast.error(err?.message || 'It could not be approved.');
    } finally {
      setOpening('');
    }
  };

  /** The two ways out of a priced job, on every card. */
  const jobActions = (e: Estimate) => (
    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#1F1F1F] pt-3">
      <button
        onClick={() => void openInEditor(e)}
        disabled={opening === e.id}
        className="inline-flex items-center gap-2 rounded-lg border border-[#2A2A2A] px-3 py-2 text-xs font-bold text-gray-200 hover:border-orange-500 hover:text-white disabled:opacity-60"
      >
        {opening === e.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PencilLine className="h-3.5 w-3.5" />}
        Open in quote editor
      </button>
      {needsApproval(e) && (
        <button
          onClick={() => void approve(e)}
          disabled={opening === e.id}
          className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-black text-black disabled:opacity-60"
          style={{ background: 'linear-gradient(135deg,#f97316,#ea580c)' }}
        >
          {opening === e.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
          Approve this estimate
        </button>
      )}
      <button
        onClick={() => void startInvoice(e)}
        disabled={opening === e.id}
        className="inline-flex items-center gap-2 rounded-lg border border-emerald-900/60 bg-emerald-950/30 px-3 py-2 text-xs font-bold text-emerald-200 hover:border-emerald-500 disabled:opacity-60"
      >
        <BadgeDollarSign className="h-3.5 w-3.5" />
        Invoice &amp; record payment
      </button>

      {e.invoiceNumber && (
        <span className="text-[11px] text-gray-500">
          Invoice {e.invoiceNumber}
          {e.settledAt ? ` · paid ${money(e.settledTotal)} on ${shortDate(e.settledAt)}` : ' · nothing recorded against it yet'}
        </span>
      )}

      {emailFor[e.id] !== undefined && !(e.customerEmail || e.anonContact?.email) && (
        <input
          type="email"
          value={emailFor[e.id]}
          onChange={(ev) => setEmailFor((m) => ({ ...m, [e.id]: ev.target.value }))}
          placeholder="Email to send the invoice to"
          className={`${input} w-full sm:w-72`}
        />
      )}
    </div>
  );

  const formFor = (id: string) => booking[id] || { date: '', time: '08:00', employeeId: '', hours: 2, note: '' };
  const setForm = (id: string, patch: Partial<ReturnType<typeof formFor>>) =>
    setBooking((b) => ({ ...b, [id]: { ...formFor(id), ...patch } }));

  const schedule = async (estimate: Estimate) => {
    const form = formFor(estimate.id);
    if (!form.date) { toast.error('Pick a day.'); return; }
    if (!form.employeeId) { toast.error('Pick who is going.'); return; }
    setSaving(estimate.id);
    try {
      const res = await fetch(`${SERVER}/trash-estimator/estimates/${encodeURIComponent(estimate.id)}/schedule`, {
        method: 'POST',
        headers: { ...(await authedHeaders()), 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const json = await res.json().catch(() => ({}));
      /*
       * The server's refusal is shown as written. It knows why — called out,
       * approved time off, not enough hours left that day — and rewording it
       * here would turn a specific answer into a generic one.
       */
      if (!res.ok || !json?.success) throw new Error(json?.error || 'It could not be booked.');
      toast.success(`Booked for ${form.date} at ${form.time}.`);
      void load();
    } catch (err: any) {
      toast.error(err?.message || 'It could not be booked.', { duration: 8000 });
    } finally {
      setSaving('');
    }
  };

  /**
   * Make them another link.
   *
   * The first one was shown once and only its hash was kept, so a customer who
   * closed that page before paying the deposit cannot get back to it — and
   * until this existed the office could not help, because the only other route
   * that minted a link refused until the deposit was paid. See the route's own
   * note on the deadlock.
   */
  const makeLink = async (estimate: Estimate) => {
    setLinking(estimate.id);
    try {
      const res = await fetch(`${SERVER}/trash-estimator/estimates/${encodeURIComponent(estimate.id)}/portal-link`, {
        method: 'POST',
        headers: { ...(await authedHeaders()), 'Content-Type': 'application/json' },
        body: '{}',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) throw new Error(json?.error || 'A link could not be made.');
      setSent((s) => ({ ...s, [estimate.id]: { message: json.message || '', portalUrl: json.portalUrl || '' } }));
      toast.success('Link ready to send.');
    } catch (err: any) {
      toast.error(err?.message || 'A link could not be made.', { duration: 8000 });
    } finally {
      setLinking('');
    }
  };

  const BLANK_ROW = { date: '', time: '08:00', employeeId: '', hours: 2 };

  const rowsFor = (id: string) => offerRows[id] || [{ ...BLANK_ROW }];
  const setRows = (id: string, rows: Array<{ date: string; time: string; employeeId: string; hours: number }>) =>
    setOfferRows((o) => ({ ...o, [id]: rows }));
  const setRow = (id: string, at: number, patchRow: Partial<typeof BLANK_ROW>) =>
    setRows(id, rowsFor(id).map((r, i) => (i === at ? { ...r, ...patchRow } : r)));

  /**
   * Send the dates.
   *
   * The server checks every one of them against who is actually working before
   * the customer ever sees it — `offer-slots` refuses the whole set and names
   * the day that will not work, rather than offering a morning that fails at
   * the moment somebody taps it.
   */
  const offerDates = async (estimate: Estimate) => {
    const rows = rowsFor(estimate.id).filter((r) => r.date && r.time && r.employeeId);
    if (rows.length === 0) { toast.error('Fill in at least one day, time and person.'); return; }
    setOffering(estimate.id);
    try {
      const res = await fetch(`${SERVER}/trash-estimator/estimates/${encodeURIComponent(estimate.id)}/offer-slots`, {
        method: 'POST',
        headers: { ...(await authedHeaders()), 'Content-Type': 'application/json' },
        body: JSON.stringify({ slots: rows }),
      });
      const json = await res.json().catch(() => ({}));
      /* Shown as written: it knows which day nobody can work and why. */
      if (!res.ok || !json?.success) throw new Error(json?.error || 'Those dates could not be sent.');
      setSent((s) => ({ ...s, [estimate.id]: { message: json.message || '', portalUrl: json.portalUrl || '' } }));
      toast.success(`${rows.length} date${rows.length === 1 ? '' : 's'} ready to send.`);
      void load();
    } catch (err: any) {
      toast.error(err?.message || 'Those dates could not be sent.', { duration: 8000 });
    } finally {
      setOffering('');
    }
  };

  const input = 'rounded-lg border border-[#2A2A2A] bg-[#0a0a0a] px-3 py-2 text-sm text-white outline-none focus:border-orange-500';

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <CalendarClock className="h-5 w-5 text-orange-500" />
          <h3 className="text-lg font-black text-white">Estimates waiting on us</h3>
          {!loading && <span className="text-sm text-gray-500">{waiting.length}</span>}
        </div>
        <button onClick={() => void load()} className="text-xs text-gray-400 hover:text-white">Refresh</button>
      </div>

      {loading && (
        <p className="flex items-center gap-2 text-sm text-gray-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Reading the queue…
        </p>
      )}

      {!loading && error && (
        <p className="flex items-start gap-2 rounded-lg border border-amber-900/50 bg-amber-950/30 p-3 text-sm text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
        </p>
      )}

      {!loading && !error && waiting.length === 0 && (
        <p className="text-sm text-gray-400">
          Nothing waiting. A junk price somebody asks us to confirm appears here, and so does
          every construction estimate the moment it is produced — those need your approval
          before they are firm.
        </p>
      )}

      {!loading && roster.length === 0 && waiting.length > 0 && (
        <p className="rounded-lg border border-amber-900/50 bg-amber-950/30 p-3 text-xs text-amber-200">
          Nobody is on the roster, so there is no one to assign. Add staff under HR &amp; Employee Hub
          and they will appear here.
        </p>
      )}

      {waiting.map((e) => {
        const form = formFor(e.id);
        const busy = saving === e.id;
        return (
          <div key={e.id} className="rounded-2xl border border-[#2A2A2A] bg-[#0d0d0d] p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-base font-black text-white">{money(e.cost?.likely)}</p>
                {/* A volume and a load count describe a skip, not a kitchen —
                    so a construction estimate says what it is instead, and a
                    single figure is not drawn as a range of itself. */}
                {isConstruction(e) ? (
                  <p className="text-xs text-gray-500">
                    {e.serviceType || 'construction'} · estimated, not yet seen
                  </p>
                ) : (
                  <p className="text-xs text-gray-500">
                    {money(e.cost?.low)}–{money(e.cost?.high)} · about {e.volumeCuYd?.likely ?? '?'} cu yd
                    {e.loads ? ` in ${e.loads} load(s)` : ''}
                  </p>
                )}
              </div>
              <div className="text-right text-xs text-gray-400">
                {/*
                  A no-account lead shows the NUMBER, because that is how it gets
                  answered. Showing an empty email where a phone number exists is
                  how a lead sits in a queue looking uncontactable.
                */}
                <p className="flex items-center justify-end gap-1"><User className="h-3 w-3" /> {e.customerEmail || e.anonContact?.name || '—'}</p>
                {e.anonContact?.phone && (
                  <p className="text-orange-300">{e.anonContact.phone} · no account</p>
                )}
                <p className="flex items-center justify-end gap-1">
                  <Clock className="h-3 w-3" /> asked {shortDate(e.confirmationRequestedAt)}
                </p>
              </div>
            </div>

            {/*
              Where it is, and how far.

              This is the screen somebody books a crew from, so the drive
              belongs on it — Eric's reason for asking for a postcode at all:
              *"ask for zip do to traveling range"*. The address line is kept
              ahead of the postcode because a work-request-linked estimate has
              the real thing; the ZIP is what the pricer itself collects.

              An estimate with neither shows nothing rather than a placeholder.
              It predates the pricer asking, and inventing "location unknown"
              on a row the office is about to ring adds no information.
            */}
            {(e.address || e.serviceAddress || e.zip) && (
              <p className="mt-2 flex items-center gap-1 text-xs text-gray-400">
                <MapPin className="h-3 w-3" />
                {e.address || e.serviceAddress || e.zip}
                {e.travel?.miles
                  ? ` · about ${e.travel.miles} miles out`
                  : ''}
                {e.travel?.outsideServiceArea
                  ? ' · outside the area we normally serve'
                  : ''}
              </p>
            )}
            {e.needsSiteVisit && (
              <p className="mt-2 text-xs text-amber-300">Flagged for a site visit before the price is firm.</p>
            )}
            {e.customerMessage && (
              <p className="mt-2 rounded-lg bg-[#111] p-2 text-xs text-gray-300">“{e.customerMessage}”</p>
            )}

            {/*
              NOTHING HERE IS BOOKABLE ON A CONSTRUCTION ESTIMATE.

              Eric, 2026-12-08: *"estimates will need approval by us"*. The
              junk flow earns its booking form by being a firm price with a
              deposit against it. A construction figure has not been seen, let
              alone agreed, so this card offers the review and the editor
              instead of a crew and a day.
            */}
            {isConstruction(e) ? (
              <div className="mt-4 rounded-xl border border-[#2A2A2A] bg-[#0a0a0a] p-3 space-y-2">
                <p className="text-xs font-black uppercase tracking-wide text-gray-400">
                  {e.serviceType || 'Construction project'}
                </p>
                {e.customerScope && (
                  <p className="text-xs text-gray-300">“{e.customerScope}”</p>
                )}
                <p className="text-[11px] text-gray-500">
                  {String(e.officeApproval?.status || 'pending').toLowerCase() === 'approved'
                    ? `Approved${e.officeApproval?.by ? ` by ${e.officeApproval.by}` : ''}${e.officeApproval?.at ? ` on ${shortDate(e.officeApproval.at)}` : ''}.`
                    : 'Waiting on your approval. The customer has been told the price is not firm until we have seen the job.'}
                  {e.validUntil ? ` Good until ${shortDate(e.validUntil)}.` : ''}
                </p>
              </div>
            ) : (
            <>
            <div className="mt-4 grid gap-2 sm:grid-cols-5">
              <label className="sm:col-span-1">
                <span className="text-[10px] uppercase tracking-wide text-gray-500">Day</span>
                <input type="date" value={form.date} onChange={(ev) => setForm(e.id, { date: ev.target.value })} className={`${input} w-full`} />
              </label>
              <label className="sm:col-span-1">
                <span className="text-[10px] uppercase tracking-wide text-gray-500">Time</span>
                <input type="time" value={form.time} onChange={(ev) => setForm(e.id, { time: ev.target.value })} className={`${input} w-full`} />
              </label>
              <label className="sm:col-span-2">
                <span className="text-[10px] uppercase tracking-wide text-gray-500">Who is going</span>
                <select value={form.employeeId} onChange={(ev) => setForm(e.id, { employeeId: ev.target.value })} className={`${input} w-full`}>
                  <option value="">Pick somebody…</option>
                  {roster.map((p) => (
                    <option key={p.id} value={p.id} className="bg-[#1A1A1A]">{p.name || p.email || p.id}</option>
                  ))}
                </select>
              </label>
              <label className="sm:col-span-1">
                <span className="text-[10px] uppercase tracking-wide text-gray-500">Hours</span>
                <input type="number" min={1} max={12} value={form.hours}
                  onChange={(ev) => setForm(e.id, { hours: Math.min(12, Math.max(1, Number(ev.target.value) || 1)) })}
                  className={`${input} w-full`} />
              </label>
            </div>

            <button
              onClick={() => void schedule(e)}
              disabled={busy}
              className="mt-3 inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-black text-black disabled:opacity-60"
              style={{ background: 'linear-gradient(135deg,#f97316,#ea580c)' }}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarClock className="h-4 w-4" />}
              {busy ? 'Booking…' : 'Book it in'}
            </button>

            {/*
              OR OFFER THEM A FEW DAYS AND LET THEM PICK.

              Eric, 2026-11-29: *"i would like to choose a few dates and times
              and send it to the customer to confirm or request back a date and
              time"*.

              Both ways out of this card are deliberate. "Book it in" is for the
              job agreed on the phone while you are talking to them; this is for
              the one where nobody has answered yet. The deposit gates both, on
              the server, through the same function.
            */}
            <div className="mt-4 rounded-xl border border-[#2A2A2A] bg-[#0a0a0a] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-black uppercase tracking-wide text-gray-400">Offer them a few days</p>
                {!e.deposit?.paidAt && (
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-[11px] text-amber-300">
                      Waiting on the {money(e.deposit?.amount || 20)} deposit — nothing can be booked or offered yet.
                    </p>
                    <button
                      onClick={() => void makeLink(e)}
                      disabled={linking === e.id}
                      className="text-[11px] font-bold text-orange-400 disabled:opacity-60"
                    >
                      {linking === e.id ? 'Making a link…' : 'Make a link to send'}
                    </button>
                  </div>
                )}
              </div>

              {e.slotRequest?.date && (
                <div className="mt-2 rounded-lg bg-[#141414] p-2 text-xs text-gray-300">
                  They asked for <span className="font-bold text-white">{e.slotRequest.date}</span>
                  {e.slotRequest.time ? ` at ${e.slotRequest.time}` : ' (any time)'}
                  {e.slotRequest.note ? ` — “${e.slotRequest.note}”` : ''}
                  <button
                    onClick={() => setRow(e.id, 0, { date: String(e.slotRequest?.date || ''), time: String(e.slotRequest?.time || '08:00') })}
                    className="ml-2 font-bold text-orange-400"
                  >
                    use that day
                  </button>
                </div>
              )}

              {e.slotOffer?.slots?.length ? (
                <p className="mt-2 text-[11px] text-gray-500">
                  {e.slotOffer.slots.length} date{e.slotOffer.slots.length === 1 ? '' : 's'} already offered
                  {e.slotOffer.offeredAt ? ` on ${shortDate(e.slotOffer.offeredAt)}` : ''} — sending again replaces them.
                </p>
              ) : null}

              <div className="mt-2 space-y-2">
                {rowsFor(e.id).map((row, i) => (
                  <div key={i} className="grid gap-2 sm:grid-cols-5">
                    <input type="date" value={row.date} onChange={(ev) => setRow(e.id, i, { date: ev.target.value })} className={`${input} w-full sm:col-span-1`} />
                    <input type="time" value={row.time} onChange={(ev) => setRow(e.id, i, { time: ev.target.value })} className={`${input} w-full sm:col-span-1`} />
                    <select value={row.employeeId} onChange={(ev) => setRow(e.id, i, { employeeId: ev.target.value })} className={`${input} w-full sm:col-span-2`}>
                      <option value="">Who is going…</option>
                      {roster.map((p) => (
                        <option key={p.id} value={p.id} className="bg-[#1A1A1A]">{p.name || p.email || p.id}</option>
                      ))}
                    </select>
                    <input type="number" min={1} max={12} value={row.hours}
                      onChange={(ev) => setRow(e.id, i, { hours: Math.min(12, Math.max(1, Number(ev.target.value) || 1)) })}
                      className={`${input} w-full sm:col-span-1`} />
                  </div>
                ))}
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-3">
                {rowsFor(e.id).length < 4 && (
                  <button
                    onClick={() => setRows(e.id, [...rowsFor(e.id), { ...BLANK_ROW }])}
                    className="text-xs font-bold text-orange-400"
                  >
                    Add another date
                  </button>
                )}
                <button
                  onClick={() => void offerDates(e)}
                  disabled={offering === e.id}
                  className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-black text-black disabled:opacity-60"
                  style={{ background: '#f97316' }}
                >
                  {offering === e.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarClock className="h-4 w-4" />}
                  {offering === e.id ? 'Sending…' : 'Send these dates'}
                </button>
              </div>

              {sent[e.id] && (
                <div className="mt-3 space-y-2">
                  <p className="text-[11px] text-gray-400">
                    Copy this to them. The link is shown once and is not recoverable afterwards.
                  </p>
                  <textarea
                    readOnly
                    rows={5}
                    value={sent[e.id].message}
                    onFocus={(ev) => ev.currentTarget.select()}
                    className={`${input} w-full font-mono text-xs`}
                  />
                </div>
              )}
            </div>

            </>
            )}

            {jobActions(e)}
          </div>
        );
      })}

      {booked.length > 0 && (
        <div className="rounded-2xl border border-[#2A2A2A] bg-[#0d0d0d] p-5">
          <p className="text-sm font-black text-white">Booked</p>
          <div className="mt-3 space-y-4">
            {booked.map((e) => (
              <div key={e.id} className="border-b border-[#1F1F1F] pb-3 last:border-0 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-sm text-gray-300">
                    <CheckCircle2 className={`h-4 w-4 ${e.settledAt ? 'text-emerald-400' : 'text-gray-500'}`} />
                    {e.customerEmail || e.anonContact?.name || '—'} · {money(e.cost?.likely)}
                  </span>
                  <span className="text-xs text-gray-400">
                    {e.scheduledFor
                      ? `${e.scheduledFor.date} at ${e.scheduledFor.time}${e.scheduledFor.employeeName ? ` · ${e.scheduledFor.employeeName}` : ''}`
                      : 'no date — billed without one'}
                  </span>
                </div>
                {/* The same two ways out as a waiting job: the work is done,
                    and this is where the money gets written down. */}
                {jobActions(e)}
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-gray-500">
            These are ordinary appointments — they show on the master schedule and the crew's app,
            not just here.
          </p>
        </div>
      )}

      {/* What actually came in. The invoice is raised from this estimate if one
          does not exist yet, so the payment has a document to land against. */}
      {paying && (
        <RecordPaymentDialog
          doc={paying.doc}
          onClose={() => setPaying(null)}
          onRecorded={(invoice) => { void paymentRecorded(invoice); }}
        />
      )}
    </div>
  );
}
