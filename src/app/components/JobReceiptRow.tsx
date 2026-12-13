/**
 * ONE RECORDED RECEIPT, AND THE CONTROLS TO CORRECT IT.
 *
 * Eric, 2026-12-12: *"why cant i edit the recipts from the active job?"* — and
 * then *"reciept scanned in higher that it really is"*. The correcting form
 * existed, but only on `JobDetail`. The Job Financials tab of the same hub drew
 * its own read-only list of the same rows, so whichever screen he happened to
 * be on decided whether a misread total could be fixed.
 *
 * So the row lives HERE, once, and both screens render it. Extracting is
 * repair; a second correction form beside the first would be the duplication
 * this repository keeps paying for — and the two would disagree the first time
 * one of them learned something about credits or splits.
 *
 * A RECEIPT IS A RECORD, NOT AN AGREEMENT, so it stays correctable. The amount
 * is kept POSITIVE and the direction is kept in `kind`, which is the rule in
 * `lib/creditKind` and the reason a credit is not simply a minus.
 */

import { useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { API_BASE_URL } from '../lib/apiConfig';
import { authedHeaders } from '../utils/authHeaders';
import { jobFinancialService, type PurchaseEntry } from '../lib/services/jobFinancialService';
import { isCredit, type MoneyKind } from '../lib/creditKind';
import { printedLinesTotal, dateLooksMisread, receiptDay } from '../lib/receiptTotals';

const API = `${API_BASE_URL}/make-server-3eae23a6`;

const FIELD = 'bg-[#111] border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white';
const INPUT = `${FIELD} w-full`;

const money = (n: number) =>
  `$${(Number(n) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * A fresh link, at the moment somebody clicks.
 *
 * A document on a receipt is a `storage://` ref and never a url, because a
 * receipt carries what this company pays its suppliers: links are minted on
 * the click and last ten minutes.
 */
export async function openReceiptDoc(forJobId: string, ref: string) {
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
}

export interface JobReceiptRowProps {
  purchase: PurchaseEntry;
  /** The job on screen, used only when the row itself does not name one. */
  fallbackJobId: string;
  /** Re-read after a write: the service recalculates the job's totals. */
  onChanged: () => void;
}

export default function JobReceiptRow({ purchase: p, fallbackJobId, onChanged }: JobReceiptRowProps) {
  const [fixing, setFixing] = useState(false);
  /* The invoice number is in here because the reader was losing it until
     2026-12-12 and a job's receipts carry the wreckage — `-`, `Z6---`, blank.
     Correcting a receipt has to be able to put the supplier's own number back
     on it, or those rows can never be matched to a statement. */
  const [fix, setFix] = useState({
    kind: 'purchase' as MoneyKind, vendor: '', amount: '', date: '', description: '', invoiceNumber: '',
  });

  /*
   * The job the row is on, not the job on screen: a split receipt writes a
   * share onto each job, and a share has to be corrected — and removed —
   * where it lives.
   */
  const owningJob = String(p.jobId || fallbackJobId);

  const beginFix = () => {
    setFix({
      kind: isCredit(p as any) ? 'credit' : 'purchase',
      vendor: String(p.vendor || ''),
      amount: String(Math.abs(Number(p.totalCost) || 0)),
      date: String(p.date || '').slice(0, 10),
      description: String(p.description || ''),
      invoiceNumber: String(p.invoiceNumber || ''),
    });
    setFixing(true);
  };

  const saveFix = () => {
    const amount = Math.abs(Number(fix.amount) || 0);
    if (!(amount > 0)) { toast.error('How much was it?'); return; }
    if (!fix.vendor.trim()) { toast.error(fix.kind === 'credit' ? 'Who credited it?' : 'Who was it bought from?'); return; }
    jobFinancialService.updatePurchase(owningJob, String(p.id), {
      kind: fix.kind,
      vendor: fix.vendor.trim(),
      totalCost: amount,
      date: fix.date || p.date,
      description: fix.description.trim() || fix.vendor.trim(),
      /* Cleared deliberately when it is emptied: a leftover `-` from the old
         redaction is worse than no number at all. */
      invoiceNumber: fix.invoiceNumber.trim() || undefined,
      /* So a corrected credit reads as one in the job's own categories, the
         same way a credit entered on the form does. */
      category: fix.kind === 'credit' ? 'Credit' : (p.category === 'Credit' ? 'Materials' : p.category),
    });
    setFixing(false);
    onChanged();
    toast.success(fix.kind === 'credit'
      ? `Recorded as a credit — ${money(amount)} comes off the job.`
      : 'Receipt corrected.');
  };

  const remove = () => {
    jobFinancialService.deletePurchase(owningJob, String(p.id));
    onChanged();
    toast.success('Receipt removed.');
  };

  const shots = p.receiptUrls?.length ? p.receiptUrls : (p.receiptUrl ? [p.receiptUrl] : []);

  /* What the reader said, against what the paper adds up to — said on the
     row, because a total read too high is only found by somebody comparing it
     against the ticket. */
  const mismatch = printedLinesTotal(p.subtotal, p.tax, p.totalCost);
  /* And the year the reader keeps inventing — see `dateLooksMisread`. */
  const misdated = dateLooksMisread(p.date, new Date().toISOString().slice(0, 10));

  return (
    <div className="bg-[#0A0A0A] border border-zinc-800 rounded-lg p-3 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm text-white font-medium truncate">
          {p.vendor}
          {/* Marked on the row itself, not only in the total. A credit that
              reads like every other line is how one gets counted twice at the
              end of the month. */}
          {isCredit(p as any) && (
            <span className="ml-2 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
              credit
            </span>
          )}
          {/* Entered, not yet signed off — the same two acts hours have. */}
          {p.approved === false && (
            <span className="ml-2 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
              unapproved
            </span>
          )}
        </p>
        <p className="text-xs text-zinc-500">
          {receiptDay(p.date)}
          {p.description ? ` · ${p.description}` : ''}
          {p.category ? ` · ${p.category}` : ''}
          {p.paidBy ? ` · paid by ${p.paidBy}` : ''}
          {p.invoiceNumber ? ` · #${p.invoiceNumber}` : ''}
        </p>
        {misdated && (
          <p className="text-xs text-amber-300/90">
            Dated {receiptDay(p.date)} — check the date on the paper.
          </p>
        )}
        {mismatch != null && (
          <p className="text-xs text-amber-300/90">
            Printed lines make {money(mismatch)} — check the total against the paper.
          </p>
        )}
        {/*
          SAID ON THE ROW, because the figure beside it is a share and not the
          ticket. Without this the line reads as a $120 dump run, and the next
          person to compare it against the paper finds $360 and no explanation.
        */}
        {p.splitOf && (
          <p className="text-xs text-amber-300/90">
            {money(p.totalCost)} of a {money(p.splitOf.receiptTotal)}
            {' '}{isCredit(p as any) ? 'credit' : 'receipt'}
            {' '}split across {p.splitOf.jobIds.length} jobs
          </p>
        )}
        {/* The documents, opened through a link minted on the click — the
            record holds a ref and never a url. */}
        {p.documents?.length ? (
          <div className="flex flex-wrap gap-2 mt-1">
            {p.documents.map((d) => (
              <button key={d.ref} onClick={() => void openReceiptDoc(owningJob, d.ref)}
                className="text-xs text-sky-300 underline decoration-dotted">
                {d.name}
              </button>
            ))}
          </div>
        ) : null}
        {/* `receiptUrls` when it is there, falling back to the single
            `receiptUrl` every row written before 2026-12-08 has. */}
        {shots.length ? (
          <div className="flex flex-wrap items-center gap-2 mt-1">
            {shots.map((url, i) => (
              <a key={url} href={url} target="_blank" rel="noreferrer" title={`Photo ${i + 1} of ${shots.length}`}>
                <img src={url} alt={`Receipt photo ${i + 1}`}
                  className="h-12 w-12 rounded border border-zinc-700 object-cover hover:border-[#ea580c] transition" />
              </a>
            ))}
          </div>
        ) : null}
        {/* ─── Correcting one that is already recorded ─────────────────────
            Eric, 2026-12-09: *"the reciept 11780 in micheals job is a credit
            we need a way to make sure this is added correctly"*. The reader
            has told a return from a purchase since the 8th, but a receipt
            already in the job had only a bin beside it — and deleting a
            supplier's receipt to retype it loses the photograph, the invoice
            number and who paid. So it is corrected in place, and the job's
            figures move with it. */}
        {fixing && (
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
              <input className={INPUT} placeholder="Receipt / invoice no."
                value={fix.invoiceNumber} onChange={(e) => setFix((f) => ({ ...f, invoiceNumber: e.target.value }))} />
            </div>
            <div className="flex items-center justify-end gap-2">
              <button onClick={() => setFixing(false)}
                className="px-3 py-2 rounded-lg bg-zinc-800 text-zinc-300 text-xs font-semibold">
                Cancel
              </button>
              <button onClick={saveFix}
                className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold">
                Save correction
              </button>
            </div>
          </div>
        )}
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <span className="text-sm text-white">{money(p.totalCost)}</span>
        <button onClick={() => (fixing ? setFixing(false) : beginFix())}
          title="Correct this receipt"
          className="p-2 rounded-lg bg-zinc-800 hover:bg-[#ea580c]/30 text-zinc-400 hover:text-orange-300">
          <Pencil className="w-4 h-4" />
        </button>
        <button onClick={remove}
          title="Remove"
          className="p-2 rounded-lg bg-zinc-800 hover:bg-red-600/30 text-zinc-400 hover:text-red-300">
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
