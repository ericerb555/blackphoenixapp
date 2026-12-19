/**
 * What a saved before-and-after design is allowed to contain.
 *
 * Eric, 2026-12-15, on finding the creator had never been run and that saving
 * it kept only a flattened PNG: *"build that"* — the spec beside the picture.
 *
 * WHY THIS IS A MODULE AND NOT A FUNCTION IN THE ROUTE
 *
 * Same reason as `quoteDeletion.ts`: a rule that lives inside a Hono handler is
 * a rule nobody can run. This one decides what survives a round trip, and the
 * way it fails is silent — a field it does not know about is a field the
 * creator will not get back, so a design reopens subtly different from the one
 * that was saved and nothing anywhere says so.
 *
 * That is not hypothetical. The first draft of this list, written from memory
 * rather than from the types, had layouts called `stacked`, `slider` and
 * `triptych` (none exist), a size called `landscape` (does not exist), and
 * treated `Placement` as `{x, y, width, height, opacity, rotation}` when it is
 * `{anchor, scale, offsetX, offsetY}` — so every logo would have come back in
 * the default corner. The accompanying test is what makes that a failure
 * instead of a surprise six weeks later.
 *
 * WHITELIST, NOT PASSTHROUGH. This arrives from a browser and is handed back to
 * a canvas renderer, so an unbounded object would be a place to park anything.
 * Numbers are clamped rather than rejected: the placements come from dragging a
 * box around a canvas, and a value past the edge means the furniture was
 * dragged off the picture — something to pull back, not a reason to lose the
 * design.
 *
 * THE VALUES BELOW MIRROR `src/app/lib/beforeAfterLayout.ts` AND
 * `beforeAfterPlacement.ts`. They are duplicated rather than imported because
 * this file runs in Deno on the edge and those are browser modules in the Vite
 * app; `tests/beforeAfterDesign.test.ts` imports both sides and fails when they
 * drift, which is the part that actually keeps them honest.
 */

export const DESIGN_LAYOUTS = [
  'side-by-side', 'horizontal-split', 'vertical-split', 'diagonal',
  'framed', 'luxury', 'full-bleed', 'collage',
] as const;

export const DESIGN_SIZES = ['square', 'portrait', 'story'] as const;

export const DESIGN_ANCHORS = [
  'top-left', 'top-center', 'top-right',
  'middle-left', 'middle-center', 'middle-right',
  'bottom-left', 'bottom-center', 'bottom-right',
] as const;

export interface CleanPlacement {
  anchor: string;
  scale: number;
  offsetX: number;
  offsetY: number;
}

export interface CleanFraming {
  zoom: number;
  offsetX: number;
  offsetY: number;
}

export interface CleanDesign {
  layout: string;
  size: string;
  beforeSrc: string;
  afterSrc: string;
  beforeFraming: CleanFraming | null;
  afterFraming: CleanFraming | null;
  beforeLabel: string;
  afterLabel: string;
  showLabels: boolean;
  showBrand: boolean;
  freeLogo: boolean;
  overlayText: string;
  projectNote: string;
  logoPlacement: CleanPlacement | null;
  textPlacement: CleanPlacement | null;
  bannerPlacement: CleanPlacement | null;
  bannerName: string;
}

export function clamped(value: unknown, lo: number, hi: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
}

/** One line, trimmed, capped. The caller decides the cap. */
export function text(raw: unknown, max: number): string {
  return String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * A photograph address we are willing to store and hand back to a canvas.
 *
 * https only: the gallery signs its URLs, and anything else arriving here —
 * a `data:` blob, a `javascript:` string, a private-network address — is
 * either an attempt at something or a bug, and neither should be replayed
 * into an `<img>` by a later reader.
 */
export function cleanSrc(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s || s.length > 2000) return '';
  return /^https:\/\//i.test(s) ? s : '';
}

/** `Placement` is `{ anchor, scale, offsetX, offsetY }` — the anchor is required. */
export function cleanPlacement(raw: any): CleanPlacement | null {
  if (!raw || typeof raw !== 'object') return null;
  const anchor = DESIGN_ANCHORS.includes(String(raw.anchor) as any) ? String(raw.anchor) : null;
  if (!anchor) return null;
  return {
    anchor,
    /* A scale of 0 draws nothing at all, so the floor is above zero. */
    scale: clamped(raw.scale, 0.01, 1, 0.2),
    offsetX: clamped(raw.offsetX, -1, 1, 0),
    offsetY: clamped(raw.offsetY, -1, 1, 0),
  };
}

/**
 * `Framing` is `{ zoom, offsetX, offsetY }`.
 *
 * THE FLOOR WAS 1 AND THAT WAS WRONG BY 2026-12-19.
 *
 * It was written when zoom 1 — the crop that fills the pane — was genuinely the
 * minimum the client could produce. Eric then found what that meant in practice:
 * *"they are to zoomed in and i cant change it"*. Zooming out to fit the whole
 * photograph inside its pane now goes down to `containZoom`, which is below 1
 * and depends on the photograph and the pane, so it cannot be named here.
 *
 * Left at 1, this would have accepted a fitted design, stored it as a filled
 * one, and handed it back cropped — losing the fix on the way through the save
 * it was built for, and silently.
 *
 * 0.05 rather than 0 because a zoom of zero draws a picture with no area, and
 * the client's own floor is always well above it.
 */
export function cleanFraming(raw: any): CleanFraming | null {
  if (!raw || typeof raw !== 'object') return null;
  return {
    zoom: clamped(raw.zoom, 0.05, 8, 1),
    offsetX: clamped(raw.offsetX, -1, 1, 0),
    offsetY: clamped(raw.offsetY, -1, 1, 0),
  };
}

export function cleanDesign(raw: any): CleanDesign {
  const d = raw && typeof raw === 'object' ? raw : {};
  return {
    layout: DESIGN_LAYOUTS.includes(String(d.layout) as any) ? String(d.layout) : 'side-by-side',
    size: DESIGN_SIZES.includes(String(d.size) as any) ? String(d.size) : 'square',
    beforeSrc: cleanSrc(d.beforeSrc),
    afterSrc: cleanSrc(d.afterSrc),
    beforeFraming: cleanFraming(d.beforeFraming),
    afterFraming: cleanFraming(d.afterFraming),
    beforeLabel: text(d.beforeLabel, 40),
    afterLabel: text(d.afterLabel, 40),
    showLabels: d.showLabels !== false,
    showBrand: d.showBrand !== false,
    freeLogo: d.freeLogo === true,
    overlayText: text(d.overlayText, 300),
    projectNote: text(d.projectNote, 2000),
    logoPlacement: cleanPlacement(d.logoPlacement),
    textPlacement: cleanPlacement(d.textPlacement),
    bannerPlacement: cleanPlacement(d.bannerPlacement),
    /* The banner is a local upload with no durable URL, so only its name is
       kept — enough to say "this design had a banner called X, attach it
       again" rather than pretending it will come back on its own. */
    bannerName: text(d.bannerName, 140),
  };
}
