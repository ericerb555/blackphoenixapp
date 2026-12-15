/**
 * Photos and videos on a quote.
 *
 * WHY THIS EXISTS
 *
 * Eric asked why a new quote started from the Command Center could not take a
 * picture or a video. It could not because nothing in the quote flow accepted a
 * file at all — `StartQuoteModal` was text fields only and the editor's single
 * upload icon pushes materials to the Materials Hub.
 *
 * One panel, used in both places, because they are the same job at two moments:
 * attaching what you photographed while standing in front of the work, and
 * looking at it again while you argue about the price.
 *
 * ATTACHED BEFORE THE QUOTE IS SAVED
 *
 * The panel keys off an id the caller already holds, and uploads immediately
 * rather than holding files in memory until a save. A photo taken on a phone at
 * a job site should be off that phone and on the record before anything else can
 * go wrong, and a form that loses its attachments when the estimator call fails
 * is a form people stop trusting with them.
 *
 * NOTHING HERE IS PUBLIC
 *
 * The bucket is private; every URL is signed and expires. The panel re-signs by
 * refetching, so a tab left open overnight shows its photos again on reload.
 * Attachments are staff-only and do not travel to the customer's copy of the
 * quote — see `quoteAttachments.ts`.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Loader2, Trash2, Video as VideoIcon, Image as ImageIcon, AlertCircle, FileText, FileSearch } from 'lucide-react';
import { toast } from 'sonner';
import { authedHeaders } from '../../utils/authHeaders';
import { supabase } from '../../lib/supabase';
import { API_BASE_URL } from '../../lib/apiConfig';
/* Reading a supplier's prices off an attachment. Only rendered when the caller
   passes the quote's materials — see `materials` on the props below. */
import { VendorQuotePrices, type AcceptedCost } from './VendorQuotePrices';

const SERVER = `${API_BASE_URL}/make-server-3eae23a6`;

export interface QuoteAttachment {
  id: string;
  kind: 'image' | 'video' | 'document';
  name: string;
  caption: string;
  mimeType: string;
  size: number;
  visibleToCustomer: boolean;
  uploadedAt: string;
  uploadedBy: string;
  /** Signed and expiring. Null when it could not be signed. */
  url: string | null;
}

/**
 * What the file picker offers.
 *
 * `image/*,video/*` rather than an extension list, because on a phone this is
 * what makes the camera itself one of the options — which is the entire point
 * of putting the control on the quote form.
 *
 * PDF ADDED 2026-12-08, with `.pdf` beside the MIME type on purpose: some
 * Android file pickers match on extension and offer nothing for a bare
 * `application/pdf`, so a plan would be greyed out in the chooser. Both costs
 * nothing and fails in neither direction.
 *
 * The device re-encode below leaves it alone — `toUploadableImage` returns any
 * non-image untouched, which matters more than it looks: re-encoding a PDF
 * through a canvas would upload a picture of its first page, or nothing.
 */
/**
 * TWO PICKERS, BECAUSE AN IPHONE DOES NOT OFFER ONE CHOOSER.
 *
 * Eric, 2026-12-14, asked where his materials quote went: *"i uploaded it from
 * the quote editor on my iphone, pdf"*. The server never saw a POST — only the
 * GET that listed the attachments — so the file was never handed to `upload`
 * at all. Nothing failed; nothing was ever chosen.
 *
 * That is what one mixed `accept` does on iOS. `image/*,video/*,application/pdf`
 * makes Safari show its media action sheet — Photo Library, Take Photo or
 * Video, Choose File — and a PDF saved from an email lives in **Files**, which
 * is only behind the third option. Tap the obvious one and the chooser has
 * nothing to show you, because a PDF is not in the photo library. You come away
 * believing you attached it.
 *
 * So the document picker is its own control with `application/pdf` alone, which
 * opens the Files browser directly with no sheet in between. The extension is
 * kept beside the MIME type for the Android pickers that match on it, which is
 * why the single `ACCEPT` this replaced carried both.
 */
const ACCEPT_MEDIA = 'image/*,video/*';
const ACCEPT_DOC = 'application/pdf,.pdf';

/** Matches the server's cap, so an oversized file is refused before the upload. */
const MAX_FILE_SIZE = 50 * 1024 * 1024;

