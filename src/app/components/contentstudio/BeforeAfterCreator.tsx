/**
 * Before & After Creator — a tool inside the Content Center, not a second one.
 *
 * Eric: "Add a new tool inside the existing Content Center… DO NOT create a
 * new Content Center, separate application, or duplicate existing features."
 *
 * So it reuses, rather than rebuilds:
 *
 *   the photographs   `/gallery/all`, the same job photo library JobPhotos
 *                     reads — including the published/private flag, because a
 *                     photo of a customer's half-stripped bathroom is a
 *                     progress note, not an advertisement
 *   the branding      `companyInfo`, which is already resolved per company by
 *                     `pickMainAppCompany`, so another business on this
 *                     platform gets its own logo and colours and never ours
 *   storage           `/media/upload`, the existing media library
 *   the geometry      `beforeAfterLayout`, which is tested
 *   the drawing       `beforeAfterRender`, which decides nothing
 *
 * WHAT IT WILL NOT DO, and this is the load-bearing rule: it does not alter
 * the photographs. No filter, no colour match, no generated "after". A
 * before-and-after is the one piece of marketing a builder has that a customer
 * can check against their own memory of the room, and the moment the after is
 * touched it stops being evidence and becomes a render.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image as ImageIcon, Upload, Download, Save, Loader2, Check, Wand2,
  LayoutGrid, Tag, Palette, RefreshCw, MessageSquare, Copy, AlertTriangle,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  composeBeforeAfter, LAYOUTS, OUTPUT_SIZES, NO_FRAMING, MAX_ZOOM,
  containZoom, matchedFitFraming, type Framing,
  type BeforeAfterLayout, type BeforeAfterSize,
} from '../../lib/beforeAfterLayout';
import {
  renderBeforeAfter, loadImage, canvasToBlob,
  type Brand, type DrawnBoxes,
} from '../../lib/beforeAfterRender';
import {
  ANCHORS, ANCHOR_LABELS,
  DEFAULT_BANNER_PLACEMENT, DEFAULT_LOGO_PLACEMENT, DEFAULT_TEXT_PLACEMENT,
  type Anchor, type Placement,
} from '../../lib/beforeAfterPlacement';
import {
  canvasScale, clampUnit, dragToFraming, dragToOffset, hitTest, toCanvasPoint,
  type HitKind,
} from '../../lib/beforeAfterHitTest';
import { isDirection, readDirection } from '../../lib/adDirection';
import { companyInfo } from '../../lib/config/companyInfo';
import { authedHeaders } from '../../utils/authHeaders';
import { API_BASE_URL } from '../../lib/apiConfig';
import { screenChannel, describeFindings } from '../../lib/captionFacts';
import {
  photoSrc, usablePhotos, jobsWithPhotos, photosForJob, NO_JOB, type JobPhoto,
} from '../../lib/jobPhotoGrouping';
import {
  candidatesFor, guessPair, readPick, isApplicable,
} from '../../lib/beforeAfterPick';

const SERVER = `${API_BASE_URL}/make-server-3eae23a6`;

/**
 * A photograph as this panel needs it. The shape, where its address lives and
 * how it groups by job are all in `jobPhotoGrouping`, which is tested — the
 * failure here is silent in both directions, so it does not live inline.
 */
type GalleryPhoto = JobPhoto;

type Slot = 'before' | 'after';

/** One platform’s copy, exactly as `/content-studio/package` returns it. */
interface Channel { title?: string; body?: string; hashtags?: string[] }
interface Variant { angle?: string; channels?: Record<string, Channel> }

/**
 * The brand, read from whichever company is active.
 *
 * `companyInfo` is already the resolved company — `pickMainAppCompany` picks
 * the construction business for the main app and another tenant's profile
 * replaces it wholesale — so reading it here is what makes "never mix company
 * assets" true without this file knowing anything about tenancy.
 *
 * The public-facing name only. Eric: no LLC, no "Custom Builds" — that is
 * `legalName`, which belongs on a contract and nowhere near a social post.
 */
function brandFromCompany(): Brand {
  return {
    name: companyInfo.name,
    website: companyInfo.contact?.website,
    callToAction: 'Book Your Project Today',
    primaryColor: companyInfo.branding?.primaryColor || '#ea580c',
    secondaryColor: companyInfo.branding?.secondaryColor || '#0A0A0A',
    logoUrl: companyInfo.branding?.logoUrl || companyInfo.logo,
  };
}

/**
 * Is this photograph at the plain fill crop — centred, unzoomed?
 *
 * Used to disable "Reset", so the control says whether there is anything to
 * undo rather than always offering it. Since 2026-12-19 the tool's own choice
 * is a FITTED frame rather than this one, so a freshly opened design is
 * normally not centred and Reset is live from the start — Reset means "back to
 * filling the pane", which is a thing somebody may well want.
 */
function isCentred(f: Framing): boolean {
  return f.zoom === 1 && f.offsetX === 0 && f.offsetY === 0;
}

/** Two framings that would draw identically. Floats, so not `===`. */
function same(a: Framing, b: Framing): boolean {
  return Math.abs(a.zoom - b.zoom) < 0.0005
    && Math.abs(a.offsetX - b.offsetX) < 0.0005
    && Math.abs(a.offsetY - b.offsetY) < 0.0005;
}

/**
 * Zoom, across and up for one photograph.
 *
 * THE SLIDERS ARE DISABLED WHEN THEY WOULD DO NOTHING, which is the part worth
 * explaining. At 1x a landscape photograph in a square pane has slack across
 * and none vertically — `framedCrop` ignores an offset with no room to move,
 * correctly, and a slider that visibly moves while the picture does not reads
 * as a broken tool. So the control reflects the arithmetic instead of hiding
 * it, and the hint says why.
 *
 * The axis with slack depends on the photograph AND the output size, so it is
 * passed in rather than guessed here.
 */
function FramingRow({ label, framing, onChange, canMoveX = true, canMoveY = true, fitZoom = 1 }: {
  label: string;
  framing: Framing;
  onChange: (f: Framing) => void;
  canMoveX?: boolean;
  canMoveY?: boolean;
  /**
   * The zoom at which this photograph fits its pane whole — the left end of the
   * range, and 1 when the photograph already has the pane's shape.
   *
   * Eric, 2026-12-19: *"they are to zoomed in and i cant change it"*. The slider
   * was `min={1}`, which is the fill crop, so every value it offered cropped in
   * further. Passed in rather than computed here because the answer depends on
   * the pane, which this row cannot see.
   */
  fitZoom?: number;
}) {
  const set = (patch: Partial<Framing>) => onChange({ ...framing, ...patch });
  const canFit = fitZoom < 0.999;

  return (
    <div style={{ marginTop: '10px' }}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-gray-300">{label}</span>
        <span className="flex items-center gap-2">
          {canFit && (
            <>
              {/* The two ends of the range, named, because "0.46×" means
                  nothing and "Fit" means exactly what he asked for. */}
              <button
                onClick={() => set({ zoom: fitZoom })}
                title="Show the whole photograph, with the brand colour filling the rest of the pane"
                className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                  framing.zoom <= fitZoom + 0.001
                    ? 'bg-[#ea580c]/20 text-[#fdba74]'
                    : 'text-gray-500 hover:text-gray-300'
                }`}
              >
                Fit
              </button>
              <button
                onClick={() => set({ zoom: 1 })}
                title="Fill the pane edge to edge, cropping whatever does not fit"
                className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                  framing.zoom >= 0.999 && framing.zoom <= 1.001
                    ? 'bg-[#ea580c]/20 text-[#fdba74]'
                    : 'text-gray-500 hover:text-gray-300'
                }`}
              >
                Fill
              </button>
            </>
          )}
          <span className="text-[11px] tabular-nums text-gray-500">
            {framing.zoom.toFixed(2)}&times;
          </span>
        </span>
      </div>

      <label className="flex items-center gap-2" style={{ marginTop: '4px' }}>
        <span className="w-14 text-[11px] text-gray-500">Zoom</span>
        <input
          type="range"
          min={fitZoom}
          max={MAX_ZOOM}
          step={0.01}
          value={Math.max(fitZoom, framing.zoom)}
          onChange={(e) => set({ zoom: Number(e.target.value) })}
          className="flex-1 accent-[#ea580c]"
        />
      </label>

      <label className="flex items-center gap-2" style={{ marginTop: '4px' }}>
        <span className="w-14 text-[11px] text-gray-500">Across</span>
        <input
          type="range"
          min={-1}
          max={1}
          step={0.02}
          value={framing.offsetX}
          disabled={!canMoveX}
          onChange={(e) => set({ offsetX: Number(e.target.value) })}
          className="flex-1 accent-[#ea580c] disabled:opacity-30"
        />
      </label>

      <label className="flex items-center gap-2" style={{ marginTop: '4px' }}>
        <span className="w-14 text-[11px] text-gray-500">Up</span>
        <input
          type="range"
          min={-1}
          max={1}
          step={0.02}
          value={framing.offsetY}
          disabled={!canMoveY}
          onChange={(e) => set({ offsetY: Number(e.target.value) })}
          className="flex-1 accent-[#ea580c] disabled:opacity-30"
        />
      </label>
    </div>
  );
}

