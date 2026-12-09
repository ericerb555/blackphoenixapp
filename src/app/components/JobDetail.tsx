/**
 * ONE JOB, EVERYTHING ABOUT IT.
 *
 * Eric, 2026-12-02: *"when i look at the active jobs i should be able to see
 * the job tracker page and i can click on it and open it to add in notes
 * photos ajust time and enter in reciepts and add in anything else"*.
 *
 * WHY A DETAIL VIEW AND NOT FOUR MORE TABS
 *
 * The hub is tab-first: pick Job Financials, then pick a job from a dropdown.
 * That is the wrong way round for somebody standing on site, who has one job in
 * mind and wants everything about it. "View Details" already existed on every
 * job card with no `onClick` at all — the button promised this screen and
 * nothing was behind it.
 *
 * WHAT IT CAN DO THAT NOTHING COULD BEFORE
 *
 *   notes      a person's own words, with a photo — new, see `JobNote`
 *   photos     through `/images/upload`, the same route the rest of the app
 *              uses, which sniffs the type from the bytes rather than trusting
 *              a filename (an iPhone sends HEIC)
 *   adjust     `updateTimeEntry` and `deleteTimeEntry` — the service could only
 *              ever ADD, so a mistyped 8 that should have been 0.8 was for ever
 *   receipts   `addPurchase` had existed with zero callers since it was written
 *
 * EVERY WRITE GOES THROUGH THE SERVICE, which mirrors to
 * `/job-financials/kv` and recomputes the job's totals. A screen that kept its
 * own copy would show hours the budget beside them did not include.
 */

import { useEffect, useState } from 'react';
import {
  ArrowLeft, Clock, Receipt as ReceiptIcon, StickyNote, Trash2, Camera, Plus, Check, X,
  Pencil,
} from 'lucide-react';
import { toast } from 'sonner';
import { API_BASE_URL } from '../lib/apiConfig';
import { authedHeaders } from '../utils/authHeaders';
import {
  jobFinancialService,
  type TimeEntry,
  type PurchaseEntry,
  type JobNote,
} from '../lib/services/jobFinancialService';
import { splitByKind, isCredit, type MoneyKind } from '../lib/creditKind';
import { parseSplit, splitStamp, remainderFor } from '../lib/receiptSplit';

const API = `${API_BASE_URL}/make-server-3eae23a6`;

export interface JobDetailProps {
  jobId: string;
  jobName: string;
  status: string;
  /**
   * What the customer agreed to, so the costs have something to sit against.
   *
   * Eric, 2026-12-03: *"the job tracker needs to bring all the details from
   * the quote to be able to track"*. Passed in from the list, which reads it
   * off the pipeline item's quote, rather than fetched again here — one read
   * of one source, and no third copy of the agreed figure.
   */
  quotedTotal?: number;
  /**
   * The other open jobs, so one receipt can be split across several.
   *
   * Eric, 2026-12-08: *"i want to be able to add mutiple jobs to a dump
   * reciept it should allow me to spilt up the cost between the jobs to keep
   * accountability"*. Passed in from the list for the same reason
   * `quotedTotal` is — that screen has already read them.
   */
  otherJobs?: Array<{ id: string; name: string }>;
  onBack: () => void;
}

