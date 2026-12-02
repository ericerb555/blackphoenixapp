/**
 * Add a receipt, standing in the yard with your phone.
 *
 * Eric, 2026-12-02: "i just want to allow them to punch in and get paid off
 * that job, as well ass add reciepts."
 *
 * BUILT FOR A PHONE IN ONE HAND. Single column, nothing narrower than a
 * thumb, the camera on the first tap and the number pad for the amount. This
 * is used outdoors, often in gloves, usually in a hurry — so the form is four
 * fields and the two that matter are first.
 *
 * THE PHOTO IS RE-ENCODED ON THE DEVICE. `fileToDataUrl` draws through a
 * canvas, which turns an iPhone's HEIC into a JPEG the server can read and
 * caps the long edge — a 12-megapixel receipt photo is 4MB of nothing useful.
 * The server decides the type from the BYTES and refuses anything it cannot
 * read, so a HEIC that slips through is reported rather than stored as a file
 * nobody can open.
 *
 * THE AMOUNT IS NEVER COMPUTED HERE. The browser sends what was typed and the
 * server validates it — same rule as the store checkout: "an item that cannot
 * be priced is refused rather than sold at the price the browser suggested."
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Camera, Loader2, Check, AlertTriangle, Receipt as ReceiptIcon, RefreshCw, X,
} from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '../../lib/supabase';
import { API_BASE_URL } from '../../lib/apiConfig';
import { fileToDataUrl } from '../../lib/imageCapture';

const SERVER = `${API_BASE_URL}/make-server-3eae23a6`;

/** Big enough for a receipt to be legible, small enough to post over 4G. */
const RECEIPT_MAX_EDGE = 1600;

interface WorkOrder {
  id: string;
  title: string;
  customer?: string;
  location?: string;
  onToday?: boolean;
}

interface ReceiptRow {
  id: string;
  date: string;
  vendor: string;
  category?: string;
  totalCost: number;
  paidBy?: string;
  paymentMethod?: string;
  reimbursable?: boolean;
  receiptUrl?: string;
}

const CATEGORIES = [
  ['materials', 'Materials'],
  ['tools', 'Tools'],
  ['fuel', 'Fuel'],
  ['dump-fees', 'Dump fees'],
  ['permits', 'Permits'],
  ['rental', 'Rental'],
  ['other', 'Other'],
] as const;

const PAID_WITH = [
  ['personal', 'My own money'],
  ['company-card', 'Company card'],
  ['company-account', 'Company account'],
  ['cash', 'Cash float'],
] as const;