/**
 * Where one piece of furniture sits: a nine-box anchor, a size, a nudge.
 *
 * Eric: "editing options for the logo branding placement".
 *
 * The nine-box grid rather than two number fields, because the choice being
 * made is "top right", not a coordinate — and because an anchor survives a
 * change of output size, which a coordinate does not. The nudge is there for
 * what an anchor cannot say: lifting a mark clear of a doorway behind it.
 */
function PlacementControl({ label, placement, onChange, onReset, children }: {
  label: string;
  placement: Placement;
  onChange: (p: Placement) => void;
  onReset: () => void;
  children?: React.ReactNode;
}) {
  const set = (patch: Partial<Placement>) => onChange({ ...placement, ...patch });
  return (
    <div className="rounded-lg border border-gray-800 bg-black/30" style={{ padding: '10px' }}>
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">{label}</span>
        <button onClick={onReset} className="text-[11px] text-gray-500 hover:text-gray-300">Reset</button>
      </div>
      {children}
      <div className="flex items-start gap-3" style={{ marginTop: '8px' }}>
        {/* The nine boxes, laid out as the canvas is. */}
        <div className="grid grid-cols-3 gap-1" style={{ width: '66px' }}>
          {ANCHORS.map((a: Anchor) => (
            <button
              key={a}
              title={ANCHOR_LABELS[a]}
              aria-label={ANCHOR_LABELS[a]}
              onClick={() => set({ anchor: a })}
              className={`h-5 w-5 rounded-sm border ${placement.anchor === a
                ? 'border-[#ea580c] bg-[#ea580c]'
                : 'border-gray-700 bg-black/60 hover:border-gray-500'}`}
            />
          ))}
        </div>
        <div className="flex-1">
          <label className="flex items-center gap-2">
            <span className="w-12 text-[11px] text-gray-500">Size</span>
            <input type="range" min={0.05} max={1} step={0.01} value={placement.scale}
              onChange={(e) => set({ scale: Number(e.target.value) })}
              className="flex-1 accent-[#ea580c]" />
            <span className="w-9 text-right text-[11px] tabular-nums text-gray-500">
              {Math.round(placement.scale * 100)}%
            </span>
          </label>
          <label className="flex items-center gap-2" style={{ marginTop: '4px' }}>
            <span className="w-12 text-[11px] text-gray-500">Nudge X</span>
            <input type="range" min={-0.3} max={0.3} step={0.005} value={placement.offsetX}
              onChange={(e) => set({ offsetX: Number(e.target.value) })}
              className="flex-1 accent-[#ea580c]" />
          </label>
          <label className="flex items-center gap-2" style={{ marginTop: '4px' }}>
            <span className="w-12 text-[11px] text-gray-500">Nudge Y</span>
            <input type="range" min={-0.3} max={0.3} step={0.005} value={placement.offsetY}
              onChange={(e) => set({ offsetY: Number(e.target.value) })}
              className="flex-1 accent-[#ea580c]" />
          </label>
        </div>
      </div>
    </div>
  );
}

