/**
 * A supplier replied with a PDF, and the RFQ table wants line items.
 *
 * Eric, 2026-12-08, asked whether the vendor-quote reader should feed the RFQ
 * comparison: *"yes"*.
 *
 * WHAT WAS WRONG WITH THE COMPARISON BEFORE
 *
 * A reply was four fields typed by hand — supplier, amount, lead time, notes.
 * So the table could say which supplier was cheapest overall and nothing about
 * WHERE the difference was, which is the question somebody actually has when
 * two quotes land four percent apart. It is also the question that decides
 * whether the cheap one is cheap or just missing a line.
 *
 * WHY THIS BUILDS NO STORAGE OF ITS OWN
 *
 * It uploads through `POST /quotes/:id/attachments` with the RFQ's id, and
 * reads through the route that already reads a quote's attachment. Both were
 * built for the quote editor and neither cares what kind of record the id names
 * — `QuoteAttachmentsPanel`'s own prop is documented as "the quote (or work
 * request) these belong to". So the file lands in the same private bucket with
 * the same administrator guard, the same byte-sniffing and the same signed
 * URLs, and this component is a form.
 *
 * The one thing to know when reading the store: an RFQ's reply document is
 * filed under `quote-attachment:<rfqId>:*`. The prefix says "quote" and the id
 * is an RFQ's. That is the cost of reusing the path rather than building a
 * second one, and it is cheaper than two attachment stores that drift.
 *
 * NO MATCHING HERE, AND THAT IS THE DIFFERENCE FROM THE QUOTE EDITOR
 *
 * In the editor the reader matches their lines to materials we already have, so
 * a person can take a cost onto one. An RFQ has nothing to match against: we
 * want their lines AS READ, to set beside another supplier's. So this sends an
 * empty materials list and keeps every line the reader returns.
 */
import { useRef, useState } from 'react';
import { FileSearch, Loader2, Upload, AlertTriangle, Info } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { authedHeaders } from '../../utils/authHeaders';
import { API_BASE_URL } from '../../lib/apiConfig';

const SERVER = `${API_BASE_URL}/make-server-3eae23a6`;

/** One line off their document, in the shape the RFQ reply stores. */
export interface RfqQuoteLine {
  description: string;
  sku?: string;
  unit?: string;
  quantity?: number | null;
  unitCost?: number | null;
}

export interface DocumentReading {
  vendor: string;
  quoteNumber: string | null;
  validUntil: string | null;
  statedTotal: number | null;
  lines: RfqQuoteLine[];
  notes: string[];
}

/** Matches the server's cap and the quote panel's. */
const MAX_FILE_SIZE = 50 * 1024 * 1024;

