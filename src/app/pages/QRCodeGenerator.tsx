/**
 * QRCodeGenerator — Branded QR codes for trucks, cards, flyers, yard signs.
 *
 * "Branded" was not true until 2026-11-17. This file imported the company
 * logo, drew it 28px high as decoration *beside* the preview, and emitted
 * plain black-and-white codes — the branding was in this header and nowhere in
 * the output. The mark now goes in the middle of the code, through
 * `lib/brandedQr`, which is also what the junk pricing links use. Why that is
 * safe, and the three rules that keep it safe, are documented there.
 */
import { useState, useEffect, useRef } from 'react';
/*
 * Both sides of a merge, kept deliberately.
 *
 * `brandedQrDataUrl` is theirs and replaces the raw `qrcode` calls outright —
 * it puts the phoenix inside the code rather than beside it, and the junk
 * pricing links use the same helper. Nothing in this file calls
 * `QRCode.toDataURL` any more, so the `qrcode` import went with it rather than
 * sitting here unused.
 *
 * Mail, MessageSquare and Loader2 are mine, for emailing the printable PNG and
 * texting the destination link.
 */
import { brandedQrDataUrl } from '../lib/brandedQr';
import { Download, Copy, Plus, Trash2, ExternalLink, Smartphone, Mail, MessageSquare, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import companyLogo from '../../imports/BPB_phoenix_full_color_logo.png';
import { publicAnonKey } from '../utils/supabase/info';
import { supabase } from '../lib/supabase';
import { API_BASE_URL } from '../lib/apiConfig';

const QR_SERVER = `${API_BASE_URL}/make-server-3eae23a6`;

/**
 * The signed-in staff member's token, not the publishable key.
 *
 * This was a module-level constant carrying `publicAnonKey`, which identifies
 * the project and nobody in particular. That was survivable only because the
 * routes it called did not exist: every save and load failed silently and the
 * codes lived in `localStorage`. Now that `/qr-codes` is real and staff-only —
 * it sends email and SMS under this company's name — the anon key would be
 * refused 403 on every call, and the page would look exactly as broken as it
 * did when the route was missing.
 *
 * A function rather than a constant because the session does not exist at
 * module load and can change while the page is open. Same shape and the same
 * reason as `RetargetingPixelSetup`'s `authHeaders`.
 */
async function qrAuthHeaders(): Promise<Record<string, string>> {
  const { data: { session } } = await supabase.auth.getSession();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${session?.access_token || publicAnonKey}`,
    apikey: publicAnonKey,
  };
}

const BASE_URL = 'https://theblackphoenixcompany.com';

const PRESET_LINKS = [
  { id: 'store',    label: '🛍️ Main Store',          url: `${BASE_URL}/shop`,         description: 'Send people directly to your shop' },
  { id: 'local',   label: '📍 Local Offer Page',     url: `${BASE_URL}/local`,        description: '15% off opt-in for ad campaigns' },
  { id: 'loyalty', label: '🔥 Rewards Program',      url: `${BASE_URL}/loyalty`,      description: 'Let customers check/join rewards' },
  { id: 'quote',   label: '📋 Request a Quote',      url: `${BASE_URL}/get-quote`,    description: 'Service leads from flyers & signs' },
  /*
   * THE JUNK PRICER, AND WHY IT IS ITS OWN PRESET.
   *
   * Eric's saved 'Junk Removal' code pointed at
   * `…vercel.app/sign-up?next=trash-estimate` — a sign-up wall on a
   * per-deployment host. Both halves are wrong for something printed: the
   * anonymous pricer exists precisely so a stranger can get a price without
   * an account ("anyone can try the pricer", three a day per address), and a
   * build-specific vercel.app URL stops resolving when that build is gone.
   *
   * There was no preset for the pricer, which is almost certainly why the
   * link was hand-built. One click now gives the right destination on the
   * real domain.
   */
  { id: 'junk',    label: '🗑️ Junk Removal Pricer', url: `${BASE_URL}/junk-pricer`,  description: 'Instant price from photos — no account needed' },
  /*
   * STILL A PLACEHOLDER. `your-google-review-link` is not a Google place id,
   * and this URL has been sitting in the preset list ready to be printed on
   * an invoice or a thank-you card. `handleGenerate` refuses it rather than
   * producing a code that sends a happy customer to a dead page — the one
   * QR whose whole purpose is a five-star review.
   */
  { id: 'reviews', label: '⭐ Leave a Review',       url: `https://g.page/r/your-google-review-link/review`, description: 'Paste your real Google review link below first' },
  { id: 'social',  label: '📱 Follow on Social',     url: `${BASE_URL}/social`,       description: 'Grow your social following' },
];

const COLORS = [
  { fg: '#ea580c', bg: '#ffffff', label: 'Brand Orange' },
  { fg: '#000000', bg: '#ffffff', label: 'Classic Black' },
  { fg: '#ffffff', bg: '#080808', label: 'Dark Mode' },
  { fg: '#1877F2', bg: '#ffffff', label: 'Electric Blue' },
  { fg: '#10b981', bg: '#ffffff', label: 'Forest Green' },
];

interface QREntry {
  id: string;
  label: string;
  url: string;
  fgColor: string;
  bgColor: string;
  dataUrl: string;
  createdAt: string;
}

const STORAGE_KEY = 'bp_qr_codes';

/**
 * The codes deliberately deleted, by id.
 *
 * Eric: "make sure when i create a new qr code that it stays in the app qr
 * section unless i delete it so make sure i can delete if i need to."
 *
 * The first half was already fixed, and the fix is what broke the second.
 * `persistCodes` posts the WHOLE list and the load MERGES rather than
 * replaces — so anything the server still holds is kept, which is what
 * stopped new codes vanishing. But a delete whose save is refused leaves the
 * code gone here and present there, and the next load brings it straight
 * back. Worse, the self-healing push then re-sends it, so the code returns
 * and is re-saved as though it had never been deleted.
 *
 * The merge cannot tell "the server has one I have not seen" from "the
 * server has one I removed" without being told, so a deletion is recorded.
 * A tombstone is dropped as soon as the server agrees the code is gone, so
 * this list stays short and cannot resurrect an id somebody later reuses.
 */
const DELETED_KEY = 'bp_qr_deleted';

function loadSaved(): QREntry[] {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'); } catch { return []; }
}

function loadDeleted(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(DELETED_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((x) => typeof x === 'string') : [];
  } catch { return []; }
}

function rememberDeleted(ids: string[]) {
  try {
    // Bounded. A tombstone list that grows forever is a storage leak in the
    // one place that is already short of room.
    localStorage.setItem(DELETED_KEY, JSON.stringify(ids.slice(-200)));
  } catch (err) { console.error('[QRCodeGenerator] could not record the deletion:', err); }
}

function persistCodes(codes: QREntry[]) {
  /*
   * The local write is wrapped. Each of these is a 1024px PNG as a data URI —
   * roughly 80 KB — and `localStorage` gives us about 5 MB, so somewhere
   * around sixty codes `setItem` starts throwing `QuotaExceededError`. It was
   * unwrapped, and `deleteSaved` calls this outside any try, so a full store
   * turned deleting a code into an unhandled exception.
   */
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(codes));
  } catch (err) {
    console.error('[QRCodeGenerator] local cache write failed:', err);
    toast.error('This browser is out of storage for QR codes. Delete a few old ones.');
  }

  /*
   * Mirrored to the server — AND THE ANSWER IS CHECKED, which is the fix.
   *
   * This used to be `.then(fetch).catch(...)`. `fetch` does not reject on a
   * 403, a 413 or a 500 — it resolves with `ok: false` — so `.catch` only ever
   * saw a dropped connection. Every other kind of refusal was invisible.
   *
   * That is what "my QR codes do not stay" was. The whole list is posted on
   * every save, so once the payload was refused the server kept whatever it
   * had, the browser kept the new code, and the two disagreed silently. On the
   * next page load the `GET` below replaced the local list with the server's
   * shorter one and the new code was gone.
   *
   * The server also answers `{ success: true, saved: n }` after dropping any
   * entry that fails `sanitizeCodes` — an oversized image, a destination that
   * is not http(s). A 200 therefore does NOT mean everything was kept, so the
   * count is compared too.
   *
   * Still not `async`: it is called from handlers that do not await it, and the
   * local write above must stay synchronous so a slow network cannot lose the
   * code somebody just made.
   */
  qrAuthHeaders()
    .then((headers) => fetch(`${QR_SERVER}/qr-codes`, {
      method: 'POST',
      headers,
      /*
       * The deletions travel with the save. The server records them and
       * refuses any later re-add, so a deletion made here cannot be undone
       * by another device whose cache still holds the code.
       */
      body: JSON.stringify({ codes, deletedIds: loadDeleted() }),
    }))
    .then(async (res) => {
      const json = await res.json().catch(() => ({} as any));
      if (!res.ok || json?.success === false) {
        console.error('[QRCodeGenerator] server save refused:', res.status, json?.error);
        toast.error(
          res.status === 403
            ? 'Saved on this device only — your account cannot save QR codes for the company.'
            : `Saved on this device only — the server refused it (${res.status}). It will not appear on your other devices.`,
          { duration: 10000 },
        );
        return;
      }
      const kept = Number(json?.saved);
      if (Number.isFinite(kept) && kept < codes.length) {
        toast.error(
          `The server kept ${kept} of ${codes.length} codes. One or more were too large or had a destination it would not store.`,
          { duration: 12000 },
        );
      }
    })
    .catch((err) => {
      console.error('[QRCodeGenerator] server save failed:', err);
      toast.error('Saved on this device only — the server could not be reached.', { duration: 8000 });
    });
}