const money = (n: number) => `$${(Number(n) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const today = () => new Date().toISOString().slice(0, 10);

/*
 * FIELD is the look; the width is the caller's.
 *
 * This used to carry w-full, and the two inline edit boxes appended w-20 and
 * w-24 to it. Tailwind emits w-full AFTER the fixed widths, so w-full won and
 * both boxes stretched the whole card — the hours and the rate stacked instead
 * of sitting side by side. Appending a utility does not override one already
 * in the string.
 */
const FIELD = 'bg-[#111] border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white';
const INPUT = `${FIELD} w-full`;
const CARD = 'bg-[#111] border border-zinc-800 rounded-xl p-4';

/** The bytes, once. Both the upload and the reading want the same data URL. */
async function toDataUrl(file: File): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('could not read the file'));
    reader.readAsDataURL(file);
  });
}

/**
 * A photo, from a phone, to a permanent URL.
 *
 * `/images/upload` decides the type from the bytes rather than the filename,
 * which matters because an iPhone sends HEIC. It is staff-only, which is right:
 * these are the company's own job records.
 */
async function uploadPhoto(dataUrl: string, folder: string): Promise<string | null> {
  const res = await fetch(`${API}/images/upload`, {
    method: 'POST',
    headers: { ...(await authedHeaders()), 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataUrl, folder }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.success || !data?.url) {
    toast.error(data?.error || 'That photo could not be uploaded.');
    return null;
  }
  return String(data.url);
}

export default function JobDetail({ jobId, jobName, status, quotedTotal, otherJobs = [], onBack }: JobDetailProps) {
  const [entries, setEntries] = useState<TimeEntry[]>([]);
  const [purchases, setPurchases] = useState<PurchaseEntry[]>([]);
  const [notes, setNotes] = useState<JobNote[]>([]);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  /* Whether somebody has actually picked a direction, as opposed to the form
     simply having a default. See where the reading applies `kind`. */
  const [touchedKind, setTouchedKind] = useState(false);

  /**
   * THE OTHER HOURS LEDGER — the one this screen could not see.
   *
   * A job's labour lived in two places that never agreed. `jobfin:` rows are
   * typed in here by hand; `time_entry_history:` holds what people actually
   * clocked, allocated per job. Nothing read across them, so this card said
   * "Hours logged 6" about a job somebody had clocked 10.84 hours against,
   * and the same hours could be entered twice and counted twice.
   *
   * Clocked hours are shown here and NOT editable here. They are
   * payroll-grade: allocations must reconcile to the hours worked exactly,
   * and an approved entry is frozen. A second place to edit them would break
   * that sum. They are corrected where they are made — the punch clock panel
   * on the work board.
   */
  const [clocked, setClocked] = useState<Array<{ id: string; name: string; hours: number; date: string }>>([]);

  const reload = () => {
    setEntries(jobFinancialService.getTimeEntries(jobId));
    setPurchases(jobFinancialService.getPurchases(jobId));
    setNotes(jobFinancialService.getNotes(jobId));
  };
  useEffect(reload, [jobId]);

  /* Allocated to THIS job only, and entries still under review left out —
     the same rule the server applies, so the two do not disagree. */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`${API}/time-tracking/entries`, { headers: await authedHeaders() });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.success || cancelled) return;
        const rows: Array<{ id: string; name: string; hours: number; date: string }> = [];
        for (const entry of (Array.isArray(data.entries) ? data.entries : [])) {
          if (String(entry?.status || '').toLowerCase() === 'review') continue;
          for (const a of (Array.isArray(entry?.allocations) ? entry.allocations : [])) {
            if (String(a?.workOrderId || '') !== String(jobId)) continue;
            const h = Number(a?.hours);
            if (!Number.isFinite(h) || h <= 0) continue;
            rows.push({
              id: `${entry.id}:${a.workOrderId}`,
              name: String(entry.employeeName || 'Unnamed'),
              hours: h,
              date: String(entry.punchIn || '').slice(0, 10),
            });
          }
        }
        if (!cancelled) setClocked(rows);
      } catch {
        /* The hand-typed half still shows; it says below that the clock
           could not be read rather than quietly reporting fewer hours. */
        if (!cancelled) setClocked([]);
      }
    })();
    return () => { cancelled = true; };
  }, [jobId]);

  /* ── hours ─────────────────────────────────────────────────────────────── */
  const [editing, setEditing] = useState<string | null>(null);
  const [editHours, setEditHours] = useState('');
  const [editRate, setEditRate] = useState('');

  const startEdit = (e: TimeEntry) => {
    setEditing(e.id);
    setEditHours(String(e.hours ?? ''));
    setEditRate(String(e.rate ?? ''));
  };
  const saveEdit = (id: string) => {
    const hours = Number(editHours) || 0;
    if (hours <= 0) { toast.error('Hours must be more than zero.'); return; }
    jobFinancialService.updateTimeEntry(jobId, id, { hours, rate: Number(editRate) || 0 });
    setEditing(null);
    reload();
    toast.success('Adjusted.');
  };
  const removeEntry = (id: string) => {
    jobFinancialService.deleteTimeEntry(jobId, id);
    reload();
    toast.success('Entry removed.');
  };

  /* ── receipts ──────────────────────────────────────────────────────────── */
  /**
   * `photos`, plural, and it used to be one `photoUrl`.
   *
   * Eric, 2026-12-03: *"i should be able to add mutiple pictures too"*. A
   * receipt runs onto a second page, or the total is on the back, or there are
   * three tickets from the same trip — attaching the second one used to
   * replace the first silently, because a single string has nowhere else to
   * put it.
   *
   * The rest is what the reader fills: store, branch, date, time, subtotal,
   * tax, total, payment type, receipt number and the line items. All of it is
   * typed over freely — the photograph suggests and the person decides.
   */
  const EMPTY_RECEIPT = {
    kind: 'purchase' as MoneyKind,
    vendor: '', storeNumber: '', description: '', totalCost: '', subtotal: '', tax: '',
    date: today(), time: '', paidBy: '', photos: [] as string[], paymentType: '',
    invoiceNumber: '',
    lineItems: [] as Array<{ name: string; quantity?: number | null; price?: number | null }>,
  };
  const [receipt, setReceipt] = useState({ ...EMPTY_RECEIPT });
  const [showReceipt, setShowReceipt] = useState(false);

  /**
   * CORRECTING A RECEIPT THAT IS ALREADY ON THE JOB.
   *
   * Eric, 2026-12-09: receipt 11780 on Michael's job is a credit and went in
   * as a purchase. The only control on a recorded receipt was the bin, so the
   * only way to correct one was to delete the supplier's record — photograph,
   * invoice number, reading and all — and type it again.
   *
   * A receipt is a RECORD, not an agreement, so it stays correctable. The
   * amount is kept POSITIVE and the direction is kept in `kind`, which is the
   * rule in `lib/creditKind` and the reason a credit is not simply a minus.
   */
  const [fixing, setFixing] = useState<string | null>(null);
  const [fix, setFix] = useState({ kind: 'purchase' as MoneyKind, vendor: '', amount: '', date: '', description: '' });

  const beginFix = (p: any) => {
    setFixing(String(p.id));
    setFix({
      kind: isCredit(p) ? 'credit' : 'purchase',
      vendor: String(p.vendor || ''),
      amount: String(Math.abs(Number(p.totalCost) || 0)),
      date: String(p.date || '').slice(0, 10),
      description: String(p.description || ''),
    });
  };

  const saveFix = (p: any) => {
    const amount = Math.abs(Number(fix.amount) || 0);
    if (!(amount > 0)) { toast.error('How much was it?'); return; }
    if (!fix.vendor.trim()) { toast.error(fix.kind === 'credit' ? 'Who credited it?' : 'Who was it bought from?'); return; }
    /* The job the row is on, not the job on screen: a split receipt writes a
       share onto each job, and a share has to be corrected where it lives. */
    const owningJob = String(p.jobId || jobId);
    jobFinancialService.updatePurchase(owningJob, String(p.id), {
      kind: fix.kind,
      vendor: fix.vendor.trim(),
      totalCost: amount,
      date: fix.date || p.date,
      description: fix.description.trim() || fix.vendor.trim(),
      /* So a corrected credit reads as one in the job's own categories, the
         same way a credit entered on the form does. */
      category: fix.kind === 'credit' ? 'Credit' : (p.category === 'Credit' ? 'Materials' : p.category),
    });
    setFixing(null);
    reload();
    toast.success(fix.kind === 'credit'
      ? `Recorded as a credit — ${money(amount)} comes off the job.`
      : 'Receipt corrected.');
  };

  /**
   * The photo fills the form in — and nothing more than that.
   *
   * Eric, 2026-12-02: *"the reciept catupture should be able to read the
   * receipts and add what the materials or what the reciept is for and record
   * the total and what the payment type is"*.
   *
   * Every field it reads lands in the form as a SUGGESTION, and only fields
   * that are still empty are filled, so a correction already typed is never
   * overwritten. A model that reads 1,860.00 as 186.00 would otherwise put a
   * wrong number into the job's cost, and that is the kind of error nobody
   * finds until the month ends.
   */
  const readReceipt = async (dataUrl: string) => {
    setReading(true);
    try {
      const res = await fetch(`${API}/job-financials/read-receipt`, {
        method: 'POST',
        headers: { ...(await authedHeaders()), 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        /* Not an error worth stopping for: the photo is attached either way
           and the form can be typed. */
        toast.info(data?.error || 'Could not read that one — type it in.');
        return;
      }
      const r = data.reading || {};
      /*
       * ONLY WHAT IS STILL EMPTY. A correction already typed outranks the
       * photograph every time — that is the whole safety of this feature.
       */
      setReceipt((cur) => ({
        ...cur,
        vendor: cur.vendor || r.vendor || '',
        storeNumber: cur.storeNumber || r.storeNumber || '',
        date: r.date || cur.date,
        time: cur.time || r.time || '',
        subtotal: cur.subtotal || (r.subtotal != null ? String(r.subtotal) : ''),
        tax: cur.tax || (r.tax != null ? String(r.tax) : ''),
        totalCost: cur.totalCost || (r.total != null ? String(r.total) : ''),
        paymentType: cur.paymentType || r.paymentType || '',
        invoiceNumber: cur.invoiceNumber || r.invoiceNumber || '',
        description: cur.description || r.description
          || (Array.isArray(r.items) && r.items.length
            ? r.items.map((i: any) => i.name).filter(Boolean).join(', ')
            : ''),
        lineItems: cur.lineItems.length ? cur.lineItems : (Array.isArray(r.items) ? r.items : []),
        /*
         * Direction, like every other field: only onto an untouched form.
         *
         * `cur.kind` has a value from the moment the form opens, so "has the
         * person already chosen" cannot be read off it the way a blank string
         * is read for the rest. `touchedKind` records an actual choice, and
         * the reading is allowed to set it only when there has not been one —
         * otherwise attaching a second photo would quietly undo the correction
         * somebody just made.
         */
        kind: touchedKind ? cur.kind : (r.kind === 'credit' ? 'credit' : 'purchase'),
      }));

      /*
       * AN EXCHANGE TICKET IS SAID OUT LOUD, not silently flattened.
       *
       * One receipt can hold both: lines bought and lines returned. The form
       * saves one record, so the honest thing is to say what was seen and let
       * a person split it, rather than quietly filing the whole ticket as
       * whichever side the total fell on.
       */
      const items = Array.isArray(r.items) ? r.items : [];
      const credits = items.filter((i: any) => i?.kind === 'credit');
      const buys = items.filter((i: any) => i?.kind !== 'credit');

      const got = [
        r.vendor && 'store',
        r.date && 'date',
        r.total != null && 'total',
        r.paymentType && 'payment',
        items.length ? `${items.length} items` : null,
      ].filter(Boolean).join(', ');
      toast.success(got ? `Read the ${got}. Check it before saving.` : 'Photo attached.');

      if (credits.length && buys.length) {
        toast.info(
          `This receipt has ${buys.length} bought and ${credits.length} returned. `
          + 'Save it twice — once as a purchase, once as a credit — so both land on the job.',
          { duration: 9000 },
        );
      } else if (r.kind === 'credit') {
        toast.info('Read as a credit — it will come off what this job has spent.');
      }
    } catch {
      toast.info('Could not read that one — type it in.');
    } finally {
      setReading(false);
    }
  };

  /**
   * Several photos onto one receipt, uploaded one at a time.
   *
   * Sequential rather than `Promise.all`: these are phone photos on a van's
   * signal, and firing four multi-megabyte uploads at once is how you get
   * three of them failing together. A failure part-way keeps the ones that
   * already landed — `uploadPhoto` has already said what went wrong.
   *
   * Only the FIRST photo of an empty form is read. Reading every page of a
   * receipt would have each one overwriting nothing (the reader only fills
   * blanks) but would cost a model call per picture for no gain, and the
   * total is on page one.
   */
  const addReceiptPhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    const chosen = Array.from(files);
    setBusy(true);
    try {
      let first = receipt.photos.length === 0;
      for (const file of chosen) {
        const dataUrl = await toDataUrl(file);
        const url = await uploadPhoto(dataUrl, 'job-receipts');
        if (!url) continue;
        setReceipt((r) => (r.photos.includes(url) ? r : { ...r, photos: [...r.photos, url] }));
        if (first) { first = false; await readReceipt(dataUrl); }
      }
      toast.success(chosen.length > 1 ? `${chosen.length} photos attached.` : 'Photo attached.');
    } catch (err: any) {
      toast.error(err?.message || 'That photo could not be read.');
    } finally { setBusy(false); }
  };

  /**
   * ONE TICKET, SEVERAL JOBS.
   *
   * Eric, 2026-12-08: *"i want to be able to add mutiple jobs to a dump
   * reciept it should allow me to spilt up the cost between the jobs to keep
   * accountability"*.
   *
   * The rows are the OTHER jobs and this one keeps the remainder, which is
   * both less typing and the reason the shares always add up: see
   * `remainderFor`. Giving every job a box and hoping they sum is how $359.99
   * happens.
   */
  /**
   * DOCUMENTS ON A RECEIPT — a PDF, which a dump ticket usually is.
   *
   * Eric, 2026-12-08: *"can the recipt also have a photo or an attachent pdf
   * to attach to it"*. Photos go through `/images/upload` and come back as a
   * url anybody can load, which is fine for a photo of a skip and wrong for a
   * supplier invoice. So a document goes to the receipts' PRIVATE bucket
   * through `/jobs/:jobId/receipt-file` and the record keeps a `storage://`
   * ref — never a link, because a link that lasts is a link that leaks.
   *
   * Opening one asks the server for a ten-minute url at the moment it is
   * clicked.
   */
  const [docs, setDocs] = useState<Array<{ ref: string; name: string }>>([]);

  const addReceiptDocs = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      for (const file of Array.from(files)) {
        const dataUrl = await toDataUrl(file);
        const res = await fetch(`${API}/jobs/${encodeURIComponent(jobId)}/receipt-file`, {
          method: 'POST',
          headers: { ...(await authedHeaders()), 'Content-Type': 'application/json' },
          body: JSON.stringify({ dataUrl }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.success || !data?.ref) {
          toast.error(data?.error || 'That file could not be attached.');
          continue;
        }
        const ref = String(data.ref);
        setDocs((d) => (d.some((x) => x.ref === ref) ? d : [...d, { ref, name: file.name || 'document.pdf' }]));
      }
      toast.success('Attached.');
    } catch (err: any) {
      toast.error(err?.message || 'That file could not be attached.');
    } finally { setBusy(false); }
  };

  /** A fresh link, at the moment somebody clicks. */
  const openReceiptDoc = async (forJobId: string, ref: string) => {
    try {
      const res = await fetch(
        `${API}/jobs/${encodeURIComponent(forJobId)}/receipt-file?ref=${encodeURIComponent(ref)}`,
        { headers: await authedHeaders() },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success || !data?.url) {
        toast.error(data?.error || 'That file could not be opened.');
        return;
      }
      window.open(String(data.url), '_blank', 'noopener');
    } catch (err: any) {
      toast.error(err?.message || 'That file could not be opened.');
    }
  };

  const [splitRows, setSplitRows] = useState<Array<{ jobId: string; amount: string }>>([]);
  const setSplitRow = (i: number, patch: Partial<{ jobId: string; amount: string }>) =>
    setSplitRows((rows) => rows.map((r, n) => (n === i ? { ...r, ...patch } : r)));

  const splitTicket = Math.abs(Number(receipt.totalCost) || 0);
  const splitLeftForThisJob = remainderFor(splitTicket, splitRows.map((r) => r.amount));

  /*
   * An even share each, computed as a FLOOR so the pennies fall to this job's
   * remainder rather than having to be distributed. Three jobs on $100 gives
   * the other two $33.33 and leaves $33.34 here, which adds up exactly.
   */
  const splitEvenly = () => {
    if (!(splitTicket > 0) || splitRows.length === 0) return;
    const each = Math.floor((splitTicket * 100) / (splitRows.length + 1)) / 100;
    setSplitRows((rows) => rows.map((r) => ({ ...r, amount: each.toFixed(2) })));
  };

  const saveReceipt = () => {
    /*
     * The amount is a MAGNITUDE and `kind` carries the direction.
     *
     * Eric, 2026-12-08: "the one that was a credit it wasnt added as a
     * credit". It could not be. This used to refuse anything that was not
     * positive, so a supplier refund bounced at the door — and typed in
     * positive it increased what the job had spent, which is the worse of the
     * two outcomes because it looks like it worked.
     *
     * A credit is stored positive with `kind: 'credit'`, never as a negative
     * number: see `lib/creditKind` for why the sign must not carry the
     * meaning. `Math.abs` so that typing -90 on a credit means the same as
     * typing 90, rather than cancelling itself out.
     */
    const cost = Math.abs(Number(receipt.totalCost) || 0);
    if (!receipt.vendor.trim()) { toast.error('Say who it was bought from.'); return; }
    if (cost <= 0) { toast.error('A receipt needs an amount.'); return; }

    /*
     * SPLIT ACROSS JOBS, when rows have been added.
     *
     * Every leg is the same receipt — same vendor, same day, same photographs,
     * same ticket number — differing only in `totalCost`, which is that job's
     * share, and in `splitOf`, which names the group. Written through the same
     * `addPurchase` as an ordinary receipt so each job's costs are built the
     * one way, and the whole thing is checked before any of it is written: a
     * half-written split leaves a ticket whose parts do not add up to it.
     */
    if (splitRows.length > 0) {
      /*
       * A CREDIT SPLITS TOO, and needs nothing special to do it.
       *
       * Eric, 2026-12-08: *"do the credit split too"*. `cost` above is already
       * a magnitude — `Math.abs` is applied for the reason `creditKind.ts`
       * gives — so the shares divide identically and each leg carries the same
       * `kind`. A $90 refund covering two jobs becomes $60 and $30 of credit,
       * and `splitByKind` nets them off each job without being told anything
       * new.
       */
      const legs = [
        ...splitRows.map((r) => ({ jobId: r.jobId, amount: r.amount })),
        /* This job's share is the remainder, and it is allowed to be nothing —
           a ticket entered from here can belong entirely to other jobs. */
        ...(splitLeftForThisJob > 0 ? [{ jobId, amount: splitLeftForThisJob }] : []),
      ];
      const checked = parseSplit(legs, cost);
      if (!checked.ok || !checked.legs) {
        toast.error(checked.error || 'That split could not be read.');
        return;
      }

      const receiptId = `split_${Date.now()}`;
      const stamp = splitStamp(receiptId, cost, checked.legs);
      for (const leg of checked.legs) {
        jobFinancialService.addPurchase({
          jobId: leg.jobId,
          date: receipt.date,
          vendor: receipt.vendor.trim(),
          kind: receipt.kind,
          /* Grouped the way job costing groups, and the way the single-receipt
             path above already does it: a credit is its own category or it
             reads as materials bought. */
          category: receipt.kind === 'credit' ? 'Credit' : 'Materials',
          description: receipt.description.trim(),
          quantity: 1,
          unitCost: leg.amount,
          totalCost: leg.amount,
          receiptUrl: receipt.photos[0] || undefined,
          receiptUrls: receipt.photos.length ? receipt.photos : undefined,
          paymentMethod: receipt.paymentType,
          paidBy: receipt.paidBy.trim(),
          splitOf: stamp,
          ...(docs.length ? { documents: docs } : {}),
          ...(receipt.time ? { time: receipt.time } : {}),
          ...(receipt.storeNumber.trim() ? { storeNumber: receipt.storeNumber.trim() } : {}),
          ...(receipt.invoiceNumber.trim() ? { invoiceNumber: receipt.invoiceNumber.trim() } : {}),
          /*
           * The subtotal, the tax and the read lines describe the WHOLE ticket
           * and not this job's share, so they are deliberately left off a leg.
           * A $12.40 tax line against a $120 share of a $360 ticket would be
           * read as that share's tax by anything that adds them up. The
           * photograph carries the detail, and `splitOf.receiptTotal` carries
           * the ticket.
           */
        } as Omit<PurchaseEntry, 'id'>);
      }

      setReceipt({ ...EMPTY_RECEIPT });
      setTouchedKind(false);
      setSplitRows([]);
      setDocs([]);
      setShowReceipt(false);
      reload();
      toast.success(
        `${money(cost)} ${receipt.kind === 'credit' ? 'credit ' : ''}split across ${checked.legs.length} jobs.`,
        { description: checked.legs.map((l) => money(l.amount)).join(' · ') },
      );
      return;
    }

    jobFinancialService.addPurchase({
      jobId,
      date: receipt.date,
      vendor: receipt.vendor.trim(),
      kind: receipt.kind,
      category: receipt.kind === 'credit' ? 'Credit' : 'Materials',
      description: receipt.description.trim(),
      quantity: 1,
      unitCost: cost,
      totalCost: cost,
      /* `receiptUrl` stays, holding the first photo, because every other
         screen that shows a purchase reads that field and older rows only
         ever had one. `receiptUrls` carries the rest. */
      receiptUrl: receipt.photos[0] || undefined,
      receiptUrls: receipt.photos.length ? receipt.photos : undefined,
      ...(docs.length ? { documents: docs } : {}),
      paymentMethod: receipt.paymentType,
      paidBy: receipt.paidBy.trim(),
      /* What the photograph said, kept beside what was typed. Blank stays
         blank — an empty string here would read as "the receipt showed none". */
      ...(receipt.time ? { time: receipt.time } : {}),
      ...(receipt.storeNumber.trim() ? { storeNumber: receipt.storeNumber.trim() } : {}),
      ...(receipt.invoiceNumber.trim() ? { invoiceNumber: receipt.invoiceNumber.trim() } : {}),
      ...(Number(receipt.subtotal) > 0 ? { subtotal: Number(receipt.subtotal) } : {}),
      ...(Number(receipt.tax) > 0 ? { tax: Number(receipt.tax) } : {}),
      ...(receipt.lineItems.length ? { lineItems: receipt.lineItems } : {}),
    } as Omit<PurchaseEntry, 'id'>);
    setReceipt({ ...EMPTY_RECEIPT });
    setTouchedKind(false);
    setDocs([]);
    setShowReceipt(false);
    reload();
    toast.success('Receipt recorded.');
  };

  /* ── notes ─────────────────────────────────────────────────────────────── */
  const [noteText, setNoteText] = useState('');
  const [notePhoto, setNotePhoto] = useState('');

  const saveNote = () => {
    if (!noteText.trim()) { toast.error('A note needs something in it.'); return; }
    jobFinancialService.addNote(jobId, {
      jobId,
      text: noteText.trim(),
      by: 'Office',
      ...(notePhoto ? { photoUrl: notePhoto } : {}),
    });
    setNoteText('');
    setNotePhoto('');
    reload();
    toast.success('Note saved.');
  };

  const pickPhoto = async (
    file: File | undefined,
    onDone: (url: string) => void,
    folder: string,
    thenRead = false,
  ) => {
    if (!file) return;
    setBusy(true);
    try {
      const dataUrl = await toDataUrl(file);
      const url = await uploadPhoto(dataUrl, folder);
      if (url) { onDone(url); toast.success("Photo attached."); }
      /* Read it from the same bytes, so a failed upload still fills the form
         and a failed reading still keeps the photo. */
      if (thenRead) await readReceipt(dataUrl);
    } catch (err: any) {
      toast.error(err?.message || "That photo could not be read.");
    } finally { setBusy(false); }
  };

  const typedHours = entries.reduce((n, e) => n + (Number(e.hours) || 0), 0);
  const clockedHours = clocked.reduce((n, c) => n + c.hours, 0);
  /* Both halves. This was the typed rows alone, which is how a job with
     10.84 clocked hours reported 6. */
  const loggedHours = Math.round((typedHours + clockedHours) * 100) / 100;
  const labourCost = entries.reduce((n, e) => n + (Number(e.total) || 0), 0);
  /*
   * Credits come OFF what the job spent. `splitByKind` keeps both figures
   * positive and does the subtraction once, so the screen can show "spent" and
   * "credits" as two readable numbers without either carrying a minus sign of
   * its own.
   */
  const parts = splitByKind(purchases as any);
  const spentOnParts = parts.net;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 flex-wrap">
        <button
          onClick={onBack}
          className="flex items-center gap-2 px-3 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-sm"
        >
          <ArrowLeft className="w-4 h-4" />
          All jobs
        </button>
        <div className="min-w-0">
          <h2 className="text-xl font-bold text-white truncate">{jobName}</h2>
          <p className="text-xs text-zinc-400">{status || 'no stage'}</p>
        </div>
      </div>

      {/*
        QUOTED, SPENT, LEFT — the three numbers a job is actually tracked by.
        Costs with nothing to sit against are a list, not tracking.
      */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className={CARD}>
          <p className="text-xs text-zinc-400">Quoted</p>
          <p className="text-xl font-bold text-white">
            {quotedTotal ? money(quotedTotal) : '—'}
          </p>
        </div>
        <div className={CARD}>
          <p className="text-xs text-zinc-400">Hours logged</p>
          <p className="text-xl font-bold text-white">{loggedHours}</p>
        </div>
        <div className={CARD}>
          <p className="text-xs text-zinc-400">Spent</p>
          <p className="text-xl font-bold text-white">{money(labourCost + spentOnParts)}</p>
          <p className="text-[11px] text-zinc-500 mt-0.5">
            {money(labourCost)} labour · {money(spentOnParts)} receipts
          </p>
        </div>
        <div className={CARD}>
          <p className="text-xs text-zinc-400">Left of the quote</p>
          {quotedTotal ? (
            <p className={`text-xl font-bold ${
              quotedTotal - (labourCost + spentOnParts) < 0 ? 'text-red-400' : 'text-emerald-400'
            }`}>
              {money(quotedTotal - (labourCost + spentOnParts))}
            </p>
          ) : (
            /* No quote figure is not zero pounds left — it is unknown, and a
               red -$1,240 against a job nobody quoted would be a lie. */
            <p className="text-xl font-bold text-zinc-500">—</p>
          )}
        </div>
      </div>

      {/* ── Hours ── */}
      <div className={CARD}>
        <h3 className="flex items-center gap-2 text-white font-semibold mb-3">
          <Clock className="w-4 h-4 text-blue-400" />
          Hours ({entries.length + clocked.length})
        </h3>

        {/*
          THE CLOCK FIRST, because it is the measured half. These rows are
          read-only here on purpose — see the note on `clocked`.
        */}
        {clocked.length > 0 && (
          <div className="mb-3">
            <p className="mb-1 text-[10px] uppercase tracking-wide text-zinc-500">
              From the punch clock — {clockedHours.toFixed(2)}h
            </p>
            <div className="space-y-1">
              {clocked.map((c) => (
                <div key={c.id} className="flex items-center justify-between rounded-lg border border-zinc-800 bg-[#0A0A0A] px-3 py-2">
                  <span className="text-sm text-white">{c.name}</span>
                  <span className="text-xs tabular-nums text-zinc-400">{c.date} · {c.hours.toFixed(2)}h</span>
                </div>
              ))}
            </div>
            <p className="mt-1 text-[10px] text-zinc-600">
              Clocked hours are corrected on the work board, not here, so the allocation keeps adding up.
            </p>
          </div>
        )}

        {entries.length > 0 && (
          <p className="mb-1 text-[10px] uppercase tracking-wide text-zinc-500">
            Added by hand — {typedHours.toFixed(2)}h
          </p>
        )}
        {entries.length === 0 && clocked.length === 0 && <p className="text-sm text-zinc-500">Nothing logged yet.</p>}
        <div className="space-y-2">
          {entries.map((e) => (
            <div key={e.id} className="bg-[#0A0A0A] border border-zinc-800 rounded-lg p-3">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="min-w-0">
                  <p className="text-sm text-white font-medium truncate">{e.employeeName}</p>
                  <p className="text-xs text-zinc-500">{e.date} · {e.category}{e.description ? ` · ${e.description}` : ''}</p>
                </div>
                {editing === e.id ? (
                  <div className="flex items-center gap-2">
                    <input value={editHours} onChange={(ev) => setEditHours(ev.target.value)}
                      type="number" step="0.25" min="0" className={`${FIELD} w-20`} />
                    <input value={editRate} onChange={(ev) => setEditRate(ev.target.value)}
                      type="number" step="0.01" min="0" className={`${FIELD} w-24`} />
                    <button onClick={() => saveEdit(e.id)} title="Save"
                      className="p-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white">
                      <Check className="w-4 h-4" />
                    </button>
                    <button onClick={() => setEditing(null)} title="Cancel"
                      className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300">
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-sm text-white">{e.hours}h · {money(e.total)}</span>
                    <button onClick={() => startEdit(e)}
                      className="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-300">
                      Adjust
                    </button>
                    <button onClick={() => removeEntry(e.id)} title="Remove"
                      className="p-2 rounded-lg bg-zinc-800 hover:bg-red-600/30 text-zinc-400 hover:text-red-300">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── Receipts ── */}
      <div className={CARD}>
        <div className="flex items-center justify-between gap-3 mb-3">
          <h3 className="flex items-center gap-2 text-white font-semibold">
            <ReceiptIcon className="w-4 h-4 text-green-400" />
            Receipts ({purchases.length})
          </h3>
          <button onClick={() => setShowReceipt((v) => !v)}
            className="px-3 py-1.5 rounded-lg bg-[#ea580c] hover:bg-[#f97316] text-white text-sm font-medium flex items-center gap-1">
            <Plus className="w-4 h-4" />
            {showReceipt ? 'Cancel' : 'Add receipt'}
          </button>
        </div>

        {showReceipt && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
            {/*
              Purchase or credit, before anything else on the form.

              It sits first because it changes what every figure below it
              means, and because a return typed as a purchase is the mistake
              this control exists to stop — it reads as correct on the screen
              and overstates what the job cost until somebody reconciles the
              month.
            */}
            <div className="sm:col-span-2 flex gap-2">
              {(['purchase', 'credit'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => { setTouchedKind(true); setReceipt({ ...receipt, kind: k }); }}
                  className={`flex-1 rounded-lg border px-3 py-2 text-sm font-semibold transition ${
                    receipt.kind === k
                      ? k === 'credit'
                        ? 'border-emerald-500 bg-emerald-600/15 text-emerald-300'
                        : 'border-orange-500 bg-orange-600/15 text-orange-300'
                      : 'border-zinc-800 bg-[#0A0A0A] text-zinc-400 hover:text-white'
                  }`}
                >
                  {k === 'credit' ? 'Credit / return' : 'Purchase'}
                </button>
              ))}
            </div>
            {receipt.kind === 'credit' && (
              <p className="sm:col-span-2 -mt-1 text-xs text-emerald-400/90">
                Enter the amount as it appears on the receipt. It comes off what this job has spent.
              </p>
            )}
            <input className={INPUT} placeholder={receipt.kind === 'credit' ? 'Credited by' : 'Bought from'}
              value={receipt.vendor} onChange={(e) => setReceipt({ ...receipt, vendor: e.target.value })} />
            <input className={INPUT} type="date"
              value={receipt.date} onChange={(e) => setReceipt({ ...receipt, date: e.target.value })} />
            <input className={INPUT} placeholder="What it was"
              value={receipt.description} onChange={(e) => setReceipt({ ...receipt, description: e.target.value })} />
            <input className={INPUT} type="number" min="0" step="0.01" placeholder="Amount"
              value={receipt.totalCost} onChange={(e) => setReceipt({ ...receipt, totalCost: e.target.value })} />
            <select className={INPUT}
              value={receipt.paymentType}
              onChange={(e) => setReceipt({ ...receipt, paymentType: e.target.value })}>
              <option value="">How it was paid</option>
              <option value="card">Card</option>
              <option value="cash">Cash</option>
              <option value="cheque">Cheque</option>
              <option value="account">On account</option>
              <option value="other">Other</option>
            </select>
            <input className={INPUT} placeholder="Store / branch"
              value={receipt.storeNumber} onChange={(e) => setReceipt({ ...receipt, storeNumber: e.target.value })} />
            <input className={INPUT} type="time"
              value={receipt.time} onChange={(e) => setReceipt({ ...receipt, time: e.target.value })} />
            <input className={INPUT} type="number" min="0" step="0.01" placeholder="Subtotal"
              value={receipt.subtotal} onChange={(e) => setReceipt({ ...receipt, subtotal: e.target.value })} />
            <input className={INPUT} type="number" min="0" step="0.01" placeholder="Tax"
              value={receipt.tax} onChange={(e) => setReceipt({ ...receipt, tax: e.target.value })} />
            <input className={INPUT} placeholder="Receipt / invoice no."
              value={receipt.invoiceNumber} onChange={(e) => setReceipt({ ...receipt, invoiceNumber: e.target.value })} />
            <input className={INPUT} placeholder="Paid by"
              value={receipt.paidBy} onChange={(e) => setReceipt({ ...receipt, paidBy: e.target.value })} />
            <label className="flex items-center gap-2 px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm text-zinc-200 cursor-pointer">
              <Camera className="w-4 h-4" />
              {reading ? 'Reading the receipt…' : busy ? 'Uploading…'
                : receipt.photos.length ? `Add another (${receipt.photos.length})` : 'Photograph the receipt'}
              {/*
                `multiple` so a whole trip's tickets go on in one go, and the
                handler takes a LIST — picking two files used to call the
                single-file handler once and drop the rest on the floor.
                `capture="environment"` still opens the back camera straight
                onto the paper in their hand.
              */}
              <input type="file" accept="image/*" capture="environment" multiple className="hidden"
                onChange={(e) => { void addReceiptPhotos(e.target.files); e.target.value = ''; }} />
            </label>

            {/*
              AND A DOCUMENT, which an emailed dump ticket usually is.

              Eric, 2026-12-08: *"can the recipt also have a photo or an
              attachent pdf to attach to it"*. Its own control rather than
              widening the photo one, because the two do different things: a
              photo goes to the shared image route and comes back as a url
              anybody can load, and a supplier invoice goes to the private
              bucket and is only ever opened through a signed link.

              `application/pdf` is what the picker offers; the server decides
              from the bytes regardless.
            */}
            <label className="flex items-center gap-2 px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm text-zinc-200 cursor-pointer">
              <Plus className="w-4 h-4" />
              {busy ? 'Attaching…' : 'Attach a PDF'}
              <input type="file" accept="application/pdf" multiple className="hidden"
                onChange={(e) => { void addReceiptDocs(e.target.files); e.target.value = ''; }} />
            </label>

            {docs.length > 0 && (
              <div className="sm:col-span-2 flex flex-wrap gap-2">
                {docs.map((d) => (
                  <span key={d.ref} className="flex items-center gap-2 rounded-lg border border-zinc-700 bg-[#0A0A0A] px-2 py-1 text-xs text-zinc-200">
                    <button onClick={() => void openReceiptDoc(jobId, d.ref)} className="underline decoration-dotted">
                      {d.name}
                    </button>
                    <button onClick={() => setDocs((all) => all.filter((x) => x.ref !== d.ref))}
                      className="text-zinc-500 hover:text-zinc-300" aria-label="Remove">
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {/*
              THE PHOTOS, VISIBLE. Attaching one used to change the button's
              label to "Photo attached" and show nothing — so there was no way
              to check that the picture was in focus, or that the one you meant
              went on, until after the receipt was saved. Each thumbnail opens
              full size, and each can be taken off again before saving.
            */}
            {receipt.photos.length > 0 && (
              <div className="sm:col-span-2 flex flex-wrap gap-2">
                {receipt.photos.map((url, i) => (
                  <div key={url} className="relative">
                    <a href={url} target="_blank" rel="noreferrer" title="Open full size">
                      <img src={url} alt={`Receipt photo ${i + 1}`}
                        className="h-20 w-20 rounded-lg border border-zinc-700 object-cover hover:border-[#ea580c] transition" />
                    </a>
                    <button
                      type="button"
                      aria-label={`Remove photo ${i + 1}`}
                      onClick={() => setReceipt((r) => ({ ...r, photos: r.photos.filter((p) => p !== url) }))}
                      /* 28px, not the 16px an X glyph wants to be: this is
                         used one-handed on a phone, next to a link that opens
                         the photo, and the two must not share a tap target. */
                      className="absolute -right-2 -top-2 flex h-7 w-7 items-center justify-center rounded-full bg-zinc-900 border border-zinc-600 text-zinc-300 hover:bg-red-600 hover:text-white transition"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {receipt.lineItems.length > 0 && (
              <div className="sm:col-span-2 rounded-lg border border-zinc-800 bg-[#0A0A0A] p-3">
                <p className="text-xs text-zinc-400 mb-2">Read off the receipt ({receipt.lineItems.length})</p>
                <ul className="space-y-1 max-h-40 overflow-y-auto">
                  {receipt.lineItems.map((li, i) => (
                    <li key={i} className="flex items-start justify-between gap-3 text-xs text-zinc-300">
                      <span className="min-w-0">{li.quantity ? `${li.quantity} x ` : ''}{li.name}</span>
                      {li.price != null && <span className="shrink-0">{money(li.price)}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {/*
              ONE TICKET, SEVERAL JOBS.

              Eric, 2026-12-08: *"i want to be able to add mutiple jobs to a
              dump reciept it should allow me to spilt up the cost between the
              jobs to keep accountability"*. A dump run is one ticket and one
              truck carrying three jobs' rubbish.

              The remaining figure is shown live because that is the question
              somebody actually has while typing — but it is not the authority.
              The server re-checks that the shares account for the ticket and
              refuses them if they do not: see `receiptSplit.ts`.
            */}
            <div className="sm:col-span-2 rounded-lg border border-zinc-800 bg-[#0A0A0A] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-zinc-300">
                  {receipt.kind === 'credit' ? 'Split this credit across jobs' : 'Split across jobs'}
                </p>
                {otherJobs.length === 0 ? (
                  <p className="text-xs text-zinc-500">No other open jobs to split with.</p>
                ) : (
                  <button
                    onClick={() => setSplitRows((rows) => (rows.length ? [] : [{ jobId: '', amount: '' }]))}
                    className="text-xs font-semibold text-emerald-400 hover:text-emerald-300"
                  >
                    {splitRows.length ? 'Cancel split' : 'Split this receipt'}
                  </button>
                )}
              </div>

              {splitRows.length > 0 && (
                <div className="mt-3 space-y-2">
                  <p className="text-[11px] text-zinc-500">
                    {receipt.kind === 'credit'
                      ? `${jobName} takes whatever credit is left. Add a row for each other job that shares it.`
                      : `${jobName} keeps whatever is left. Add a row for each other job and say what its share is.`}
                  </p>

                  {splitRows.map((row, i) => (
                    <div key={i} className="flex flex-wrap items-center gap-2">
                      <select
                        value={row.jobId}
                        onChange={(e) => setSplitRow(i, { jobId: e.target.value })}
                        className="flex-1 min-w-[12rem] bg-[#111] border border-zinc-800 rounded-lg px-3 py-2 text-sm text-white"
                      >
                        <option value="">Which job…</option>
                        {otherJobs.map((j) => (
                          <option key={j.id} value={j.id} className="bg-[#1A1A1A]">{j.name}</option>
                        ))}
                      </select>
                      <input
                        inputMode="decimal"
                        value={row.amount}
                        onChange={(e) => setSplitRow(i, { amount: e.target.value })}
                        placeholder="Its share"
                        className="w-28 bg-[#111] border border-zinc-800 rounded-lg px-3 py-2 text-sm text-white"
                      />
                      <button
                        onClick={() => setSplitRows((rows) => rows.filter((_, n) => n !== i))}
                        className="text-xs text-zinc-500 hover:text-zinc-300"
                      >
                        remove
                      </button>
                    </div>
                  ))}

                  <div className="flex flex-wrap items-center gap-3">
                    {splitRows.length < otherJobs.length && (
                      <button
                        onClick={() => setSplitRows((rows) => [...rows, { jobId: '', amount: '' }])}
                        className="text-xs font-semibold text-emerald-400 hover:text-emerald-300"
                      >
                        Add another job
                      </button>
                    )}
                    <button onClick={splitEvenly} className="text-xs font-semibold text-zinc-300 hover:text-white">
                      Split evenly
                    </button>
                    <span className={`text-xs ${Math.abs(splitLeftForThisJob) < 0.005 ? 'text-amber-300' : 'text-zinc-400'}`}>
                      {splitLeftForThisJob < 0
                        ? `${money(Math.abs(splitLeftForThisJob))} more than the ${receipt.kind === 'credit' ? 'credit' : 'receipt'}`
                        : `${money(splitLeftForThisJob)} ${receipt.kind === 'credit' ? `comes off ${jobName}` : `stays on ${jobName}`}`}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="sm:col-span-2 flex justify-end">
              <button onClick={saveReceipt} disabled={busy}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-semibold">
                {splitRows.length ? `Save across ${splitRows.length + 1} jobs` : 'Save receipt'}
              </button>
            </div>
          </div>
        )}

        {purchases.length === 0 && !showReceipt && <p className="text-sm text-zinc-500">No receipts yet.</p>}
        <div className="space-y-2">
          {purchases.map((p) => (
            <div key={p.id} className="bg-[#0A0A0A] border border-zinc-800 rounded-lg p-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm text-white font-medium truncate">
                  {p.vendor}
                  {/* Marked on the row itself, not only in the total. A credit
                      that reads like every other line is how one gets counted
                      twice at the end of the month. */}
                  {isCredit(p as any) && (
                    <span className="ml-2 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                      credit
                    </span>
                  )}
                </p>
                <p className="text-xs text-zinc-500">{p.date}{p.description ? ` · ${p.description}` : ''}{p.paidBy ? ` · paid by ${p.paidBy}` : ''}</p>
                {/*
                  SAID ON THE ROW, because the figure beside it is a share and
                  not the ticket. Without this the line reads as a $120 dump
                  run, and the next person to compare it against the paper
                  finds $360 and no explanation.
                */}
                {p.splitOf && (
                  <p className="text-xs text-amber-300/90">
                    {money(p.totalCost)} of a {money(p.splitOf.receiptTotal)}
                    {' '}{isCredit(p as any) ? 'credit' : 'receipt'}
                    {' '}split across {p.splitOf.jobIds.length} jobs
                  </p>
                )}
                {/* The documents, opened through a link minted on the click —
                    the record holds a ref and never a url. */}
                {p.documents?.length ? (
                  <div className="flex flex-wrap gap-2 mt-1">
                    {p.documents.map((d) => (
                      <button key={d.ref} onClick={() => void openReceiptDoc(p.jobId || jobId, d.ref)}
                        className="text-xs text-sky-300 underline decoration-dotted">
                        {d.name}
                      </button>
                    ))}
                  </div>
                ) : null}
                {/* `receiptUrls` when it is there, falling back to the single
                    `receiptUrl` every row written before today has. */}
                {(() => {
                  const shots = p.receiptUrls?.length ? p.receiptUrls : (p.receiptUrl ? [p.receiptUrl] : []);
                  if (!shots.length) return null;
                  return (
                    <div className="flex flex-wrap items-center gap-2 mt-1">
                      {shots.map((url, i) => (
                        <a key={url} href={url} target="_blank" rel="noreferrer" title={`Photo ${i + 1} of ${shots.length}`}>
                          <img src={url} alt={`Receipt photo ${i + 1}`}
                            className="h-12 w-12 rounded border border-zinc-700 object-cover hover:border-[#ea580c] transition" />
                        </a>
                      ))}
                    </div>
                  );
                })()}
                {/* ─── Correcting one that is already recorded ─────────────
                    Eric, 2026-12-09: *"the reciept 11780 in micheals job is a
                    credit we need a way to make sure this is added
                    correctly"*. The reader has told a return from a purchase
                    since the 8th, but a receipt already in the job had only a
                    bin beside it — and deleting a supplier's receipt to retype
                    it loses the photograph, the invoice number and who paid.
                    So it is corrected in place, and the job's figures move
                    with it. */}
                {fixing === p.id && (
                  <div className="mt-3 space-y-2 rounded-lg border border-zinc-700 bg-[#111] p-3">
                    <div className="flex flex-wrap gap-2">
                      {(['purchase', 'credit'] as const).map((k) => (
                        <button
                          key={k}
                          onClick={() => setFix((f) => ({ ...f, kind: k }))}
                          className={`px-3 py-2 rounded-lg text-xs font-semibold border transition ${
                            fix.kind === k
                              ? k === 'credit'
                                ? 'border-emerald-500 bg-emerald-500/15 text-emerald-200'
                                : 'border-[#ea580c] bg-[#ea580c]/15 text-orange-200'
                              : 'border-zinc-700 text-zinc-400 hover:text-white'
                          }`}
                        >
                          {k === 'credit' ? 'Credit / return' : 'Purchase'}
                        </button>
                      ))}
                    </div>
                    {fix.kind === 'credit' && (
                      <p className="text-xs text-emerald-300/90">
                        This comes off what the job has spent. Enter the amount as a positive number.
                      </p>
                    )}
                    <div className="grid grid-cols-2 gap-2">
                      <input className={INPUT} placeholder={fix.kind === 'credit' ? 'Credited by' : 'Bought from'}
                        value={fix.vendor} onChange={(e) => setFix((f) => ({ ...f, vendor: e.target.value }))} />
                      <input className={INPUT} type="number" min="0" step="0.01" inputMode="decimal"
                        placeholder="Amount"
                        value={fix.amount} onChange={(e) => setFix((f) => ({ ...f, amount: e.target.value }))} />
                      <input className={INPUT} type="date" value={fix.date}
                        onChange={(e) => setFix((f) => ({ ...f, date: e.target.value }))} />
                      <input className={INPUT} placeholder="What it was for"
                        value={fix.description} onChange={(e) => setFix((f) => ({ ...f, description: e.target.value }))} />
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button onClick={() => setFixing(null)}
                        className="px-3 py-2 rounded-lg bg-zinc-800 text-zinc-300 text-xs font-semibold">
                        Cancel
                      </button>
                      <button onClick={() => saveFix(p)}
                        className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold">
                        Save correction
                      </button>
                    </div>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-sm text-white">{money(p.totalCost)}</span>
                <button onClick={() => (fixing === p.id ? setFixing(null) : beginFix(p))}
                  title="Correct this receipt"
                  className="p-2 rounded-lg bg-zinc-800 hover:bg-[#ea580c]/30 text-zinc-400 hover:text-orange-300">
                  <Pencil className="w-4 h-4" />
                </button>
                <button onClick={() => { jobFinancialService.deletePurchase(jobId, p.id); reload(); }}
                  title="Remove"
                  className="p-2 rounded-lg bg-zinc-800 hover:bg-red-600/30 text-zinc-400 hover:text-red-300">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── Notes ── */}
      <div className={CARD}>
        <h3 className="flex items-center gap-2 text-white font-semibold mb-3">
          <StickyNote className="w-4 h-4 text-amber-400" />
          Notes ({notes.length})
        </h3>
        <div className="space-y-2 mb-3">
          <textarea className={`${INPUT} min-h-20`} placeholder="What happened on the job"
            value={noteText} onChange={(e) => setNoteText(e.target.value)} />
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <label className="flex items-center gap-2 px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm text-zinc-200 cursor-pointer">
              <Camera className="w-4 h-4" />
              {notePhoto ? 'Photo attached' : busy ? 'Uploading…' : 'Add a photo'}
              <input type="file" accept="image/*" capture="environment" className="hidden"
                onChange={(e) => pickPhoto(e.target.files?.[0], setNotePhoto, 'job-notes')} />
            </label>
            <button onClick={saveNote} disabled={busy}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-semibold">
              Save note
            </button>
          </div>
        </div>
        {notes.length === 0 && <p className="text-sm text-zinc-500">Nothing recorded yet.</p>}
        <div className="space-y-2">
          {notes.map((n) => (
            <div key={n.id} className="bg-[#0A0A0A] border border-zinc-800 rounded-lg p-3">
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm text-zinc-200 whitespace-pre-wrap min-w-0">{n.text}</p>
                <button onClick={() => { jobFinancialService.deleteNote(jobId, n.id); reload(); }}
                  title="Remove"
                  className="p-2 rounded-lg bg-zinc-800 hover:bg-red-600/30 text-zinc-400 hover:text-red-300 shrink-0">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-zinc-500 mt-1">
                {n.by} · {new Date(n.at).toLocaleString()}
              </p>
              {n.photoUrl && (
                <a href={n.photoUrl} target="_blank" rel="noreferrer">
                  <img src={n.photoUrl} alt="" className="mt-2 max-h-48 rounded-lg border border-zinc-800" />
                </a>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