export default function BeforeAfterCreator() {
  const [layout, setLayout] = useState<BeforeAfterLayout>('side-by-side');
  const [size, setSize] = useState<BeforeAfterSize>('square');
  const [beforeSrc, setBeforeSrc] = useState<string>('');
  const [afterSrc, setAfterSrc] = useState<string>('');
  /**
   * How each photograph sits in its pane.
   *
   * Eric: "i need to be able to zoom in and out on the picture i uploaded to
   * make is look correct." The crop was always the biggest centred one,
   * which is right until the thing worth seeing is along an edge — and then
   * the only fix was to re-crop the file and upload it again.
   *
   * Held per slot rather than shared: the before is usually a wide shot of
   * the whole room and the after is the detail, so they are rarely wrong in
   * the same way. The arithmetic is `framedCrop`, which is tested, so this
   * only carries the numbers.
   */
  /* Where the logo, the headline and an uploaded banner sit. */
  /**
   * What the renderer last drew, and what is being dragged.
   *
   * Eric: "the before and after section it not top tier it should be
   * better." Every number here was already adjustable through the sliders
   * beside the picture — which is a form with a preview attached. Being
   * able to put a finger on the thing and move it is the difference.
   *
   * The boxes come back FROM the render rather than being recomputed, so a
   * click can never land on a rectangle that is not what was painted.
   */
  const drawnRef = useRef<DrawnBoxes>({ logo: null, banner: null, text: null });
  const dragRef = useRef<{ kind: HitKind; x: number; y: number } | null>(null);
  const [hovering, setHovering] = useState<HitKind>(null);
  const [dragging, setDragging] = useState<HitKind>(null);
  const [brandingOpen, setBrandingOpen] = useState(false);
  const [freeLogo, setFreeLogo] = useState(false);
  const [logoPlacement, setLogoPlacement] = useState<Placement>(DEFAULT_LOGO_PLACEMENT);
  const [textPlacement, setTextPlacement] = useState<Placement>(DEFAULT_TEXT_PLACEMENT);
  const [bannerPlacement, setBannerPlacement] = useState<Placement>(DEFAULT_BANNER_PLACEMENT);
  const [bannerImg, setBannerImg] = useState<HTMLImageElement | null>(null);
  const [bannerName, setBannerName] = useState('');
  const [beforeFraming, setBeforeFraming] = useState<Framing>(NO_FRAMING);
  const [afterFraming, setAfterFraming] = useState<Framing>(NO_FRAMING);
  const [beforeImg, setBeforeImg] = useState<HTMLImageElement | null>(null);
  const [afterImg, setAfterImg] = useState<HTMLImageElement | null>(null);
  const [logoImg, setLogoImg] = useState<HTMLImageElement | null>(null);

  const [beforeLabel, setBeforeLabel] = useState('BEFORE');
  const [afterLabel, setAfterLabel] = useState('AFTER');
  const [showLabels, setShowLabels] = useState(true);
  const [showBrand, setShowBrand] = useState(true);
  const [overlayText, setOverlayText] = useState('');

  const [gallery, setGallery] = useState<GalleryPhoto[]>([]);
  /** '' = every photo, '__none' = the ones with no job, otherwise a job id. */
  const [jobFilter, setJobFilter] = useState('');
  const [picking, setPicking] = useState<Slot | null>(null);
  const [busy, setBusy] = useState<'' | 'saving' | 'downloading' | 'writing' | 'picking' | 'directing' | 'design'>('');
  /** The saved design being edited, '' for one that has never been saved. */
  const [designId, setDesignId] = useState('');
  const [designs, setDesigns] = useState<any[]>([]);
  /** What Phoenix said about the pair it proposed, shown beside the slots. */
  const [pickNote, setPickNote] = useState('');

  /* The copy, and the facts it is allowed to use. */
  const [projectNote, setProjectNote] = useState('');
  const [variants, setVariants] = useState<Variant[]>([]);
  const [bestIndex, setBestIndex] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const brand = useMemo(brandFromCompany, []);

  /* ── the job photo library, the same one JobPhotos reads ───────────────── */
  const loadGallery = useCallback(async () => {
    try {
      const res = await fetch(`${SERVER}/gallery/all`, { headers: await authedHeaders() });
      const data = await res.json().catch(() => ({}));
      /*
       * `projects` IS THE KEY. This read `data.photos || data.items`, and the
       * route has always answered `{ projects: [...] }` — so the library came
       * back empty every single time and the panel said "nothing in it yet,
       * so upload instead" to a company with a full photo library. The same
       * mistake twice over: the filter below required `signedUrl || url`, and
       * a gallery record stores its address in `image`.
       *
       * Both spellings are accepted rather than one corrected, because this
       * endpoint is shared with JobPhotos and a tool reaching into another
       * tool's response should bend rather than demand.
       */
      const rows: GalleryPhoto[] = Array.isArray(data)
        ? data
        : (data.projects || data.photos || data.items || []);
      setGallery(usablePhotos(rows));
    } catch {
      /* An unreachable gallery is not a broken tool — uploading still works. */
      setGallery([]);
    }
  }, []);

  useEffect(() => { void loadGallery(); }, [loadGallery]);

  /**
   * The jobs that actually have photographs, newest first.
   *
   * Derived from the photos rather than fetched from `/jobs`: the only jobs
   * worth offering here are the ones with something to show, and a list of
   * every job the company has ever opened would bury them. It also means this
   * panel needs no permission the gallery has not already granted.
   */
  const jobsInGallery = useMemo(() => jobsWithPhotos(gallery), [gallery]);
  const shown = useMemo(() => photosForJob(gallery, jobFilter), [gallery, jobFilter]);

  useEffect(() => {
    if (!brand.logoUrl) return;
    loadImage(brand.logoUrl).then(setLogoImg).catch(() => setLogoImg(null));
  }, [brand.logoUrl]);

  /* ── loading a chosen photograph ───────────────────────────────────────── */
  /**
   * One photograph, small enough to ask a question about.
   *
   * Every image sent is billed by the pixel, and the question — which of
   * these is the earliest mess and which is the finished room — survives a
   * 512px JPEG comfortably. Sending the originals would cost several times
   * more to get the same answer.
   *
   * A photo that will not load is skipped rather than failing the batch: one
   * unreachable file on a job of twelve should not stop the pick.
   */
  const smallCopy = useCallback(async (src: string): Promise<string | null> => {
    try {
      const img = await loadImage(src);
      const max = 512;
      const scale = Math.min(1, max / Math.max(img.naturalWidth || max, img.naturalHeight || max));
      const w = Math.max(1, Math.round((img.naturalWidth || max) * scale));
      const h = Math.max(1, Math.round((img.naturalHeight || max) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, w, h);
      return canvas.toDataURL('image/jpeg', 0.6);
    } catch {
      return null;
    }
  }, []);

  /**
   * Ask the model which two photographs these are.
   *
   * The free answer goes in FIRST — earliest and latest, which is right most
   * of the time and costs nothing — so the slots are filled while the model
   * is still looking. If the model comes back with something better, it
   * replaces them and says why. If it declines, or picks a photograph that
   * was not in the set, what the ordering chose simply stays.
   *
   * Nothing here publishes. The person exporting decides, which is the whole
   * reason the reason is shown.
   */
  /**
   * Attach the photographs and let it build the whole advertisement.
   *
   * Eric, on what an AI ad assistant should do: "it means i can attach the
   * photos a ai can create them."
   *
   * `pickWithAi` below chooses a pair and stops; the caption writer writes
   * copy and never looks at the pictures. This is the step between: the
   * pair, the layout and the line, from the photographs themselves.
   *
   * IT PROPOSES. Everything it returns lands in the controls — the pair,
   * the layout, the headline — and every one stays draggable and editable
   * afterwards. Nothing here exports or posts.
   *
   * The reply is validated AGAIN here, with the same rule the server used:
   * an index outside the set we sent throws the whole direction away rather
   * than being clamped. Two checks because a stale deployment of either side
   * must not be able to put a photograph nobody chose into an advertisement.
   */
  const buildAdWithAi = useCallback(async () => {
    const pool = candidatesFor(shown);
    if (pool.length < 2) {
      toast.error('Attach at least two photographs of the job first.');
      return;
    }

    setBusy('directing');
    setPickNote('');
    try {
      const encoded = await Promise.all(pool.map((q) => smallCopy(photoSrc(q))));
      const usable = pool.filter((_, i) => encoded[i]);
      const images = encoded.filter(Boolean) as string[];
      if (images.length < 2) {
        toast.error('Those photographs could not be read.');
        return;
      }

      const res = await fetch(`${SERVER}/content-studio/ad-direction`, {
        method: 'POST',
        headers: { ...(await authedHeaders()), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          images,
          /*
           * The facts it is allowed to use, and nothing else. Given none it
           * is told to leave the headline empty rather than invent one — so
           * an untyped note costs a headline, not a fabricated claim.
           */
          facts: projectNote.trim(),
          shape: size === 'story' ? 'story' : 'square',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        toast.error(String(data?.error || 'The director could not be reached.'));
        return;
      }

      const direction = readDirection(data?.direction, usable.length);
      if (!direction) {
        const why = String(data?.why || '');
        setPickNote(why ? `Phoenix would not lay this out: ${why}` : '');
        toast.info('Phoenix did not build one', {
          description: why || 'Nothing was changed. Choose the photographs by hand.',
        });
        return;
      }
      if (!isDirection(direction)) {
        setPickNote(`Phoenix would not lay this out: ${direction.why}`);
        toast.info('Phoenix would not choose these', { description: direction.why });
        return;
      }

      await take('before', photoSrc(usable[direction.before]));
      await take('after', photoSrc(usable[direction.after]));
      setLayout(direction.layout as BeforeAfterLayout);
      /*
       * An empty headline is left alone rather than written as "".
       * Clearing a line somebody typed, because the model had no facts to
       * justify one, would delete their work to make a point.
       */
      if (direction.headline) setOverlayText(direction.headline);

      setPickNote(direction.why || 'Phoenix built this one.');
      toast.success('Phoenix built an ad', {
        description: direction.why || 'Check it, then adjust anything you like.',
      });
    } catch (err: any) {
      toast.error(String(err?.message || 'The director could not be reached.'));
    } finally {
      setBusy('');
    }
    // `take` is declared below and is stable, so it is left out of the
    // dependencies — the same way `pickWithAi` beside this one does it.
  }, [shown, smallCopy, projectNote, size]);

  const pickWithAi = useCallback(async () => {
    const pool = candidatesFor(shown);
    if (pool.length < 2) {
      toast.error('Pick a job with at least two photographs first.');
      return;
    }

    setBusy('picking');
    setPickNote('');

    // The free ordering, applied immediately.
    const free = guessPair(pool);
    if (isApplicable(free)) {
      await take('before', photoSrc(pool[free!.before]));
      await take('after', photoSrc(pool[free!.after]));
      setPickNote(free!.why);
    }

    try {
      const encoded = await Promise.all(pool.map((p) => smallCopy(photoSrc(p))));
      // Keep the photographs that survived, and keep them in step with the
      // numbers the model will answer with.
      const usable = pool.filter((_, i) => encoded[i]);
      const images = encoded.filter(Boolean) as string[];
      if (images.length < 2) {
        toast.error('Those photographs could not be read for picking.');
        return;
      }

      const res = await fetch(`${SERVER}/content-studio/pick-before-after`, {
        method: 'POST',
        headers: { ...(await authedHeaders()), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          images,
          jobTitle: jobsInGallery.find((j) => j.id === jobFilter)?.label || '',
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok || data?.success === false) {
        toast.error(String(data?.error || 'The picker could not answer.'), {
          description: isApplicable(free) ? 'Earliest and latest are in the slots.' : undefined,
        });
        return;
      }

      const pick = readPick(data?.pick, usable.length);
      if (!isApplicable(pick)) {
        const why = String(data?.why || pick?.why || '').trim();
        setPickNote(why ? `Phoenix would not choose: ${why}` : '');
        toast.info('Phoenix would not choose these', {
          description: why || 'Left on earliest and latest — change them by hand.',
        });
        return;
      }

      await take('before', photoSrc(usable[pick!.before]));
      await take('after', photoSrc(usable[pick!.after]));
      setPickNote(pick!.why || 'Phoenix chose these two.');
      toast.success('Phoenix picked a pair', {
        description: pick!.why || 'Check them before you export.',
      });
    } catch (err: any) {
      toast.error(String(err?.message || 'The picker could not be reached.'));
    } finally {
      setBusy('');
    }
  }, [shown, smallCopy, jobsInGallery, jobFilter]);

  const take = useCallback(async (slot: Slot, src: string) => {
    try {
      const img = await loadImage(src);
      if (slot === 'before') { setBeforeSrc(src); setBeforeImg(img); }
      else { setAfterSrc(src); setAfterImg(img); }
    } catch {
      toast.error('That photo could not be loaded. Try uploading it instead.');
    }
  }, []);

  const onFile = useCallback((slot: Slot, file: File | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast.error('That is not an image.'); return; }
    const reader = new FileReader();
    reader.onload = () => void take(slot, String(reader.result || ''));
    reader.onerror = () => toast.error('That file could not be read.');
    reader.readAsDataURL(file);
  }, [take]);

  /* ── the design itself ─────────────────────────────────────────────────── */
  const composition = useMemo(() => composeBeforeAfter({
    layout,
    size,
    before: beforeImg ? { width: beforeImg.naturalWidth, height: beforeImg.naturalHeight } : { width: 4, height: 3 },
    after: afterImg ? { width: afterImg.naturalWidth, height: afterImg.naturalHeight } : { width: 4, height: 3 },
    beforeFraming,
    afterFraming,
    showLabels,
    showBrand,
    beforeLabel,
    afterLabel,
  }), [layout, size, beforeImg, afterImg, beforeFraming, afterFraming, showLabels, showBrand, beforeLabel, afterLabel]);

  /**
   * THE DESIGN, as something that can outlive the tab.
   *
   * Eric, 2026-12-15: *"build that"* — the spec beside the PNG.
   *
   * `saveToLibrary` below uploads a flattened image and nothing else, so until
   * now every choice that produced it died when the tab closed: the layout,
   * both crops, the labels, where the logo sits, the headline. A design could
   * be exported and never reopened, resized or corrected, which makes it a
   * screenshot rather than an asset.
   *
   * This is deliberately NOT `RenderInput`. That carries decoded
   * `HTMLImageElement`s and a computed composition; what has to be stored is
   * the smaller set of things a person chose, from which the composition is
   * recomputed on open — so a layout change in `composeBeforeAfter` reaches old
   * designs instead of being frozen into them.
   *
   * The photograph ADDRESSES are stored, not the pixels. Copying the images
   * here would duplicate the job photo library; the cost is that the gallery's
   * signed URLs expire after a week, which `openDesign` reports rather than
   * hides.
   */
  const designSpec = useMemo(() => ({
    layout, size,
    beforeSrc, afterSrc,
    beforeFraming, afterFraming,
    beforeLabel, afterLabel,
    showLabels, showBrand, freeLogo,
    overlayText: overlayText.trim(),
    projectNote: projectNote.trim(),
    logoPlacement, textPlacement, bannerPlacement,
    bannerName,
  }), [layout, size, beforeSrc, afterSrc, beforeFraming, afterFraming,
       beforeLabel, afterLabel, showLabels, showBrand, freeLogo,
       overlayText, projectNote, logoPlacement, textPlacement,
       bannerPlacement, bannerName]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      drawnRef.current = renderBeforeAfter(canvas, {
        composition, before: beforeImg, after: afterImg,
        brand, logo: logoImg, overlayText: overlayText.trim() || undefined,
        freeLogo, logoPlacement, textPlacement,
        banner: bannerImg, bannerPlacement,
      });
    } catch (err: any) {
      toast.error(err?.message || 'The design could not be drawn.');
    }
  }, [composition, beforeImg, afterImg, brand, logoImg, overlayText,
      freeLogo, logoPlacement, textPlacement, bannerImg, bannerPlacement]);

  /**
   * Whether a photograph has anywhere to move on each axis.
   *
   * Derived from the crop the layout actually chose rather than guessed from
   * the aspect ratios, so it stays right when the output size changes. A
   * slider with no slack behind it would move while the picture did not.
   */
  const slackOf = useCallback((role: 'before' | 'after') => {
    const img = role === 'before' ? beforeImg : afterImg;
    const pane = composition.panes.find((p) => p.role === role);
    if (!img || !pane) return { x: false, y: false };
    /*
     * There are two kinds of room to move in, and only one of them used to
     * count. A CROPPED axis has slack inside the photograph — the part the crop
     * threw away. A MATTED axis has slack inside the pane — the brand-coloured
     * space beside a fitted picture. Both are real: `fitInPane` applies the
     * offset to whichever applies.
     *
     * Checking only the crop meant that fitting a photograph, which is the
     * whole point of the 2026-12-19 change, greyed out the Across and Up
     * sliders at the moment they started having somewhere to go.
     */
    const cell = pane.cell || pane.dest;
    return {
      x: pane.source.width < img.naturalWidth || pane.dest.width < cell.width,
      y: pane.source.height < img.naturalHeight || pane.dest.height < cell.height,
    };
  }, [composition, beforeImg, afterImg]);

  /**
   * FIT BOTH PHOTOGRAPHS TO THE LAYOUT, AUTOMATICALLY, AND MATCH THEM.
   *
   * Eric, 2026-12-19: *"the before and after section needs an agent to build out
   * the two pictures so they work with the layout"*, and when asked how: both
   * framed automatically, *"matched to each other"*.
   *
   * WHY THIS IS NOT A MODEL CALL. `matchedFitFraming` is four numbers in and two
   * framings out, and what Eric asked for — fits the layout, and the pair
   * matches — is fully determined by them. A vision step could choose which part
   * of a photograph deserves the frame, which is a genuinely different job; it
   * could not improve on this one, and it would spend a call and a wait per
   * picture to arrive at the same answer.
   *
   * IT STOPS THE MOMENT A SLIDER MOVES. `autoFramedRef` holds exactly what was
   * last applied automatically; if either framing no longer matches it, somebody
   * has taken over and this stays out of the way — including when they reach the
   * Fit and Fill buttons, which is the same gesture by hand. Re-running on a
   * layout or size change is the point: a story pane and a square pane need
   * different zooms to show the same photograph whole.
   */
  const autoFramedRef = useRef<{ before: Framing; after: Framing } | null>(null);
  useEffect(() => {
    if (!beforeImg || !afterImg) return;
    const bPane = composition.panes.find((p) => p.role === 'before');
    const aPane = composition.panes.find((p) => p.role === 'after');
    if (!bPane || !aPane) return;

    const applied = autoFramedRef.current;
    const stillAuto = !applied
      ? (isCentred(beforeFraming) && isCentred(afterFraming))
      : (same(beforeFraming, applied.before) && same(afterFraming, applied.after));
    if (!stillAuto) return;

    const bCell = bPane.cell || bPane.dest;
    const aCell = aPane.cell || aPane.dest;
    const next = matchedFitFraming(
      { width: beforeImg.naturalWidth, height: beforeImg.naturalHeight },
      { width: afterImg.naturalWidth, height: afterImg.naturalHeight },
      { width: bCell.width, height: bCell.height },
      { width: aCell.width, height: aCell.height },
    );
    if (same(beforeFraming, next.before) && same(afterFraming, next.after)) return;

    autoFramedRef.current = next;
    setBeforeFraming(next.before);
    setAfterFraming(next.after);
  }, [beforeImg, afterImg, composition, beforeFraming, afterFraming]);

  /**
   * The zoom at which this photograph fits its pane whole.
   *
   * From the pane's CELL rather than its `dest`: once a photograph is fitted,
   * `dest` is the shrunken picture inside the pane, so measuring against it
   * would move the floor every time the slider moved and the control would
   * creep away under the finger.
   */
  const fitZoomOf = useCallback((role: 'before' | 'after') => {
    const img = role === 'before' ? beforeImg : afterImg;
    const pane = composition.panes.find((p) => p.role === role);
    if (!img || !pane) return 1;
    const cell = pane.cell || pane.dest;
    return containZoom(
      { width: img.naturalWidth, height: img.naturalHeight },
      { width: cell.width, height: cell.height },
    );
  }, [composition, beforeImg, afterImg]);

  /**
   * Read an uploaded banner into an image the canvas can draw.
   *
   * Through a data URL rather than an object URL: the canvas is exported
   * with `toBlob`, and a blob: source taints it in some browsers, which
   * turns Save and Download into a security error at the last step.
   */
  const onBannerFile = useCallback(async (file: File | null) => {
    if (!file) return;
    try {
      const dataUrl: string = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('That file could not be read.'));
        reader.readAsDataURL(file);
      });
      const img = await loadImage(dataUrl);
      setBannerImg(img);
      setBannerName(file.name);
    } catch (err: any) {
      toast.error(err?.message || 'That image could not be opened.');
    }
  }, []);

  /*
   * Declared here, above the handlers that read it. It is one line derived
   * from two pieces of state, so hoisting it is free — and the handlers
   * below genuinely need it, because a pointer on an empty canvas must do
   * nothing rather than drag a photograph that is not there.
   */
  const ready = Boolean(afterImg) && (layout === 'full-bleed' || Boolean(beforeImg));

  /** What is under this pointer event, in canvas coordinates. */
  const hitAt = useCallback((e: { clientX: number; clientY: number }): HitKind => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const point = toCanvasPoint(e.clientX, e.clientY, rect, composition.canvas);
    return hitTest(point, {
      logo: freeLogo ? drawnRef.current.logo : null,
      banner: drawnRef.current.banner,
      text: drawnRef.current.text,
      panes: composition.panes.map((pane) => ({ role: pane.role, dest: pane.dest })),
    }).kind;
  }, [composition, freeLogo]);

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!ready) return;
    const kind = hitAt(e);
    if (!kind) return;
    /*
     * Capture the pointer so a fast drag that leaves the canvas keeps
     * moving the thing instead of stopping dead at the edge.
     */
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    dragRef.current = { kind, x: e.clientX, y: e.clientY };
    setDragging(kind);
  }, [ready, hitAt]);

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag) { setHovering(hitAt(e)); return; }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const scale = canvasScale(rect, composition.canvas);
    // Screen pixels to canvas pixels, or the drag moves the wrong distance.
    const dx = (e.clientX - drag.x) / scale;
    const dy = (e.clientY - drag.y) / scale;
    if (dx === 0 && dy === 0) return;
    dragRef.current = { ...drag, x: e.clientX, y: e.clientY };

    if (drag.kind === 'before' || drag.kind === 'after') {
      const pane = composition.panes.find((q) => q.role === drag.kind);
      if (!pane) return;
      const step = dragToFraming(dx, dy, pane.dest);
      const apply = (f: Framing): Framing => ({
        ...f,
        offsetX: clampUnit(f.offsetX + step.offsetX),
        offsetY: clampUnit(f.offsetY + step.offsetY),
      });
      if (drag.kind === 'before') setBeforeFraming(apply); else setAfterFraming(apply);
      return;
    }

    const step = dragToOffset(dx, dy, composition.canvas);
    const apply = (pl: Placement): Placement => ({
      ...pl,
      offsetX: pl.offsetX + step.offsetX,
      offsetY: pl.offsetY + step.offsetY,
    });
    if (drag.kind === 'logo') setLogoPlacement(apply);
    else if (drag.kind === 'text') setTextPlacement(apply);
    else if (drag.kind === 'banner') setBannerPlacement(apply);
  }, [composition, hitAt]);

  const endDrag = useCallback(() => {
    dragRef.current = null;
    setDragging(null);
  }, []);

  /**
   * The wheel zooms the photograph under the pointer.
   *
   * Only a photograph: a wheel over the logo would fight the page scroll for
   * no gain, and the size slider is right there. `preventDefault` is why this
   * is attached as a non-passive listener in the effect below rather than as
   * a React prop — React attaches wheel passively and the page would scroll
   * underneath the zoom.
   */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      if (!ready) return;
      const kind = hitAt(e);
      if (kind !== 'before' && kind !== 'after') return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.08 : 1 / 1.08;
      /*
       * The floor is this photograph's fit point, not 1.
       *
       * Scrolling back on the picture is the first thing anybody tries when it
       * looks too tight, and until 2026-12-19 it stopped dead at the fill crop
       * — the same wall as the slider, reached by the more obvious gesture.
       */
      const floor = fitZoomOf(kind);
      const apply = (f: Framing): Framing => ({
        ...f,
        zoom: Math.min(MAX_ZOOM, Math.max(floor, f.zoom * factor)),
      });
      if (kind === 'before') setBeforeFraming(apply); else setAfterFraming(apply);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [ready, hitAt, fitZoomOf]);

  const download = useCallback(async (format: 'png' | 'jpeg') => {
    const canvas = canvasRef.current;
    if (!canvas || !ready) return;
    setBusy('downloading');
    try {
      const blob = await canvasToBlob(canvas, format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `before-after-${size}-${Date.now()}.${format === 'jpeg' ? 'jpg' : 'png'}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      toast.error(err?.message || 'The design could not be exported.');
    } finally { setBusy(''); }
  }, [ready, size]);

  /**
   * Save the design so it can be opened again.
   *
   * Separate from `saveToLibrary`, which saves the picture. Both are offered,
   * because they answer different questions — "put this where the rest of the
   * Content Center can use it" and "let me come back to this on Tuesday and
   * change the headline".
   *
   * Re-saving an open design updates it rather than adding a second copy, which
   * is why `designId` is held.
   */
  const saveDesign = useCallback(async () => {
    if (!beforeSrc || !afterSrc) {
      toast.error('Pick a before and an after photograph first.');
      return;
    }
    setBusy('design');
    try {
      const res = await fetch(`${SERVER}/content-studio/designs`, {
        method: 'POST',
        headers: { ...(await authedHeaders()), 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: designId || undefined, design: designSpec }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) throw new Error(data?.error || 'It could not be saved.');
      setDesignId(String(data.design?.id || ''));
      setDesigns((prev) => [
        data.design,
        ...prev.filter((d) => d.id !== data.design?.id),
      ]);
      toast.success(designId ? 'Design updated.' : 'Design saved. You can reopen it from below.');
    } catch (err: any) {
      toast.error(err?.message || 'The design could not be saved.');
    } finally { setBusy(''); }
  }, [beforeSrc, afterSrc, designId, designSpec]);

  const loadDesigns = useCallback(async () => {
    try {
      const res = await fetch(`${SERVER}/content-studio/designs`, { headers: await authedHeaders() });
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data?.designs)) setDesigns(data.designs);
    } catch {
      /* A missing list is not worth a toast on open; Save still reports. */
    }
  }, []);
  useEffect(() => { void loadDesigns(); }, [loadDesigns]);

  /**
   * Put a saved design back into the controls.
   *
   * THE PHOTOGRAPHS ARE THE PART THAT CAN FAIL. Everything else is numbers and
   * strings and restores exactly; the two images are signed gallery URLs with a
   * seven-day life, so an older design comes back fully laid out with empty
   * panes. That is said plainly rather than left as a blank canvas the person
   * has to diagnose — the design is still useful, it needs its pictures
   * pointing at again.
   */
  const openDesign = useCallback(async (record: any) => {
    const d = record?.design;
    if (!d) return;
    setBusy('design');
    try {
      setDesignId(String(record.id || ''));
      setLayout(d.layout);
      setSize(d.size);
      if (d.beforeFraming) setBeforeFraming(d.beforeFraming);
      if (d.afterFraming) setAfterFraming(d.afterFraming);
      setBeforeLabel(String(d.beforeLabel ?? 'BEFORE'));
      setAfterLabel(String(d.afterLabel ?? 'AFTER'));
      setShowLabels(d.showLabels !== false);
      setShowBrand(d.showBrand !== false);
      setFreeLogo(d.freeLogo === true);
      setOverlayText(String(d.overlayText || ''));
      setProjectNote(String(d.projectNote || ''));
      if (d.logoPlacement) setLogoPlacement(d.logoPlacement);
      if (d.textPlacement) setTextPlacement(d.textPlacement);
      if (d.bannerPlacement) setBannerPlacement(d.bannerPlacement);

      const [before, after] = await Promise.all([
        loadImage(String(d.beforeSrc || '')).catch(() => null),
        loadImage(String(d.afterSrc || '')).catch(() => null),
      ]);
      setBeforeSrc(String(d.beforeSrc || '')); setBeforeImg(before);
      setAfterSrc(String(d.afterSrc || '')); setAfterImg(after);

      const missing = [!before && 'before', !after && 'after'].filter(Boolean);
      if (missing.length) {
        toast.warning(
          `The layout is back, but the ${missing.join(' and ')} photograph could not be loaded.`,
          { description: 'Gallery links expire after a week — pick the photographs again and save.' },
        );
      } else {
        toast.success('Design reopened.');
      }
      if (d.bannerName) {
        toast.info(`This design used a banner called "${d.bannerName}". Attach it again if you want it.`);
      }
    } finally { setBusy(''); }
  }, []);

  /** Into the existing media library, so the rest of the Content Center sees it. */
  const saveToLibrary = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas || !ready) return;
    setBusy('saving');
    try {
      const blob = await canvasToBlob(canvas, 'png');
      const form = new FormData();
      form.append('file', new File([blob], `before-after-${Date.now()}.png`, { type: 'image/png' }));
      form.append('title', `Before & After — ${new Date().toLocaleDateString()}`);
      form.append('category', 'before-after');
      const headers = await authedHeaders();
      delete (headers as any)['Content-Type']; // the browser sets the boundary
      const res = await fetch(`${SERVER}/media/upload`, { method: 'POST', headers, body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) throw new Error(data?.error || 'Upload refused.');
      toast.success('Saved to your content library.');
    } catch (err: any) {
      toast.error(err?.message || 'It could not be saved. The download still works.');
    } finally { setBusy(''); }
  }, [ready]);

  /**
   * The captions, through the route that already writes copy.
   *
   * `/content-studio/package` returns variants with a title, a body and
   * hashtags PER PLATFORM, already carrying the brand voice and already
   * metered. Writing a second copy route for this tool would mean two
   * prompts, two brand voices and two places for the tone to drift.
   *
   * WHAT IT IS ALLOWED TO SAY is the part that needed care. Eric: the AI
   * "must use actual project information and never invent completed work or
   * customer testimonials." A model handed "before and after" and nothing
   * else will cheerfully produce a delighted homeowner and a timeline it has
   * no knowledge of. So the brief it gets is built from what is actually on
   * the screen — the photo titles and whatever the user typed — and the
   * context spells out the prohibition rather than hoping.
   */
  const writeCaptions = useCallback(async () => {
    const facts = projectNote.trim();
    if (!facts) {
      toast.error('Say what the job was first — the captions are written from that, not invented.');
      return;
    }
    setBusy('writing');
    try {
      const res = await fetch(`${SERVER}/content-studio/package`, {
        method: 'POST',
        headers: await authedHeaders(),
        body: JSON.stringify({
          topic: `Before and after: ${facts}`,
          platforms: ['instagram', 'facebook'],
          variants: 3,
          tone: 'confident, plain-spoken, proud of the work and not boastful',
          context: [
            'This is a BEFORE AND AFTER post built from the company\u2019s own project photographs.',
            `What the job actually was: ${facts}`,
            'STRICT RULES:',
            '- Use ONLY the facts above. Invent nothing else about the job.',
            '- No customer quotes, testimonials, names or reactions. None were supplied.',
            '- No timescales, prices, square footage or materials unless stated above.',
            '- Do not claim awards, ratings, guarantees or years in business.',
            '- Describe the change visible between the two photographs, nothing more.',
            `Call to action: ${brand.callToAction}. Website: ${brand.website || ''}.`,
          ].join('\n'),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || `The writer refused (${res.status}).`);
      }
      const got: Variant[] = Array.isArray(data.variants) ? data.variants : [];
      if (!got.length) throw new Error('Nothing came back to use.');

      /*
       * The prohibition above is a request until something reads the answer.
       *
       * The context tells the writer to invent nothing, and on this platform a
       * prompt instruction has repeatedly turned out not to be a control — a
       * reader told "return ONLY JSON" answered in prose, another told to be
       * precise guessed a building's size three ways. The screen beside the
       * box promises "if it is not written here it will not appear", and this
       * is what makes that true rather than hopeful.
       *
       * A variant with anything invented in it is DROPPED, not shown with a
       * warning: a caption on screen is a caption somebody pastes.
       */
      const judged = got.map((v) => ({
        variant: v,
        faults: Object.values(v?.channels || {})
          .flatMap((ch) => screenChannel(ch, facts)),
      }));
      const clean = judged.filter((j) => !j.faults.length).map((j) => j.variant);
      const struck = judged.filter((j) => j.faults.length);

      if (!clean.length) {
        throw new Error(
          `Every version invented something, so none is being shown. `
          + describeFindings(struck.flatMap((j) => j.faults))
          + ' Add those details to the job notes if they are true, then write again.',
        );
      }
      if (struck.length) {
        toast.warning(
          `${struck.length} of ${got.length} dropped. `
          + describeFindings(struck.flatMap((j) => j.faults)),
        );
      }

      setVariants(clean);
      // The model's pick is an index into the list it returned, which is not
      // the list being shown once anything has been dropped.
      const picked = Number.isInteger(data.bestVariantIndex) ? data.bestVariantIndex : 0;
      const keptPick = clean.indexOf(got[picked]);
      setBestIndex(keptPick >= 0 ? keptPick : 0);
    } catch (err: any) {
      toast.error(err?.message || 'The captions could not be written.');
    } finally {
      setBusy('');
    }
  }, [projectNote, brand]);

  const copy = useCallback((text: string) => {
    navigator.clipboard?.writeText(text)
      .then(() => toast.success('Copied.'))
      .catch(() => toast.error('Could not copy — select it by hand.'));
  }, []);

  const slotCard = (slot: Slot, src: string) => (
    <div className="flex-1 min-w-[140px]">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-xs font-semibold text-gray-400 uppercase tracking-wide">{slot}</span>
        {src && <Check className="w-3.5 h-3.5 text-emerald-400" />}
      </div>
      <div className="aspect-video rounded-lg border border-gray-700 bg-black overflow-hidden flex items-center justify-center">
        {src
          ? <img src={src} alt={`${slot} photo`} className="w-full h-full object-cover" />
          : <ImageIcon className="w-6 h-6 text-gray-700" />}
      </div>
      <div className="flex gap-2 mt-2">
        <label className="flex-1 cursor-pointer text-center text-xs px-2 py-1.5 rounded-lg border border-gray-700 text-gray-300 hover:bg-white/5">
          <Upload className="w-3.5 h-3.5 inline mr-1" />Upload
          <input type="file" accept="image/*" className="hidden"
            onChange={(e) => onFile(slot, e.target.files?.[0] || null)} />
        </label>
        <button
          onClick={() => setPicking(picking === slot ? null : slot)}
          className="flex-1 text-xs px-2 py-1.5 rounded-lg border border-gray-700 text-gray-300 hover:bg-white/5"
        >
          <LayoutGrid className="w-3.5 h-3.5 inline mr-1" />Gallery
        </button>
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3">
        <div className="p-3 bg-orange-500/20 rounded-lg"><Wand2 className="w-6 h-6 text-orange-400" /></div>
        <div>
          <h2 className="text-xl font-bold text-white">Before &amp; After Creator</h2>
          <p className="text-sm text-gray-500">
            Your own project photographs, laid out and branded. Nothing is filtered or generated —
            the after is the after.
          </p>
        </div>
      </div>

      <div className="grid lg:grid-cols-[1fr_380px] gap-5">
        {/* ── the preview ── */}
        <div className="bg-gradient-to-br from-[#1A1A1A] to-[#151515] border border-gray-700 rounded-xl p-4">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs text-gray-500">
              {OUTPUT_SIZES[size].label} · {OUTPUT_SIZES[size].use}
            </span>
            <button onClick={() => void loadGallery()} className="text-xs text-gray-500 hover:text-gray-300">
              <RefreshCw className="w-3.5 h-3.5 inline mr-1" />Refresh photos
            </button>
          </div>
          <div className="bg-black rounded-lg p-3 flex items-center justify-center min-h-[320px]">
            <canvas
              ref={canvasRef}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onPointerLeave={() => { if (!dragRef.current) setHovering(null); }}
              /*
                touch-none stops the browser treating a drag on the design as a
                page scroll, which on a phone makes the canvas impossible to
                work on. It is the single line that decides whether this is
                usable on the device Eric actually uses.
              */
              style={{
                aspectRatio: `${OUTPUT_SIZES[size].width} / ${OUTPUT_SIZES[size].height}`,
                touchAction: 'none',
                cursor: dragging ? 'grabbing' : hovering ? 'grab' : 'default',
              }}
              className="max-w-full max-h-[62vh] object-contain rounded touch-none"
            />
          </div>
          {!ready && (
            <p className="mt-3 text-sm text-amber-400/80">
              {layout === 'full-bleed'
                ? 'Choose the finished photo to see the design.'
                : 'Choose both photos to see the design.'}
            </p>
          )}
          {/*
            Framing the photographs.

            Eric: "i need to be able to zoom in and out on the picture i
            uploaded to make is look correct."

            Under the preview rather than beside the pickers, because framing is
            something you do while looking at the result — every slider moves
            the canvas above as it is dragged.

            Sliders rather than drag-on-canvas. This tool gets used on a phone,
            and a range input is a native touch target that works first time;
            pinch and drag on a canvas has to fight the page's own scrolling.

            Only shown for a slot that actually holds a photograph, and the
            before row is hidden on a full-bleed design where there is only one.
          */}
          {/*
            Saying the picture can be dragged.

            A canvas gives no affordance of its own — the cursor only turns
            to a grab hand once you are already over something, which is
            after the moment somebody decides the tool has no direct editing.
            One line costs nothing and is the difference between the feature
            existing and the feature being used.
          */}
          {ready && (
            <p className="mt-2 text-[11px] text-gray-500">
              Drag a photo to move it inside its pane, or scroll over it to zoom. Drag the
              logo, headline or banner to reposition them. The sliders below do the same
              thing more precisely.
            </p>
          )}

          {ready && (
            <div className="mt-3 rounded-lg border border-gray-800 bg-black/30" style={{ padding: '12px' }}>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-gray-400">
                  Framing
                </span>
                <button
                  onClick={() => { setBeforeFraming(NO_FRAMING); setAfterFraming(NO_FRAMING); }}
                  disabled={isCentred(beforeFraming) && isCentred(afterFraming)}
                  className="text-xs text-gray-500 hover:text-gray-300 disabled:opacity-40"
                >
                  Reset both
                </button>
              </div>

              {layout !== 'full-bleed' && beforeImg && (
                <FramingRow
                  label="Before"
                  framing={beforeFraming}
                  onChange={setBeforeFraming}
                  canMoveX={slackOf('before').x}
                  canMoveY={slackOf('before').y}
                  fitZoom={fitZoomOf('before')}
                />
              )}
              {afterImg && (
                <FramingRow
                  label="After"
                  framing={afterFraming}
                  onChange={setAfterFraming}
                  canMoveX={slackOf('after').x}
                  canMoveY={slackOf('after').y}
                  fitZoom={fitZoomOf('after')}
                />
              )}

              <p className="text-[11px] leading-relaxed text-gray-600" style={{ marginTop: '8px' }}>
                <strong className="text-gray-400">Fit</strong> shows the whole photograph with
                the brand colour filling the rest of the pane; <strong className="text-gray-400">Fill</strong>
                covers the pane edge to edge and crops whatever does not fit. Above 1× the subject
                gets bigger still. Across and Up move the picture within whatever space is left.
              </p>
            </div>
          )}

          {/*
            Branding and extras: where the logo sits, where the headline
            sits, and a banner to drop on top.

            Eric: "editing options for the logo branding placement and have
            the ability to upload texts a banners to add on".

            Under the framing panel because it is the same kind of work —
            done while watching the canvas, one slider at a time. Collapsed,
            because most designs never need any of it and an always-open
            panel of nine controls makes the simple case look complicated.
          */}
          {ready && (
            <div className="mt-3 rounded-lg border border-gray-800 bg-black/30" style={{ padding: '12px' }}>
              <button
                onClick={() => setBrandingOpen((v) => !v)}
                className="flex w-full items-center justify-between text-left"
              >
                <span className="text-xs font-semibold uppercase tracking-wider text-gray-400">
                  Branding &amp; extras
                </span>
                <span className="text-[11px] text-gray-500">{brandingOpen ? 'Hide' : 'Show'}</span>
              </button>

              {brandingOpen && (
                <div className="space-y-2" style={{ marginTop: '10px' }}>
                  <PlacementControl
                    label="Logo"
                    placement={logoPlacement}
                    onChange={setLogoPlacement}
                    onReset={() => setLogoPlacement(DEFAULT_LOGO_PLACEMENT)}
                  >
                    {/*
                      The logo stays in the brand strip unless this is ticked.
                      Moving it for everybody would change every design in the
                      library, so freeing it is a decision somebody makes.
                    */}
                    <label className="flex items-center gap-2" style={{ marginTop: '6px' }}>
                      <input
                        type="checkbox"
                        checked={freeLogo}
                        onChange={(e) => setFreeLogo(e.target.checked)}
                        className="accent-[#ea580c]"
                      />
                      <span className="text-[11px] text-gray-400">
                        Place it anywhere (otherwise it sits in the brand strip)
                      </span>
                    </label>
                    {!freeLogo && (
                      <p className="text-[10px] text-gray-600" style={{ marginTop: '4px' }}>
                        Tick the box above for these controls to do anything.
                      </p>
                    )}
                  </PlacementControl>

                  <PlacementControl
                    label="Headline"
                    placement={textPlacement}
                    onChange={setTextPlacement}
                    onReset={() => setTextPlacement(DEFAULT_TEXT_PLACEMENT)}
                  >
                    {!overlayText.trim() && (
                      <p className="text-[10px] text-gray-600" style={{ marginTop: '4px' }}>
                        Type a line in “Overlay text” below for these to do anything.
                      </p>
                    )}
                  </PlacementControl>

                  <PlacementControl
                    label="Banner"
                    placement={bannerPlacement}
                    onChange={setBannerPlacement}
                    onReset={() => setBannerPlacement(DEFAULT_BANNER_PLACEMENT)}
                  >
                    <div className="flex flex-wrap items-center gap-2" style={{ marginTop: '6px' }}>
                      <label className="cursor-pointer rounded-lg border border-gray-700 bg-black/60 text-[11px] font-bold text-gray-300 hover:text-white"
                        style={{ padding: '5px 10px' }}>
                        {bannerName ? 'Change image' : 'Upload an image'}
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => { void onBannerFile(e.target.files?.[0] || null); }}
                        />
                      </label>
                      {bannerName && (
                        <>
                          <span className="max-w-[10rem] truncate text-[11px] text-gray-500">{bannerName}</span>
                          <button
                            onClick={() => { setBannerImg(null); setBannerName(''); }}
                            className="text-[11px] text-gray-500 hover:text-red-400"
                          >
                            Remove
                          </button>
                        </>
                      )}
                    </div>
                    {!bannerImg && (
                      <p className="text-[10px] leading-relaxed text-gray-600" style={{ marginTop: '4px' }}>
                        A strip with a price, an offer or a seasonal graphic. It is drawn under the
                        headline, so a line typed over it stays readable.
                      </p>
                    )}
                  </PlacementControl>
                </div>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-2 mt-3">
            <button
              disabled={!ready || busy !== ''}
              onClick={() => void saveToLibrary()}
              className="px-4 py-2 rounded-lg bg-[#ea580c] text-white text-sm font-semibold disabled:opacity-40 hover:bg-[#f97316]"
            >
              {busy === 'saving' ? <Loader2 className="w-4 h-4 inline animate-spin mr-1" /> : <Save className="w-4 h-4 inline mr-1" />}
              Save to library
            </button>
            <button
              disabled={!ready || busy !== ''}
              onClick={() => void download('png')}
              className="px-4 py-2 rounded-lg border border-gray-700 text-gray-200 text-sm disabled:opacity-40 hover:bg-white/5"
            >
              <Download className="w-4 h-4 inline mr-1" />PNG
            </button>
            <button
              disabled={!ready || busy !== ''}
              onClick={() => void download('jpeg')}
              className="px-4 py-2 rounded-lg border border-gray-700 text-gray-200 text-sm disabled:opacity-40 hover:bg-white/5"
            >
              <Download className="w-4 h-4 inline mr-1" />JPEG
            </button>
            {/*
              Saving the DESIGN sits beside saving the picture, because they are
              different promises: one puts a PNG where the rest of the Content
              Center can use it, the other lets this be reopened and changed.
            */}
            <button
              disabled={!ready || busy !== ''}
              onClick={() => void saveDesign()}
              title="Keep the layout, crops, labels and headline so this can be opened and changed later"
              className="px-4 py-2 rounded-lg border border-[#ea580c]/60 text-[#fdba74] text-sm font-semibold disabled:opacity-40 hover:bg-[#ea580c]/10"
            >
              {busy === 'design' ? <Loader2 className="w-4 h-4 inline animate-spin mr-1" /> : <Save className="w-4 h-4 inline mr-1" />}
              {designId ? 'Update design' : 'Save design'}
            </button>
          </div>

          {/* The designs that can be picked up again. */}
          {designs.length > 0 && (
            <div className="mt-3 border-t border-gray-800 pt-3">
              <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Saved designs</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {designs.map((d) => (
                  <button
                    key={d.id}
                    disabled={busy !== ''}
                    onClick={() => void openDesign(d)}
                    title={`Reopen — last saved ${new Date(d.updatedAt || d.createdAt).toLocaleString()}`}
                    className={`rounded-lg border px-3 py-1.5 text-left text-[11px] disabled:opacity-40 ${
                      d.id === designId
                        ? 'border-[#ea580c] bg-[#ea580c]/10 text-[#fdba74]'
                        : 'border-gray-700 text-gray-300 hover:bg-white/5'
                    }`}
                  >
                    <span className="block font-semibold">{d.title}</span>
                    <span className="block text-gray-500">
                      {d.design?.layout} · {new Date(d.updatedAt || d.createdAt).toLocaleDateString()}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* ── the controls ── */}
        <div className="space-y-4">
          <div className="bg-[#111] border border-gray-700 rounded-xl p-4">
            <div className="flex gap-3">{slotCard('before', beforeSrc)}{slotCard('after', afterSrc)}</div>

            {/*
              Phoenix proposes the pair; the person exporting decides.

              Offered only when there are two photographs to choose between.
              It fills the slots with the earliest and latest first — free and
              usually right — and replaces them only if the model comes back
              with something it will stand behind.
            */}
            {shown.length >= 2 && (
              <div className="mt-3 border-t border-gray-800 pt-3">
                {/*
                  Build the whole advertisement, not just the pair.

                  Above the pair-picker because it is the bigger offer and the
                  one Eric asked for: attach the photographs and have the ad
                  made. The picker stays underneath for when the layout is
                  already right and only the two photographs are wrong.
                */}
                <button
                  onClick={() => void buildAdWithAi()}
                  disabled={busy !== ''}
                  className="w-full px-3 py-2 rounded-lg text-sm font-bold text-white disabled:opacity-40"
                  style={{ background: 'linear-gradient(135deg,#ea580c,#f59e0b)' }}
                >
                  {busy === 'directing'
                    ? <><Loader2 className="w-4 h-4 inline mr-1 animate-spin" />Building from {Math.min(shown.length, 8)} photos…</>
                    : <><Wand2 className="w-4 h-4 inline mr-1" />Build the ad for me</>}
                </button>
                <p className="mt-1 mb-2 text-[11px] leading-relaxed text-gray-600">
                  Chooses the pair, the layout and a headline from your photos. It only writes a
                  headline from the job notes below — given none, it leaves yours alone rather
                  than inventing one.
                </p>

                <button
                  onClick={() => void pickWithAi()}
                  disabled={busy !== ''}
                  className="w-full px-3 py-2 rounded-lg text-sm font-semibold text-white disabled:opacity-40"
                  style={{ background: 'linear-gradient(135deg,#7c3aed,#ea580c)' }}
                >
                  {busy === 'picking'
                    ? <><Loader2 className="w-4 h-4 inline mr-1 animate-spin" />Looking at {Math.min(shown.length, 8)} photos…</>
                    : <><Wand2 className="w-4 h-4 inline mr-1" />Let Phoenix pick the pair</>}
                </button>
                {pickNote && (
                  <p className="mt-2 text-xs text-gray-400">
                    {pickNote}
                    {' '}
                    <span className="text-gray-500">— check them before you export.</span>
                  </p>
                )}
              </div>
            )}

            {picking && (
              <div className="mt-3 border-t border-gray-800 pt-3">
                <p className="text-xs text-gray-500 mb-2">
                  Pick a {picking} photo from your job gallery
                  {gallery.length === 0 && ' — nothing in it yet, so upload instead.'}
                </p>

                {/*
                  Narrow to one job's photographs.
                  Only offered when photos actually carry a job: before this
                  was stamped at upload nothing did, and a filter listing one
                  entry would be furniture. "All photos" stays first and stays
                  the default, because the library is mostly older photographs
                  that have no job and must not become unreachable.
                */}
                {jobsInGallery.length > 0 && (
                  <select
                    value={jobFilter}
                    onChange={(e) => setJobFilter(e.target.value)}
                    className="mb-2 w-full rounded-lg border border-gray-700 bg-black/40 px-2 py-1.5 text-xs text-gray-200"
                  >
                    <option value="">All photos ({gallery.length})</option>
                    {jobsInGallery.map((j) => (
                      <option key={j.id} value={j.id}>{j.label} ({j.count})</option>
                    ))}
                    <option value={NO_JOB}>Not filed to a job ({gallery.filter((p) => !p.jobId).length})</option>
                  </select>
                )}

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 max-h-44 overflow-y-auto">
                  {shown.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => { void take(picking, photoSrc(p)); setPicking(null); }}
                      className="aspect-square rounded border border-gray-700 overflow-hidden hover:border-[#ea580c]"
                      title={[p.title, p.jobTitle].filter(Boolean).join(' · ')}
                    >
                      <img src={photoSrc(p)} alt={p.title || 'job photo'} className="w-full h-full object-cover" />
                    </button>
                  ))}
                </div>
                {shown.length === 0 && gallery.length > 0 && (
                  <p className="mt-2 text-xs text-gray-500">No photos on that job yet.</p>
                )}
              </div>
            )}
          </div>

          <div className="bg-[#111] border border-gray-700 rounded-xl p-4">
            <p className="text-xs font-semibold text-gray-400 uppercase mb-2">
              <LayoutGrid className="w-3.5 h-3.5 inline mr-1" />Layout
            </p>
            <div className="grid grid-cols-2 gap-2">
              {LAYOUTS.map((l) => (
                <button
                  key={l.id}
                  onClick={() => setLayout(l.id)}
                  title={l.note}
                  className={`text-left px-3 py-2 rounded-lg border text-xs ${
                    layout === l.id
                      ? 'border-[#ea580c] bg-[#ea580c]/10 text-white'
                      : 'border-gray-700 text-gray-400 hover:bg-white/5'
                  }`}
                >
                  {l.name}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-gray-600 mt-2">
              {LAYOUTS.find((l) => l.id === layout)?.note}
            </p>
          </div>

          <div className="bg-[#111] border border-gray-700 rounded-xl p-4 space-y-3">
            <p className="text-xs font-semibold text-gray-400 uppercase">
              <Tag className="w-3.5 h-3.5 inline mr-1" />Size and labels
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {(Object.keys(OUTPUT_SIZES) as BeforeAfterSize[]).map((s) => (
                <button
                  key={s}
                  onClick={() => setSize(s)}
                  className={`px-2 py-2 rounded-lg border text-xs ${
                    size === s ? 'border-[#ea580c] bg-[#ea580c]/10 text-white' : 'border-gray-700 text-gray-400 hover:bg-white/5'
                  }`}
                >
                  {OUTPUT_SIZES[s].use}
                  <span className="block text-[10px] text-gray-600">{OUTPUT_SIZES[s].label}</span>
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={beforeLabel} onChange={(e) => setBeforeLabel(e.target.value)}
                className="px-3 py-2 bg-black border border-gray-700 rounded-lg text-white text-sm"
                placeholder="BEFORE"
              />
              <input
                value={afterLabel} onChange={(e) => setAfterLabel(e.target.value)}
                className="px-3 py-2 bg-black border border-gray-700 rounded-lg text-white text-sm"
                placeholder="AFTER"
              />
            </div>
            <input
              value={overlayText} onChange={(e) => setOverlayText(e.target.value)}
              className="w-full px-3 py-2 bg-black border border-gray-700 rounded-lg text-white text-sm"
              placeholder="Optional line across the design"
            />
            <div className="flex gap-4 text-xs text-gray-400">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} />
                Labels
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={showBrand} onChange={(e) => setShowBrand(e.target.checked)} />
                Branding
              </label>
            </div>
          </div>

          <div className="bg-[#111] border border-gray-700 rounded-xl p-4">
            <p className="text-xs font-semibold text-gray-400 uppercase mb-2">
              <Palette className="w-3.5 h-3.5 inline mr-1" />Branding
            </p>
            <p className="text-sm text-gray-300">{brand.name}</p>
            <p className="text-xs text-gray-500">{brand.website}</p>
            <p className="text-xs text-gray-500">{brand.callToAction}</p>
            <p className="text-[11px] text-gray-600 mt-2">
              Read from your business profile — change it there and every design follows.
            </p>
          </div>

          {/*
            The words. Through /content-studio/package, which already carries
            the brand voice and is already metered — a second copy route here
            would be a second place for the tone to drift.
          */}
          <div className="bg-[#111] border border-gray-700 rounded-xl p-4 space-y-3">
            <p className="text-xs font-semibold text-gray-400 uppercase">
              <MessageSquare className="w-3.5 h-3.5 inline mr-1" />Captions and hashtags
            </p>
            <textarea
              value={projectNote}
              onChange={(e) => setProjectNote(e.target.value)}
              rows={3}
              className="w-full px-3 py-2 bg-black border border-gray-700 rounded-lg text-white text-sm"
              placeholder="What was the job? e.g. Full bathroom strip-out and refit in Salem — new shower, tile and vanity."
            />
            <p className="text-[11px] text-gray-600 flex gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-500/70" />
              <span>
                The writer is given these facts and told to invent nothing else — no customer
                quotes, no timescales, no prices. If it is not written here it will not appear.
              </span>
            </p>
            <button
              disabled={busy !== '' || !projectNote.trim()}
              onClick={() => void writeCaptions()}
              className="w-full px-4 py-2 rounded-lg bg-[#ea580c] text-white text-sm font-semibold disabled:opacity-40 hover:bg-[#f97316]"
            >
              {busy === 'writing'
                ? <><Loader2 className="w-4 h-4 inline animate-spin mr-1" />Writing…</>
                : <><Wand2 className="w-4 h-4 inline mr-1" />Write captions</>}
            </button>

            {variants.map((v, i) => (
              <div
                key={i}
                className={`rounded-lg border p-3 ${i === bestIndex ? 'border-[#ea580c]/60 bg-[#ea580c]/5' : 'border-gray-800'}`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-gray-500">
                    {v.angle || `Option ${i + 1}`}{i === bestIndex ? ' · suggested' : ''}
                  </span>
                </div>
            {v.channels?.instagram && (
              <div className="mt-2">
                <p className="text-[10px] uppercase tracking-wide text-gray-600 mb-1">Instagram</p>
                {v.channels.instagram.title && (
                  <p className="text-sm font-semibold text-white">{v.channels.instagram.title}</p>
                )}
                <p className="text-xs text-gray-400 whitespace-pre-wrap">{v.channels.instagram.body}</p>
                {!!v.channels.instagram.hashtags?.length && (
                  <p className="text-[11px] text-sky-400/80 mt-1">
                    {v.channels.instagram.hashtags.map((h: string) => (h.startsWith('#') ? h : '#' + h)).join(' ')}
                  </p>
                )}
                <div className="flex gap-2 mt-1.5">
                  <button
                    onClick={() => copy([v.channels?.instagram?.title, v.channels?.instagram?.body,
                      (v.channels?.instagram?.hashtags || []).map((h: string) => (h.startsWith('#') ? h : '#' + h)).join(' ')]
                      .filter(Boolean).join('\n\n'))}
                    className="text-[11px] px-2 py-1 rounded border border-gray-700 text-gray-300 hover:bg-white/5"
                  >
                    <Copy className="w-3 h-3 inline mr-1" />Copy
                  </button>
                  {v.channels.instagram.title && (
                    <button
                      onClick={() => setOverlayText(String(v.channels?.instagram?.title || '').slice(0, 60))}
                      className="text-[11px] px-2 py-1 rounded border border-gray-700 text-gray-300 hover:bg-white/5"
                    >
                      Use as overlay
                    </button>
                  )}
                </div>
              </div>
            )}
            {v.channels?.facebook && (
              <div className="mt-2">
                <p className="text-[10px] uppercase tracking-wide text-gray-600 mb-1">Facebook</p>
                {v.channels.facebook.title && (
                  <p className="text-sm font-semibold text-white">{v.channels.facebook.title}</p>
                )}
                <p className="text-xs text-gray-400 whitespace-pre-wrap">{v.channels.facebook.body}</p>
                {!!v.channels.facebook.hashtags?.length && (
                  <p className="text-[11px] text-sky-400/80 mt-1">
                    {v.channels.facebook.hashtags.map((h: string) => (h.startsWith('#') ? h : '#' + h)).join(' ')}
                  </p>
                )}
                <div className="flex gap-2 mt-1.5">
                  <button
                    onClick={() => copy([v.channels?.facebook?.title, v.channels?.facebook?.body,
                      (v.channels?.facebook?.hashtags || []).map((h: string) => (h.startsWith('#') ? h : '#' + h)).join(' ')]
                      .filter(Boolean).join('\n\n'))}
                    className="text-[11px] px-2 py-1 rounded border border-gray-700 text-gray-300 hover:bg-white/5"
                  >
                    <Copy className="w-3 h-3 inline mr-1" />Copy
                  </button>
                  {v.channels.facebook.title && (
                    <button
                      onClick={() => setOverlayText(String(v.channels?.facebook?.title || '').slice(0, 60))}
                      className="text-[11px] px-2 py-1 rounded border border-gray-700 text-gray-300 hover:bg-white/5"
                    >
                      Use as overlay
                    </button>
                  )}
                </div>
              </div>
            )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