export default function QRCodeGenerator() {
  const [selectedPreset, setSelectedPreset] = useState(PRESET_LINKS[0]);
  const [customUrl, setCustomUrl] = useState('');
  const [customLabel, setCustomLabel] = useState('');
  const [useCustom, setUseCustom] = useState(false);
  const [fgColor, setFgColor] = useState(COLORS[0].fg);
  const [bgColor, setBgColor] = useState(COLORS[0].bg);
  const [previewUrl, setPreviewUrl] = useState('');
  const [generating, setGenerating] = useState(false);
  const [saved, setSaved] = useState<QREntry[]>(loadSaved);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  /** The code being sent, and how. Null when the dialog is closed. */
  const [sending, setSending] = useState<{ entry: QREntry; channel: 'email' | 'sms' } | null>(null);
  const [recipient, setRecipient] = useState('');
  const [busySend, setBusySend] = useState(false);

  /*
   * The server composes and sends; this only says which code and to whom.
   *
   * Deliberately not built here. The text carries the destination URL and
   * never the image — a QR code exists to get a link into a phone that
   * cannot type it, so texting somebody a picture of one asks them to scan
   * their own screen. The email carries the PNG attached for printing plus
   * the URL in readable text. Both bodies live in qrCodes.ts with tests on
   * them, including that a hostile label cannot break out of the email HTML
   * and that a non-http destination is never sent under this company name.
   */
  async function sendIt() {
    if (!sending) return;
    const to = recipient.trim();
    if (!to) { toast.error(sending.channel === 'email' ? 'Enter an email address.' : 'Enter a mobile number.'); return; }
    setBusySend(true);
    try {
      const res = await fetch(`${QR_SERVER}/qr-codes/send`, {
        method: 'POST',
        headers: await qrAuthHeaders(),
        body: JSON.stringify({ id: sending.entry.id, channel: sending.channel, to }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'It did not send.');
      toast.success(sending.channel === 'email' ? `Emailed to ${to}.` : `Link texted to ${to}.`);
      setSending(null);
      setRecipient('');
    } catch (err: any) {
      console.error('[QRCodeGenerator] send failed:', err);
      toast.error(err?.message || 'It did not send.');
    } finally {
      setBusySend(false);
    }
  }

  /**
   * Load from the server and MERGE — never replace.
   *
   * This used to do `setSaved(json.codes)` and overwrite the local cache with
   * it. That is the line that actually lost people's codes: a save refused by
   * the server (see `persistCodes`) left the new code in this browser and not
   * on the server, and then the next page load replaced the browser's list
   * with the server's shorter one. The code was visible until you reloaded,
   * which is exactly the shape of "it does not stay".
   *
   * Replacing is only correct if the server is guaranteed to be ahead, and it
   * is not. So anything held locally that the server has not got is kept and
   * pushed back up, which also repairs a browser whose earlier save failed.
   *
   * Server order wins for the codes it does have, because that is the shared
   * view; local-only entries go after it, newest first.
   */
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${QR_SERVER}/qr-codes`, { headers: await qrAuthHeaders() });
        if (!res.ok) {
          console.error('[QRCodeGenerator] server load refused:', res.status);
          return; // keep whatever this browser already has
        }
        const json = await res.json();
        if (!json?.success || !Array.isArray(json.codes)) return;

        const allServer: QREntry[] = json.codes;

        /*
         * A code this browser deleted does not come back, even though the
         * server still has it. Without this the merge below treats it as one
         * more code to keep — and then re-pushes it, re-saving something that
         * was deliberately removed.
         */
        const tombstoned = new Set(loadDeleted());
        const serverCodes = allServer.filter((c) => !tombstoned.has(String(c?.id)));
        const stillThere = allServer.filter((c) => tombstoned.has(String(c?.id))).length;

        /*
         * Tombstones the server has already honoured are dropped. Keeping them
         * forever would mean an id reused later could never appear, and the
         * list is in localStorage, which is short of room as it is.
         */
        const serverHas = new Set(allServer.map((c) => String(c?.id)));
        const stillNeeded = loadDeleted().filter((id) => serverHas.has(id));
        if (stillNeeded.length !== tombstoned.size) rememberDeleted(stillNeeded);

        const serverIds = new Set(serverCodes.map((c) => c?.id));
        const localOnly = loadSaved().filter((c) => c?.id && !serverIds.has(c.id) && !tombstoned.has(String(c?.id)));
        const merged = [...serverCodes, ...localOnly];

        setSaved(merged);
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
        } catch (err) {
          console.error('[QRCodeGenerator] local cache write failed on load:', err);
        }

        // Anything the server was missing goes back up, so a failed earlier
        // save heals itself rather than waiting to be noticed.
        /*
         * Pushed back up when the server is behind in EITHER direction: it is
         * missing something this browser has, or it is still holding something
         * this browser deleted. The second was the gap — a refused delete used
         * to sit there until somebody noticed the code had reappeared.
         */
        if (localOnly.length > 0 || stillThere > 0) {
          if (stillThere > 0) {
            console.warn(`[QRCodeGenerator] ${stillThere} deleted code(s) are still on the server — removing again.`);
          }
          if (localOnly.length > 0) {
            console.warn(`[QRCodeGenerator] ${localOnly.length} code(s) were only on this device — re-saving.`);
          }
          persistCodes(merged);
        }
      } catch (err) {
        console.error('[QRCodeGenerator] Error loading QR codes from server:', err);
      }
    })();
  }, []);

  const activeUrl = useCustom ? customUrl : selectedPreset.url;
  const activeLabel = useCustom ? (customLabel || 'Custom QR') : selectedPreset.label;

  useEffect(() => {
    if (!activeUrl) return;
    const timeout = setTimeout(() => generatePreview(), 300);
    return () => clearTimeout(timeout);
  }, [activeUrl, fgColor, bgColor]);

  async function generatePreview() {
    if (!activeUrl) return;
    try {
      const url = await brandedQrDataUrl(activeUrl, {
        width: 300, margin: 2, dark: fgColor, light: bgColor,
      });
      setPreviewUrl(url);
    } catch { /* silent */ }
  }

  /**
   * Destinations that must never be printed.
   *
   * A QR code is the one link nobody can proof-read: it goes onto a sign or
   * an invoice and is scanned months later by somebody who cannot see where
   * it points. So the two mistakes that survive that journey are refused
   * here rather than explained in a tooltip.
   */
  function unprintable(url: string): string | null {
    if (/your-google-review-link|example\.com|YOUR_|changeme/i.test(url)) {
      return 'That is still the placeholder link. Paste your real Google review URL into the custom field first.';
    }
    /*
     * A per-deployment host. It resolves today and will not after the next
     * build, and printed codes outlive builds by years.
     */
    if (/vercel\.app/i.test(url)) {
      return 'That points at a build-specific vercel.app address, which stops working after the next deploy. Use theblackphoenixcompany.com.';
    }
    return null;
  }

  async function handleGenerate() {
    if (!activeUrl) { toast.error('Enter a URL first'); return; }
    const refusal = unprintable(activeUrl);
    if (refusal) { toast.error(refusal, { duration: 10000 }); return; }
    setGenerating(true);
    try {
      /*
       * 1024, not 600. These end up printed on a yard sign or forwarded
       * through a messaging app that re-compresses them, and a code that was
       * generous on screen is mush by then.
       */
      const dataUrl = await brandedQrDataUrl(activeUrl, {
        width: 1024, margin: 3, dark: fgColor, light: bgColor,
      });
      const entry: QREntry = {
        id: `qr_${Date.now()}`,
        label: activeLabel,
        url: activeUrl,
        fgColor, bgColor, dataUrl,
        createdAt: new Date().toISOString(),
      };
      const updated = [entry, ...saved];
      setSaved(updated);
      persistCodes(updated);
      toast.success('QR code saved! Download it below.');
    } catch (e: any) {
      toast.error('Failed to generate: ' + e.message);
    }
    setGenerating(false);
  }

  function download(entry: QREntry) {
    const a = document.createElement('a');
    a.href = entry.dataUrl;
    a.download = `BP-QR-${entry.label.replace(/[^a-z0-9]/gi, '-')}.png`;
    a.click();
    toast.success('Downloaded!');
  }

  /**
   * Delete it here, and remember that it was deleted.
   *
   * The tombstone is written BEFORE the save goes out, because the save is
   * the part that can fail. Recording it afterwards on success only would
   * mean the one case that needs the record — a refused save — is the one
   * case that does not get it.
   */
  function deleteSaved(id: string) {
    const updated = saved.filter(e => e.id !== id);
    setSaved(updated);
    rememberDeleted([...loadDeleted().filter((x) => x !== id), id]);
    persistCodes(updated);
    toast.success('QR code deleted.');
  }

  function copyUrl(url: string) {
    navigator.clipboard.writeText(url);
    toast.success('URL copied!');
  }

  return (
    <div className="min-h-screen bg-[#080808] text-white p-4 sm:p-6">
      <div className="max-w-4xl mx-auto space-y-6">

        {/* Header */}
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl flex items-center justify-center text-2xl"
            style={{ background: 'rgba(234,88,12,0.12)', border: '1px solid rgba(234,88,12,0.3)' }}>
            📱
          </div>
          <div>
            <h1 className="text-2xl font-black text-white">QR Code Generator</h1>
            <p className="text-gray-400 text-sm">Branded codes for your truck, cards, flyers &amp; yard signs</p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Left — Builder */}
          <div className="space-y-4">

            {/* Preset links */}
            <div className="rounded-2xl p-5" style={{ background: '#111', border: '1px solid rgba(255,255,255,0.07)' }}>
              <p className="text-xs font-black uppercase tracking-widest text-gray-500 mb-3">Quick Links</p>
              <div className="space-y-2">
                {PRESET_LINKS.map(p => (
                  <button key={p.id}
                    onClick={() => { setSelectedPreset(p); setUseCustom(false); }}
                    className="w-full flex items-start gap-3 p-3 rounded-xl text-left transition-all"
                    style={{
                      background: !useCustom && selectedPreset.id === p.id ? 'rgba(234,88,12,0.1)' : 'rgba(255,255,255,0.02)',
                      border: `1px solid ${!useCustom && selectedPreset.id === p.id ? 'rgba(234,88,12,0.4)' : 'rgba(255,255,255,0.06)'}`,
                    }}>
                    <span className="text-base flex-shrink-0">{p.label.split(' ')[0]}</span>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white">{p.label.substring(2)}</p>
                      <p className="text-[11px] text-gray-500 truncate">{p.description}</p>
                    </div>
                  </button>
                ))}
              </div>

              {/* Custom URL toggle */}
              <div className="mt-3 pt-3" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                <button onClick={() => setUseCustom(v => !v)}
                  className="flex items-center gap-2 text-xs font-bold transition"
                  style={{ color: useCustom ? '#ea580c' : '#6b7280' }}>
                  <Plus className={`w-3.5 h-3.5 transition-transform ${useCustom ? 'rotate-45' : ''}`} />
                  {useCustom ? 'Hide custom URL' : 'Use a custom URL'}
                </button>
                {useCustom && (
                  <div className="mt-3 space-y-2">
                    <input value={customLabel} onChange={e => setCustomLabel(e.target.value)}
                      placeholder="Label (e.g. Business Card)"
                      className="w-full px-3 py-2.5 rounded-xl text-sm text-white placeholder-gray-600 focus:outline-none"
                      style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)' }} />
                    <input value={customUrl} onChange={e => setCustomUrl(e.target.value)}
                      placeholder="https://yourlink.com"
                      className="w-full px-3 py-2.5 rounded-xl text-sm text-white placeholder-gray-600 focus:outline-none"
                      style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)' }} />
                  </div>
                )}
              </div>
            </div>

            {/* Color picker */}
            <div className="rounded-2xl p-5" style={{ background: '#111', border: '1px solid rgba(255,255,255,0.07)' }}>
              <p className="text-xs font-black uppercase tracking-widest text-gray-500 mb-3">Color Style</p>
              <div className="flex gap-2 flex-wrap">
                {COLORS.map(c => (
                  <button key={c.label}
                    onClick={() => { setFgColor(c.fg); setBgColor(c.bg); }}
                    className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold transition"
                    style={{
                      background: fgColor === c.fg ? 'rgba(234,88,12,0.12)' : 'rgba(255,255,255,0.03)',
                      border: `1px solid ${fgColor === c.fg ? 'rgba(234,88,12,0.4)' : 'rgba(255,255,255,0.08)'}`,
                    }}>
                    <div className="w-4 h-4 rounded-md flex-shrink-0" style={{ background: c.fg, border: `2px solid ${c.bg === '#ffffff' ? '#e5e7eb' : '#333'}` }} />
                    <span className="text-gray-300">{c.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Generate button */}
            <button onClick={handleGenerate} disabled={generating || !activeUrl}
              className="w-full py-4 rounded-2xl font-black text-white text-base transition hover:brightness-110 active:scale-95 disabled:opacity-40 flex items-center justify-center gap-2"
              style={{ background: 'linear-gradient(135deg, #ea580c, #f97316)', boxShadow: '0 8px 32px rgba(234,88,12,0.3)' }}>
              {generating ? '⏳ Generating…' : <><Smartphone className="w-5 h-5" /> Generate &amp; Save QR Code</>}
            </button>
          </div>

          {/* Right — Preview */}
          <div className="space-y-4">
            <div className="rounded-2xl p-6 flex flex-col items-center gap-4" style={{ background: '#111', border: '1px solid rgba(255,255,255,0.07)' }}>
              <p className="text-xs font-black uppercase tracking-widest text-gray-500 self-start">Live Preview</p>

              {previewUrl ? (
                <div className="flex flex-col items-center gap-3">
                  {/* Branded frame */}
                  <div className="rounded-2xl p-4 flex flex-col items-center gap-3"
                    style={{ background: bgColor, border: '4px solid rgba(234,88,12,0.3)' }}>
                    <img src={companyLogo} style={{ height: 28, width: 'auto', objectFit: 'contain' }} />
                    <img src={previewUrl} alt="QR Code" className="rounded-xl" style={{ width: 180, height: 180 }} />
                    <p className="text-[10px] font-black tracking-widest uppercase"
                      style={{ color: fgColor === '#ffffff' ? '#ffffff' : '#080808' }}>
                      Scan Me
                    </p>
                  </div>
                  <div className="text-center">
                    <p className="text-sm font-bold text-white">{activeLabel}</p>
                    <p className="text-[11px] text-gray-600 truncate max-w-[240px]">{activeUrl}</p>
                  </div>
                </div>
              ) : (
                <div className="w-48 h-48 rounded-2xl flex items-center justify-center"
                  style={{ background: 'rgba(255,255,255,0.03)', border: '2px dashed rgba(255,255,255,0.1)' }}>
                  <p className="text-xs text-gray-600 text-center">Select a link to<br />preview your QR</p>
                </div>
              )}

              {/* Usage tips */}
              <div className="w-full rounded-xl p-3" style={{ background: 'rgba(234,88,12,0.06)', border: '1px solid rgba(234,88,12,0.15)' }}>
                <p className="text-[11px] font-black text-orange-300 mb-1">💡 Where to use this</p>
                <p className="text-[11px] text-gray-500 leading-relaxed">
                  {selectedPreset.id === 'store' && 'Truck wrap, business cards, storefront window'}
                  {selectedPreset.id === 'local' && 'Flyers in neighborhood, door hangers, mailers'}
                  {selectedPreset.id === 'loyalty' && 'Receipts, packaging inserts, business cards'}
                  {selectedPreset.id === 'quote' && 'Yard signs, job site signs, truck magnets'}
                  {selectedPreset.id === 'reviews' && 'Invoices, thank-you cards, email signatures'}
                  {selectedPreset.id === 'social' && 'Event booths, shirts, packaging'}
                  {useCustom && 'Any physical or digital marketing material'}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Saved QR codes */}
        {saved.length > 0 && (
          <div className="rounded-2xl p-5" style={{ background: '#111', border: '1px solid rgba(255,255,255,0.07)' }}>
            <p className="text-xs font-black uppercase tracking-widest text-gray-500 mb-4">Saved QR Codes ({saved.length})</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
              {saved.map(entry => (
                <div key={entry.id} className="flex flex-col items-center gap-2 p-3 rounded-xl"
                  style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)' }}>
                  <img src={entry.dataUrl} alt={entry.label} className="rounded-lg"
                    style={{ width: 80, height: 80, background: entry.bgColor }} />
                  <p className="text-xs font-bold text-white text-center leading-tight">{entry.label}</p>
                  <p className="text-[9px] text-gray-600">{new Date(entry.createdAt).toLocaleDateString()}</p>
                  <div className="flex gap-1.5">
                    <button onClick={() => download(entry)} title="Download"
                      className="p-1.5 rounded-lg transition hover:bg-white/10">
                      <Download className="w-3.5 h-3.5 text-gray-400" />
                    </button>
                    <button onClick={() => copyUrl(entry.url)} title="Copy URL"
                      className="p-1.5 rounded-lg transition hover:bg-white/10">
                      <Copy className="w-3.5 h-3.5 text-gray-400" />
                    </button>
                    <button onClick={() => setSending({ entry, channel: 'email' })} title="Email it"
                      className="p-1.5 rounded-lg transition hover:bg-white/10">
                      <Mail className="w-3.5 h-3.5 text-gray-400" />
                    </button>
                    <button onClick={() => setSending({ entry, channel: 'sms' })} title="Text the link"
                      className="p-1.5 rounded-lg transition hover:bg-white/10">
                      <MessageSquare className="w-3.5 h-3.5 text-gray-400" />
                    </button>
                    <button onClick={() => deleteSaved(entry.id)} title="Delete"
                      className="p-1.5 rounded-lg transition hover:bg-red-500/10">
                      <Trash2 className="w-3.5 h-3.5 text-gray-600 hover:text-red-400" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/*
          Send it.

          One dialog for both channels, because the only difference is what
          goes in the box and what the server does with it. The sentence under
          the field says which — a text carries the destination link, an email
          carries the printable PNG as well — because somebody choosing
          between two icons should not have to guess, and the difference is
          the whole reason Eric asked for the link rather than the picture.
        */}
        {sending && (
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4"
            style={{ background: 'rgba(0,0,0,0.7)' }}
            onClick={() => !busySend && setSending(null)}
          >
            <div
              className="w-full max-w-md rounded-2xl p-5"
              style={{ background: '#0d0d0d', border: '1px solid #2a2a2a' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-2">
                {sending.channel === 'email'
                  ? <Mail className="h-4 w-4 text-orange-500" />
                  : <MessageSquare className="h-4 w-4 text-orange-500" />}
                <p className="text-sm font-black text-white">
                  {sending.channel === 'email' ? 'Email this QR code' : 'Text this link'}
                </p>
              </div>

              <div className="mt-3 flex items-center gap-3">
                <img
                  src={sending.entry.dataUrl}
                  alt={sending.entry.label}
                  className="rounded-lg"
                  style={{ width: 56, height: 56, background: sending.entry.bgColor }}
                />
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-white">{sending.entry.label}</p>
                  <p className="truncate text-xs text-gray-500">{sending.entry.url}</p>
                </div>
              </div>

              <input
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                type={sending.channel === 'email' ? 'email' : 'tel'}
                inputMode={sending.channel === 'email' ? 'email' : 'tel'}
                placeholder={sending.channel === 'email' ? 'name@example.com' : '(603) 555-0134'}
                /* text-base, not text-sm: iOS zooms the page on a field under
                   16px and does not zoom back out. See TrashEstimatePanel. */
                className="mt-4 w-full rounded-xl p-3 text-base text-white bg-transparent"
                style={{ border: '1px solid #2a2a2a' }}
              />
              <p className="mt-2 text-xs text-gray-500">
                {sending.channel === 'email'
                  ? 'Sends the code as a PNG they can print, with the link it points to.'
                  : 'Sends the link itself — a picture of a QR code is no use on the phone reading it.'}
              </p>

              <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={() => setSending(null)}
                  disabled={busySend}
                  className="flex-1 rounded-xl py-3 text-sm font-black text-gray-300 disabled:opacity-50"
                  style={{ border: '1px solid rgba(255,255,255,0.15)' }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void sendIt()}
                  disabled={busySend || !recipient.trim()}
                  className="flex-1 rounded-xl py-3 text-sm font-black text-black disabled:opacity-50"
                  style={{ background: 'linear-gradient(135deg,#f97316,#ea580c)' }}
                >
                  {busySend
                    ? <span className="flex items-center justify-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Sending…</span>
                    : (sending.channel === 'email' ? 'Send email' : 'Send text')}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