const money = (n: number) =>
  `$${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function authHeaders(): Promise<Record<string, string>> {
  const { data: { session } } = await supabase.auth.getSession();
  return {
    'Content-Type': 'application/json',
    ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
  };
}

export default function EmployeeReceipts({ employeeId }: { employeeId?: string }) {
  const [jobs, setJobs] = useState<WorkOrder[] | null>(null);
  const [jobId, setJobId] = useState('');
  const [rows, setRows] = useState<ReceiptRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loadingRows, setLoadingRows] = useState(false);
  const [saving, setSaving] = useState(false);

  const [vendor, setVendor] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<string>('materials');
  const [paidWith, setPaidWith] = useState<string>('personal');
  const [description, setDescription] = useState('');
  const [photo, setPhoto] = useState<string>('');
  const [photoBusy, setPhotoBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  /* ── the jobs they may charge ─────────────────────────────────────────── */
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const id = employeeId || session?.user?.id || '';
        if (!id) { if (alive) setJobs([]); return; }
        const res = await fetch(`${SERVER}/time-tracking/my-work-orders/${id}`, {
          headers: await authHeaders(),
        });
        const body = await res.json().catch(() => ({}));
        if (!alive) return;
        const list: WorkOrder[] = Array.isArray(body?.workOrders) ? body.workOrders : [];
        setJobs(list);
        /*
         * Today's job is chosen for them when there is exactly one. Picking
         * from a list is a step, and on the common day there is nothing to
         * pick — but two jobs today means they must say which, because a
         * receipt on the wrong job is on the wrong customer's invoice.
         */
        const today = list.filter((j) => j.onToday);
        if (today.length === 1) setJobId(today[0].id);
        else if (list.length === 1) setJobId(list[0].id);
      } catch {
        if (alive) setJobs([]);
      }
    })();
    return () => { alive = false; };
  }, [employeeId]);

  /* ── what is already on this job ──────────────────────────────────────── */
  const loadRows = useCallback(async (id: string) => {
    if (!id) { setRows([]); setTotal(0); return; }
    setLoadingRows(true);
    try {
      const res = await fetch(`${SERVER}/jobs/${encodeURIComponent(id)}/receipts`, {
        headers: await authHeaders(),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body?.success) {
        setRows(Array.isArray(body.receipts) ? body.receipts : []);
        setTotal(Number(body.total) || 0);
      } else {
        setRows([]);
        setTotal(0);
      }
    } catch {
      setRows([]);
      setTotal(0);
    } finally {
      setLoadingRows(false);
    }
  }, []);

  useEffect(() => { void loadRows(jobId); }, [jobId, loadRows]);

  const pickPhoto = async (file?: File | null) => {
    if (!file) return;
    setPhotoBusy(true);
    try {
      setPhoto(await fileToDataUrl(file, RECEIPT_MAX_EDGE));
    } catch (err: any) {
      toast.error(err?.message || 'That photo could not be read. Try taking it again.');
    } finally {
      setPhotoBusy(false);
    }
  };

  const submit = async () => {
    if (!jobId) { toast.error('Which job is this for?'); return; }
    if (!vendor.trim()) { toast.error('Who did you buy it from?'); return; }
    if (!amount.trim()) { toast.error('How much was it?'); return; }

    setSaving(true);
    try {
      const res = await fetch(`${SERVER}/jobs/${encodeURIComponent(jobId)}/receipts`, {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({
          vendor: vendor.trim(),
          totalCost: amount.trim(),
          category,
          paidWith,
          description: description.trim(),
          ...(photo ? { photo } : {}),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.success) {
        /* The server's own sentence — it says what to change. */
        toast.error(body?.error || 'That receipt could not be saved.');
        return;
      }

      toast.success(`${vendor.trim()} ${money(body.receipt?.totalCost)} added`);
      if (body.warning) toast.warning(body.warning);
      if (body.photoWarning) toast.warning(body.photoWarning);

      setVendor(''); setAmount(''); setDescription(''); setPhoto('');
      setCategory('materials');
      if (fileInput.current) fileInput.current.value = '';
      await loadRows(jobId);
    } catch (err: any) {
      toast.error(err?.message || 'The receipt could not be sent. Check your signal and try again.');
    } finally {
      setSaving(false);
    }
  };

  const field = 'w-full rounded-xl border border-[#2A2A2A] bg-black/40 px-4 py-3.5 text-base text-white placeholder-gray-500 focus:border-orange-500/60 focus:outline-none';
  const label = 'mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-gray-400';

  if (jobs === null) {
    return (
      <div className="flex items-center gap-2 p-6 text-sm text-gray-400">
        <Loader2 className="h-4 w-4 animate-spin" /> Finding your jobs…
      </div>
    );
  }

  if (!jobs.length) {
    return (
      <div className="rounded-2xl border border-[#2A2A2A] bg-black/20 p-6 text-center">
        <ReceiptIcon className="mx-auto h-8 w-8 text-gray-600" />
        <h3 className="mt-3 text-base font-bold text-white">No jobs yet</h3>
        <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-gray-400">
          Receipts go against a job you are booked on. Ask the office to put you on one
          and it will show up here.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* ── the form ──────────────────────────────────────────────────────── */}
      <section className="rounded-2xl border border-[#2A2A2A] bg-black/20 p-4">
        <h2 className="mb-4 flex items-center gap-2 text-base font-black text-white">
          <ReceiptIcon className="h-4 w-4 text-orange-400" /> Add a receipt
        </h2>

        <div className="space-y-4">
          <div>
            <label className={label} htmlFor="receipt-job">Job</label>
            <select
              id="receipt-job"
              value={jobId}
              onChange={(e) => setJobId(e.target.value)}
              className={field}
            >
              <option value="">Choose the job…</option>
              {jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.onToday ? '• today — ' : ''}{j.title}{j.customer ? ` · ${j.customer}` : ''}
                </option>
              ))}
            </select>
          </div>

          {/*
            The camera first, because the paper is in their hand now and the
            typing can happen in the van. `capture="environment"` opens the
            back camera straight onto it rather than the photo library.
          */}
          <div>
            <label className={label}>Photo of the receipt</label>
            {photo ? (
              <div className="relative overflow-hidden rounded-xl border border-[#2A2A2A]">
                <img src={photo} alt="The receipt" className="max-h-60 w-full object-contain bg-black/40" />
                <button
                  type="button"
                  onClick={() => { setPhoto(''); if (fileInput.current) fileInput.current.value = ''; }}
                  className="absolute right-2 top-2 rounded-lg bg-black/70 p-2 text-gray-300 hover:text-white"
                  aria-label="Remove the photo"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                disabled={photoBusy}
                className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-dashed border-[#3A3A3A] bg-black/30 py-6 text-sm font-bold text-gray-300 transition hover:border-orange-500/50 hover:text-white disabled:opacity-60"
              >
                {photoBusy
                  ? <><Loader2 className="h-5 w-5 animate-spin" /> Reading the photo…</>
                  : <><Camera className="h-5 w-5 text-orange-400" /> Take a photo</>}
              </button>
            )}
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => void pickPhoto(e.target.files?.[0])}
            />
            <p className="mt-1.5 text-[11px] text-gray-500">
              Optional — the receipt still counts without one, but a photo settles any question later.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className={label} htmlFor="receipt-vendor">Who from</label>
              <input
                id="receipt-vendor"
                value={vendor}
                onChange={(e) => setVendor(e.target.value)}
                placeholder="Home Depot"
                autoCapitalize="words"
                className={field}
              />
            </div>
            <div>
              <label className={label} htmlFor="receipt-amount">How much</label>
              <input
                id="receipt-amount"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="148.32"
                /* The number pad, not the alphabet. `decimal` keeps the point. */
                inputMode="decimal"
                className={field}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className={label} htmlFor="receipt-category">What for</label>
              <select id="receipt-category" value={category} onChange={(e) => setCategory(e.target.value)} className={field}>
                {CATEGORIES.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
              </select>
            </div>
            <div>
              <label className={label} htmlFor="receipt-paid">Paid with</label>
              <select id="receipt-paid" value={paidWith} onChange={(e) => setPaidWith(e.target.value)} className={field}>
                {PAID_WITH.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
              </select>
            </div>
          </div>

          <div>
            <label className={label} htmlFor="receipt-note">What was it (optional)</label>
            <input
              id="receipt-note"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Deck screws and joist hangers"
              className={field}
            />
          </div>

          {(paidWith === 'personal' || paidWith === 'cash') && (
            <p className="flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/[0.04] p-3 text-[12px] leading-5 text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Recorded as owed back to you. The office approves reimbursements separately.
            </p>
          )}

          <button
            type="button"
            onClick={() => void submit()}
            disabled={saving}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-orange-400 bg-orange-500 py-4 text-base font-black text-black transition hover:bg-orange-400 disabled:opacity-60"
          >
            {saving ? <><Loader2 className="h-5 w-5 animate-spin" /> Saving…</> : <><Check className="h-5 w-5" /> Add this receipt</>}
          </button>
        </div>
      </section>

      {/* ── what is on the job already ────────────────────────────────────── */}
      {jobId && (
        <section className="rounded-2xl border border-[#2A2A2A] bg-black/20 p-4">
          <div className="mb-3 flex items-center gap-2">
            <h2 className="text-sm font-black text-white">On this job</h2>
            {rows.length > 0 && (
              <span className="text-sm font-bold text-orange-300">{money(total)}</span>
            )}
            <button
              type="button"
              onClick={() => void loadRows(jobId)}
              disabled={loadingRows}
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2 py-1 text-[11px] font-bold text-gray-400 hover:border-white/25 hover:text-white disabled:opacity-50"
            >
              {loadingRows ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
              Refresh
            </button>
          </div>

          {rows.length === 0 ? (
            <p className="text-[12px] text-gray-500">
              {loadingRows ? 'Reading…' : 'Nothing yet. Yours will be the first.'}
            </p>
          ) : (
            <ul className="divide-y divide-[#222]">
              {rows.slice().reverse().map((r) => (
                <li key={r.id} className="flex items-start gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-bold text-gray-100">{r.vendor}</p>
                    <p className="mt-0.5 text-[11px] text-gray-500">
                      {r.date}
                      {r.category ? ` · ${r.category}` : ''}
                      {r.paidBy ? ` · ${r.paidBy}` : ''}
                      {r.reimbursable ? ' · owed back' : ''}
                    </p>
                  </div>
                  <span className="shrink-0 text-[13px] font-bold text-white">{money(r.totalCost)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