export function RfqQuoteFromDocument({
  rfqId,
  onRead,
}: {
  rfqId: string;
  /** Hands the reading to the reply form, which fills itself in from it. */
  onRead: (reading: DocumentReading) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handle = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setError(null);

    if (file.size > MAX_FILE_SIZE) {
      setError(`That file is ${(file.size / 1024 / 1024).toFixed(0)}MB, and the limit is 50MB.`);
      return;
    }

    try {
      /* ── 1. store it, through the route that already does ─────────────── */

      setBusy('Uploading their quote…');
      const { data } = await supabase.auth.getSession();
      const token = data?.session?.access_token;
      if (!token) throw new Error('Your session has expired. Sign in again.');

      const body = new FormData();
      body.append('file', file);
      body.append('caption', 'Supplier reply to this RFQ');

      /* No Content-Type: the browser must set the multipart boundary itself. */
      const up = await fetch(`${SERVER}/quotes/${encodeURIComponent(rfqId)}/attachments`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body,
      });
      const upJson = await up.json().catch(() => null);
      if (!up.ok || !upJson?.success || !upJson.attachment?.id) {
        throw new Error(upJson?.error || `The file could not be stored (HTTP ${up.status}).`);
      }

      /* ── 2. read it, with nothing to match against ────────────────────── */

      setBusy('Reading the prices…');
      const read = await fetch(
        `${SERVER}/quotes/${encodeURIComponent(rfqId)}/attachments/${encodeURIComponent(upJson.attachment.id)}/read-vendor-quote`,
        {
          method: 'POST',
          headers: await authedHeaders(),
          /*
           * Empty on purpose — see the header. With no materials every line
           * comes back unmatched, which is the raw reading this form wants.
           */
          body: JSON.stringify({ materials: [] }),
        },
      );
      const readJson = await read.json().catch(() => null);
      if (!read.ok || !readJson?.success) {
        throw new Error(readJson?.error || `That could not be read (HTTP ${read.status}).`);
      }

      const proposals: any[] = Array.isArray(readJson.proposals) ? readJson.proposals : [];
      const lines: RfqQuoteLine[] = proposals.map((p) => ({
        description: String(p.theirDescription || ''),
        ...(p.sku ? { sku: String(p.sku) } : {}),
        ...(p.unit ? { unit: String(p.unit) } : {}),
        quantity: p.quantity ?? null,
        unitCost: p.proposedUnitCost ?? null,
      })).filter((l) => l.description);

      onRead({
        vendor: String(readJson.reading?.vendor || ''),
        quoteNumber: readJson.reading?.quoteNumber ?? null,
        validUntil: readJson.reading?.validUntil ?? null,
        statedTotal: readJson.reading?.statedTotal ?? null,
        lines,
        notes: Array.isArray(readJson.reading?.notes) ? readJson.reading.notes : [],
      });
    } catch (err: any) {
      setError(err?.message || 'That could not be read. Enter the figure by hand.');
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="rounded-lg border border-blue-700/40 bg-blue-950/10 p-3 space-y-2">
      <div className="flex items-start gap-2">
        <FileSearch className="mt-0.5 h-4 w-4 shrink-0 text-blue-400" />
        <div className="min-w-0">
          <p className="text-xs font-semibold text-white">Attach their quote instead of typing it</p>
          <p className="mt-0.5 text-[11px] text-zinc-400">
            A PDF, or a photo of one. The assistant reads their total and their line items,
            and fills this form in for you to check.
          </p>
        </div>
      </div>

      {error && (
        <p className="flex items-start gap-1.5 text-[11px] text-red-300">
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
          {error}
        </p>
      )}

      <input
        ref={fileRef}
        type="file"
        /* `.pdf` beside the MIME type for the Android pickers that match on
           extension — the same reason the quote panel lists both. */
        accept="image/*,application/pdf,.pdf"
        className="hidden"
        onChange={(e) => void handle(e.target.files)}
      />
      <button
        type="button"
        onClick={() => fileRef.current?.click()}
        disabled={!!busy}
        className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
        {busy || 'Choose their quote'}
      </button>
    </div>
  );
}

/**
 * What was read, shown so somebody can see it before saving.
 *
 * Separate from the reader above because the reply form owns the fields it
 * filled in: the person may correct the total or drop a line, and the form is
 * where that happens. This only reports.
 */
export function RfqReadingSummary({ reading }: { reading: DocumentReading }) {
  return (
    <div className="rounded-lg border border-zinc-700 bg-black/30 p-3 space-y-2">
      <p className="text-xs text-zinc-300">
        Read from their document
        {reading.vendor ? <span className="text-white font-semibold"> · {reading.vendor}</span> : null}
        {reading.quoteNumber ? <span className="text-zinc-500"> · {reading.quoteNumber}</span> : null}
        {reading.validUntil ? <span className="text-zinc-500"> · good until {reading.validUntil}</span> : null}
      </p>

      {!!reading.notes.length && (
        <ul className="space-y-1">
          {reading.notes.map((n, i) => (
            <li key={i} className="flex items-start gap-1.5 text-[11px] text-amber-300">
              <Info className="mt-0.5 h-3 w-3 shrink-0" />
              <span>{n}</span>
            </li>
          ))}
        </ul>
      )}

      {reading.lines.length ? (
        <div className="max-h-40 overflow-y-auto">
          <ul className="space-y-0.5">
            {reading.lines.map((l, i) => (
              <li key={i} className="flex items-baseline justify-between gap-3 text-[11px]">
                <span className="truncate text-zinc-400">
                  {l.description}
                  {l.quantity ? ` · ${l.quantity}${l.unit ? ` ${l.unit}` : ''}` : ''}
                </span>
                <span className="shrink-0 text-zinc-200">
                  {l.unitCost != null ? `$${l.unitCost.toFixed(2)}` : '—'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-[11px] text-amber-300">
          No priced lines could be read. The total above is still worth checking against
          their document.
        </p>
      )}
    </div>
  );
}