function humanSize(bytes: number): string {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** The longest edge a stored job photo needs. A 4K screen is 3840 across. */
const MAX_EDGE = 2560;

/**
 * Re-encode a photo to JPEG on the device before it is uploaded.
 *
 * WHY, AND IT IS NOT PRIMARILY ABOUT SIZE
 *
 * Every iPhone since 2017 writes **HEIC**. Safari can display it; Chrome,
 * Firefox and Edge cannot. So a HEIC accepted and stored unchanged would attach
 * fine from Eric's phone and then show as a broken thumbnail on the desktop
 * where the quote actually gets priced — attached, and useless.
 *
 * The conversion has to happen on the device that took the photo, because that
 * is the only machine guaranteed to have a HEIC decoder: iOS Safari will draw
 * it into a canvas happily. An edge function cannot — there is no `sharp` in
 * Deno Deploy — and a desktop browser cannot decode it to convert it either.
 *
 * The size win comes along for free and is worth having on its own: a 12MP
 * phone photo is 3-5MB of HEIC or 8MB of JPEG, and these are uploaded over
 * whatever signal a job site has. Capped at 2560px and quality 0.9 a job photo
 * lands around 600KB and loses nothing anybody looks at it for.
 *
 * WHAT IT DOES NOT TOUCH
 *
 * Video, which cannot be re-encoded in a canvas and is left exactly as filmed.
 * And anything it fails on: if the browser cannot decode the file, the ORIGINAL
 * bytes are uploaded unchanged and the server's sniffer gets the final say.
 * A conversion that cannot happen must never become a refusal — that is the
 * bug this panel already had once.
 */
async function toUploadableImage(file: File): Promise<File> {
  if (!file.type.startsWith('image/') && !/\.(heic|heif)$/i.test(file.name)) return file;

  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      // A decode that never settles would hang the upload queue behind it.
      const timer = setTimeout(() => reject(new Error('decode timed out')), 20000);
      el.onload = () => { clearTimeout(timer); resolve(el); };
      el.onerror = () => { clearTimeout(timer); reject(new Error('cannot decode')); };
      el.src = url;
    });

    const scale = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, w, h);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.9),
    );
    if (!blob || blob.size === 0) return file;

    // Already a modest JPEG and no resize needed? Keep the original rather than
    // re-encoding it a second time and losing a generation for nothing.
    if (scale === 1 && file.type === 'image/jpeg' && blob.size >= file.size) return file;

    const base = file.name.replace(/\.[^.]+$/, '') || 'photo';
    return new File([blob], `${base}.jpg`, { type: 'image/jpeg', lastModified: file.lastModified });
  } catch {
    // Upload what we were given. The server decides from the bytes.
    return file;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function QuoteAttachmentsPanel({
  quoteId,
  title = 'Photos & Video',
  hint = 'Site photos, measurements, a walkthrough clip. Staff only — these are not sent to the customer.',
  className = '',
  onCountChange,
  materials,
  onApplyCosts,
  onBeforeRead,
}: {
  /** The quote (or work request) these belong to. Required and stable. */
  quoteId: string;
  title?: string;
  hint?: string;
  className?: string;
  /**
   * Photos and video counted separately, because a caller that asks "do we have
   * what we need" treats them differently — the intake guide stops chasing
   * photos once there are some, and keeps suggesting a walkthrough video on a
   * big job regardless. A single total could not answer either question.
   */
  onCountChange?: (counts: { photos: number; videos: number; documents: number; total: number }) => void;
  /**
   * The quote's materials, as the caller currently holds them.
   *
   * PRESENT ONLY FROM THE QUOTE EDITOR, and that is the gate on the whole
   * vendor-pricing feature: without a materials list there is nothing to price
   * against, so `StartQuoteModal` — which mounts this panel before a quote has
   * any lines — never offers the button at all, rather than offering one that
   * can only explain why it cannot work.
   */
  materials?: Array<{
    id?: string;
    name?: string;
    description?: string;
    unit?: string;
    quantity?: number;
    unitCost?: number;
    unitPrice?: number;
    supplier?: string;
  }>;
  /**
   * Applies accepted vendor costs to the caller's own quote state.
   *
   * The panel does NOT write the quote. The editor owns the materials and saves
   * them through the route it always has; a second writer of a quote's line
   * items is how a quote ends up with two subtotals.
   */
  onApplyCosts?: (accepted: AcceptedCost[]) => void;
  /**
   * Called the moment a document is about to be read, so the caller can put
   * itself in a state where the answer can be applied.
   *
   * The quote editor turns EDIT MODE ON here. Reading is only useful if the
   * lines can land somewhere, and Eric, 2026-12-15, having attached a supplier
   * quote and seen nothing happen: *"why havent you fixed it and brought the
   * line items into the materials quote section?"*. An invisible precondition
   * — "this only works while you are editing" — is indistinguishable from a
   * feature that does not work. So the panel asks the editor to open rather
   * than telling the person to.
   */
  onBeforeRead?: () => void;
}) {
  const [items, setItems] = useState<QuoteAttachment[]>([]);
  /** Which attachment is open for pricing, if any. One at a time. */
  const [pricingFrom, setPricingFrom] = useState<string | null>(null);

  /**
   * What the CUSTOMER already sent, on the work request behind this quote.
   *
   * Borrowed, never copied: the work request owns these files and the quote
   * shows a view of them. Copying would make a second set of bytes that can
   * drift and two answers to "which plan did they send".
   *
   * Empty is the normal case — a quote started from the Command Center has no
   * work request behind it — so this renders nothing at all rather than an
   * empty heading.
   */
  const [fromRequest, setFromRequest] = useState<{ photos: string[]; videos: string[]; blueprints: string[] }>(
    { photos: [], videos: [], blueprints: [] },
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  /* The document picker's own input — see `ACCEPT_DOC` for why it is separate
     from the media one rather than a second type on the same `accept`. */
  const docRef = useRef<HTMLInputElement>(null);

  const base = `${SERVER}/quotes/${encodeURIComponent(quoteId)}/attachments`;

  /*
   * SOMEWHERE FOR THE LINES TO GO IS THE ONLY REQUIREMENT.
   *
   * It used to also require that the quote ALREADY HAD MATERIALS, because all
   * the reader could do was reprice them. That hid the button on exactly the
   * quote that needs it most — Eric, 2026-12-13, on a gate job: *"why didnt
   * the scan read the materials and add the into the correct location in the
   * materials section with each line item?"*. The reader has always returned
   * unmatched lines (`buildProposals` returns every line unmatched when there
   * is nothing to match), and now they can be added, so an empty materials
   * list is the start of the job rather than a reason to hide the control.
   */
  const canPrice = !!onApplyCosts;

  const load = useCallback(async () => {
    if (!quoteId) return;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(base, { headers: await authedHeaders() });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        throw new Error(body?.error || `HTTP ${res.status}`);
      }
      setItems(Array.isArray(body.attachments) ? body.attachments : []);
    } catch (err: any) {
      // Shown in the panel rather than as a toast. A toast about something you
      // cannot see any more is not an explanation for an empty grid.
      setLoadError(err?.message || 'Could not load the attachments.');
    } finally {
      setLoading(false);
    }
  }, [base, quoteId]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!quoteId) return;
    let dropped = false;
    (async () => {
      try {
        const res = await fetch(`${SERVER}/quotes/${encodeURIComponent(quoteId)}/request-media`, {
          headers: await authedHeaders(),
        });
        const body = await res.json().catch(() => ({}));
        if (dropped || !body?.success) return;
        setFromRequest({
          photos: Array.isArray(body.photos) ? body.photos : [],
          videos: Array.isArray(body.videos) ? body.videos : [],
          blueprints: Array.isArray(body.blueprints) ? body.blueprints : [],
        });
      } catch {
        /* Context on somebody else's screen. Failing to load the customer's
           plans must not break the quote, so it stays empty and silent. */
      }
    })();
    return () => { dropped = true; };
  }, [quoteId]);

  useEffect(() => {
    onCountChange?.({
      photos: items.filter((a) => a.kind === 'image').length,
      videos: items.filter((a) => a.kind === 'video').length,
      /* Additive: a caller that only reads photos and videos keeps working. */
      documents: items.filter((a) => a.kind === 'document').length,
      total: items.length,
    });
  }, [items, onCountChange]);

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    const chosen = Array.from(files);

    setBusy(true);
    setProgress({ done: 0, total: chosen.length });
    const added: QuoteAttachment[] = [];
    const failures: string[] = [];

    // Sequential, not parallel. These are phone photos and video over whatever
    // connection a job site has, and firing six large uploads at once is how all
    // six fail.
    for (let i = 0; i < chosen.length; i++) {
      const picked = chosen[i];
      setProgress({ done: i, total: chosen.length });

      // HEIC becomes JPEG here, and a 12MP photo gets smaller, BEFORE the size
      // check — so a phone photo over the limit is shrunk rather than refused.
      const file = await toUploadableImage(picked);

      if (file.size > MAX_FILE_SIZE) {
        failures.push(`${file.name} is ${(file.size / 1024 / 1024).toFixed(0)}MB (limit 50MB)`);
        continue;
      }

      try {
        const { data } = await supabase.auth.getSession();
        const token = data?.session?.access_token;
        if (!token) {
          failures.push('your session has expired — sign in again');
          break;
        }

        const body = new FormData();
        body.append('file', file);

        // No Content-Type header: the browser must set the multipart boundary
        // itself, and naming a type here corrupts the body.
        const res = await fetch(base, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body,
        });
        const json = await res.json().catch(() => null);
        if (res.ok && json?.success && json.attachment) {
          added.push(json.attachment);
        } else {
          failures.push(json?.error || `${file.name}: HTTP ${res.status}`);
        }
      } catch (err: any) {
        failures.push(err?.message || `${file.name} could not be uploaded`);
      }
    }

    setBusy(false);
    setProgress(null);
    if (fileRef.current) fileRef.current.value = '';

    if (added.length) {
      setItems((prev) => [...prev, ...added]);
      toast.success(`${added.length} file${added.length === 1 ? '' : 's'} attached to this quote.`);

      /*
       * A DOCUMENT IS READ AS SOON AS IT IS ATTACHED.
       *
       * Eric attached a supply house's quote and expected its lines to arrive
       * in the materials. Attaching, then finding a Read button, then pressing
       * Read again inside it, is three acts for one intention — and the first
       * two are invisible until you know they exist. A PDF on a quote is
       * almost never anything but a price list, so attaching one starts the
       * read and the review opens with the lines in it. Nothing is applied by
       * this: every row still arrives to be ticked.
       */
      const doc = added.find((a) => a.kind === 'document');
      if (doc && canPrice) {
        onBeforeRead?.();
        setPricingFrom(doc.id);
      }
    }
    if (failures.length) {
      toast.error(
        `${failures.length} could not be attached`,
        { description: failures.slice(0, 3).join(' · ') },
      );
    }
  };

  const saveCaption = async (id: string, caption: string) => {
    try {
      const res = await fetch(`${base}/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: await authedHeaders(),
        body: JSON.stringify({ caption }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch {
      // The caption is already on screen and already in local state; a failed
      // save is worth saying once and not worth reverting what they typed.
      toast.error('That caption was not saved. Try again.');
    }
  };

  const remove = async (id: string) => {
    setConfirmingDelete(null);
    try {
      const res = await fetch(`${base}/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: await authedHeaders(),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) throw new Error(body?.error || `HTTP ${res.status}`);
      setItems((prev) => prev.filter((a) => a.id !== id));
      toast.success('Removed.');
    } catch (err: any) {
      toast.error(err?.message || 'Could not remove that file.');
    }
  };

  return (
    <div className={`rounded-xl border border-[#2A2A2A] bg-black/40 p-4 ${className}`}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 className="flex items-center gap-2 text-sm font-bold text-white">
            <Camera className="h-4 w-4 text-orange-400" />
            {title}
            {items.length > 0 && (
              <span className="rounded-full bg-orange-500/15 px-2 py-0.5 text-xs font-semibold text-orange-300">
                {items.length}
              </span>
            )}
          </h4>
          <p className="mt-1 max-w-xl text-xs text-gray-400">{hint}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={busy || !quoteId}
            // min-h-11: pressed outdoors, often with gloves on. Apple's 44pt
            // minimum is a floor here rather than a default.
            className="flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold text-white transition-opacity disabled:opacity-40"
            style={{ background: 'linear-gradient(135deg,#7c3aed,#ea580c)' }}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
            {busy && progress
              ? `Uploading ${progress.done + 1} of ${progress.total}…`
              : 'Add photos or video'}
          </button>

          {/* Its own button, and its own picker — see `ACCEPT_DOC`. On a phone
              this is the one that reaches a supplier's PDF. */}
          <button
            type="button"
            onClick={() => docRef.current?.click()}
            disabled={busy || !quoteId}
            className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-blue-500/50 px-4 py-2 text-sm font-semibold text-blue-100 transition-colors hover:bg-blue-500/10 disabled:opacity-40"
          >
            <FileText className="h-4 w-4" />
            Add a PDF
          </button>
        </div>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept={ACCEPT_MEDIA}
        multiple
        className="hidden"
        onChange={(e) => void upload(e.target.files)}
      />

      <input
        ref={docRef}
        type="file"
        accept={ACCEPT_DOC}
        multiple
        className="hidden"
        onChange={(e) => void upload(e.target.files)}
      />

      {loading && (
        <div className="flex items-center gap-2 py-6 text-sm text-gray-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading attachments…
        </div>
      )}

      {!loading && loadError && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-semibold">Attachments could not be loaded.</p>
            <p className="mt-0.5 text-amber-200/80">{loadError}</p>
            <button
              type="button"
              onClick={() => void load()}
              className="mt-2 rounded-lg border border-amber-500/50 px-2.5 py-1 font-semibold text-amber-100 hover:bg-amber-500/20"
            >
              Try again
            </button>
          </div>
        </div>
      )}

      {!loading && !loadError && items.length === 0 && (
        <p className="py-4 text-xs text-gray-500">
          Nothing attached yet. On a phone that button opens the camera; a supplier&apos;s quote
          can be a PDF or a photograph of one, and it can be read into the materials.
        </p>
      )}


      {(fromRequest.blueprints.length > 0
        || fromRequest.photos.length > 0
        || fromRequest.videos.length > 0) && (
        /*
         * WHAT THE CUSTOMER SENT, kept visually separate from what staff
         * attached, because they are different things with different
         * authority: these arrived with the request and are not ours to
         * delete from here. No remove button, deliberately — the work request
         * owns them.
         */
        <div className="mb-4 rounded-lg border border-blue-500/25 bg-blue-500/5 p-3">
          <h5 className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-blue-300">
            <FileText className="h-3.5 w-3.5" />
            Sent with the customer&rsquo;s request
          </h5>
          <div className="flex flex-wrap gap-2">
            {fromRequest.blueprints.map((url, i) => (
              <a
                key={`bp-${i}`}
                href={url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md border border-blue-500/30 bg-black/40 px-2.5 py-1.5 text-xs font-medium text-blue-200 transition hover:bg-blue-500/10 hover:text-white"
              >
                <FileText className="h-3.5 w-3.5" />
                Plan {fromRequest.blueprints.length > 1 ? i + 1 : ''}
              </a>
            ))}
            {fromRequest.photos.map((url, i) => (
              <a
                key={`ph-${i}`}
                href={url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md border border-blue-500/30 bg-black/40 px-2.5 py-1.5 text-xs font-medium text-blue-200 transition hover:bg-blue-500/10 hover:text-white"
              >
                <ImageIcon className="h-3.5 w-3.5" />
                Photo {fromRequest.photos.length > 1 ? i + 1 : ''}
              </a>
            ))}
            {fromRequest.videos.map((url, i) => (
              <a
                key={`vd-${i}`}
                href={url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md border border-blue-500/30 bg-black/40 px-2.5 py-1.5 text-xs font-medium text-blue-200 transition hover:bg-blue-500/10 hover:text-white"
              >
                <VideoIcon className="h-3.5 w-3.5" />
                Video {fromRequest.videos.length > 1 ? i + 1 : ''}
              </a>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-blue-300/70">
            These came in with the work request. Links expire &mdash; reload to open them again.
          </p>
        </div>
      )}

      {items.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {items.map((a) => (
            <div key={a.id} className="overflow-hidden rounded-lg border border-[#2A2A2A] bg-[#050505]">
              <div className="relative aspect-video bg-black">
                {a.url && a.kind === 'image' && (
                  <img src={a.url} alt={a.caption || a.name} className="h-full w-full object-cover" loading="lazy" />
                )}
                {a.url && a.kind === 'video' && (
                  // `preload="metadata"`: a poster frame without pulling the
                  // whole clip down for every quote anybody opens.
                  <video src={a.url} controls preload="metadata" className="h-full w-full object-cover" />
                )}
                {a.url && a.kind === 'document' && (
                  /*
                   * A LINK, NOT AN EMBED. A plan is read at full size on a
                   * desktop or pinched on a phone, and an <iframe> of a PDF in
                   * a 160px tile is unreadable on both while costing the whole
                   * file on every quote anybody opens.
                   *
                   * `rel="noreferrer"` because the href is a signed storage
                   * URL: without it the token travels in the Referer header to
                   * wherever the PDF viewer sends it.
                   */
                  <a
                    href={a.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex h-full w-full flex-col items-center justify-center gap-2 text-gray-300 transition hover:bg-white/5 hover:text-white"
                  >
                    <FileText className="h-7 w-7 text-[#ea580c]" />
                    <span className="px-2 text-center text-[11px] font-medium">Open plan</span>
                  </a>
                )}
                {!a.url && (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-gray-500">
                    {a.kind === 'video'
                      ? <VideoIcon className="h-5 w-5" />
                      : a.kind === 'document'
                        ? <FileText className="h-5 w-5" />
                        : <ImageIcon className="h-5 w-5" />}
                    <span className="px-2 text-center text-[10px]">Link expired — reload to view</span>
                  </div>
                )}

                {confirmingDelete === a.id ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/85 p-2 text-center">
                    <p className="text-xs font-semibold text-white">Remove this file?</p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => void remove(a.id)}
                        className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-500"
                      >
                        Remove
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingDelete(null)}
                        className="rounded-lg border border-[#2A2A2A] px-2.5 py-1 text-xs font-semibold text-gray-300 hover:bg-[#1A1A1A]"
                      >
                        Keep
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    // Two presses to delete. One press on a small target next to
                    // a photograph somebody drove out to take is not enough.
                    onClick={() => setConfirmingDelete(a.id)}
                    title="Remove this file"
                    className="absolute right-1.5 top-1.5 rounded-lg bg-black/70 p-1.5 text-gray-300 transition-colors hover:bg-red-600 hover:text-white"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="p-2">
                <input
                  defaultValue={a.caption}
                  placeholder="Add a note…"
                  // Saved on blur rather than per keystroke: one request when
                  // they are finished, instead of one per letter.
                  onBlur={(e) => {
                    const next = e.target.value;
                    if (next !== a.caption) {
                      setItems((prev) => prev.map((x) => (x.id === a.id ? { ...x, caption: next } : x)));
                      void saveCaption(a.id, next);
                    }
                  }}
                  className="w-full rounded border border-transparent bg-transparent px-1 py-1 text-xs text-white placeholder-gray-600 hover:border-[#2A2A2A] focus:border-orange-500/50 focus:outline-none"
                />
                <p className="truncate px-1 text-[10px] text-gray-500" title={a.name}>
                  {a.name}
                  {a.size ? ` · ${humanSize(a.size)}` : ''}
                </p>

                {/*
                  * Offered on documents and photographs, never on video, and
                  * only when there is somewhere for the lines to go.
                  * A PDF is the usual case and a photograph of one is the
                  * other — Eric: "yes pdf sometime photos of them".
                  */}
                {canPrice && a.kind !== 'video' && (
                  <button
                    type="button"
                    onClick={() => {
                      if (pricingFrom === a.id) { setPricingFrom(null); return; }
                      /* The editor opens itself — see `onBeforeRead`. */
                      onBeforeRead?.();
                      setPricingFrom(a.id);
                    }}
                    className="mt-1 flex w-full items-center justify-center gap-1 rounded-md border border-blue-500/40 px-2 py-1 text-[10px] font-semibold text-blue-200 transition hover:bg-blue-500/10 hover:text-white"
                  >
                    <FileSearch className="h-3 w-3" />
                    {pricingFrom === a.id ? 'Hide' : 'Read into materials'}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/*
        * BELOW THE GRID, NOT INSIDE A TILE.
        *
        * The review is a table of three money columns per row and it has to be
        * readable on a phone. In a 160px tile it would be unusable, and in a
        * modal it would hide the materials list the person is about to change.
        */}
      {canPrice && pricingFrom && (() => {
        const chosen = items.find((a) => a.id === pricingFrom);
        if (!chosen) return null;
        return (
          <VendorQuotePrices
            /* Keyed on the attachment: picking a different document starts a
               fresh reading rather than showing the last one's proposals. */
            key={chosen.id}
            quoteId={quoteId}
            attachmentId={chosen.id}
            attachmentName={chosen.name}
            materials={materials || []}
            onApply={(accepted) => onApplyCosts?.(accepted)}
            onClose={() => setPricingFrom(null)}
          />
        );
      })()}
    </div>
  );
}

export default QuoteAttachmentsPanel;
