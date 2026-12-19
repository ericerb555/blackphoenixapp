/**
 * Where the two photographs go, and how big the words are.
 *
 * WHY THE GEOMETRY IS A SEPARATE, PURE MODULE
 *
 * The drawing half needs a browser — a canvas, a loaded `Image`, real pixels —
 * and nothing in a browser can be asserted by the test runner. The deciding
 * half needs none of that: given two photographs' dimensions, a layout and an
 * output size, where each one sits is arithmetic. Split that way, the rules
 * that actually go wrong can be pinned:
 *
 *   a photograph is never stretched, only cropped
 *   nothing is drawn outside the canvas
 *   the two panes are the same size as each other, so neither looks favoured
 *   a label always has room for its text
 *
 * The same split as `quotePdfSelection` from the quote PDF, and for the same
 * reason: a mistake here ships a distorted photograph of somebody's house to
 * every follower the company has.
 *
 * WHAT IT WILL NOT DO
 *
 * It does not touch the photographs themselves. A before-and-after is evidence
 * — the one piece of marketing a construction company has that a customer can
 * check against their own memory of the room — so the AFTER is the AFTER, and
 * nothing here crops it to flatter, warps it to match, or invents a pixel.
 * Cropping to a common aspect is applied to both panes identically, and
 * stretching is never an option: a letterboxed photograph is honest, a
 * stretched one is a lie.
 *
 * FILL WAS THE ONLY OPTION UNTIL 2026-12-19, AND THAT WAS THE BUG
 *
 * This file used to say a letterboxed photo "is honest but ugly" and offered
 * only `cover`. Eric: *"right now they are to zoomed in and i cant change
 * it"* — and on a 0.49-aspect pane a phone photograph loses nearly two thirds
 * of its width to the fill crop before anybody touches a control. Ugly beats
 * amputated, so fitting the whole frame inside the pane is now reachable; see
 * `containZoom` and `fitInPane`. The space it leaves is filled by the renderer
 * with the brand colour, which is Eric's own answer to what belongs there.
 */

export type BeforeAfterLayout =
  | 'side-by-side'
  | 'horizontal-split'
  | 'vertical-split'
  | 'diagonal'
  | 'framed'
  | 'luxury'
  | 'full-bleed'
  | 'collage';

export type BeforeAfterSize = 'square' | 'portrait' | 'story';

export interface Size { width: number; height: number }

/** The export sizes the brief asks for, by the name a person uses for them. */
export const OUTPUT_SIZES: Record<BeforeAfterSize, Size & { label: string; use: string }> = {
  square: { width: 1080, height: 1080, label: '1080 × 1080', use: 'Feed post' },
  portrait: { width: 1080, height: 1350, label: '1080 × 1350', use: 'Portrait post' },
  story: { width: 1080, height: 1920, label: '1080 × 1920', use: 'Stories and Reels' },
};

export interface Rect { x: number; y: number; width: number; height: number }

/** One photograph's placement: what to take from it, and where it lands. */
export interface Pane {
  /** The part of the SOURCE image to read — the crop. */
  source: Rect;
  /** Where it lands on the canvas. */
  dest: Rect;
  /**
   * The whole pane, which `dest` equals unless the photograph is zoomed out to
   * fit inside it. Present so the renderer fills the leftover space rather than
   * leaving whatever was on the canvas showing through.
   */
  cell?: Rect;
  /** 'before' or 'after', so the renderer knows which label to draw. */
  role: 'before' | 'after';
}

export interface LabelBox extends Rect {
  text: string;
  /** Point size for the label text, scaled to the canvas rather than fixed. */
  fontSize: number;
  align: 'left' | 'center';
}

export interface BrandBar extends Rect {
  /** Height reserved for the brand strip. Zero when branding is switched off. */
  fontSize: number;
}

export interface Composition {
  canvas: Size;
  panes: Pane[];
  labels: LabelBox[];
  /** Null when the design carries no brand strip (full-bleed, for instance). */
  brand: BrandBar | null;
  /** Where the split runs, for the layouts that draw one. */
  divider: { kind: 'none' | 'vertical' | 'horizontal' | 'diagonal'; width: number };
  /** Padding the design uses, exposed so the renderer draws the same frame. */
  padding: number;
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * The biggest centred crop of `source` with the target's aspect ratio.
 *
 * Centre-weighted on purpose. A before-and-after is almost always two
 * photographs of the same room taken from the same doorway, so the subject is
 * in the middle of both; cropping from a corner would shift one pane relative
 * to the other and make the comparison dishonest in a way nobody could see.
 */
export function coverCrop(source: Size, target: Size): Rect {
  const sw = Math.max(1, Number(source.width) || 1);
  const sh = Math.max(1, Number(source.height) || 1);
  const tw = Math.max(1, Number(target.width) || 1);
  const th = Math.max(1, Number(target.height) || 1);

  const sourceAspect = sw / sh;
  const targetAspect = tw / th;

  if (sourceAspect > targetAspect) {
    // Source is wider: take a full-height slice from the middle.
    const width = sh * targetAspect;
    return { x: round((sw - width) / 2), y: 0, width: round(width), height: round(sh) };
  }
  // Source is taller: take a full-width slice from the middle.
  const height = sw / targetAspect;
  return { x: 0, y: round((sh - height) / 2), width: round(sw), height: round(height) };
}

/**
 * How a photograph is framed inside its pane.
 *
 * Eric: "i need to be able to zoom in and out on the picture i uploaded to
 * make is look correct."
 *
 * `coverCrop` takes the biggest CENTRED crop, which is right most of the time
 * and wrong exactly when it matters — the new worktop is along the bottom edge,
 * the damage is off to one side, the van is parked in half the frame. There was
 * no way to say so, so the only fix was to re-crop the photograph somewhere else
 * and upload it again.
 *
 * ZOOM IS A MULTIPLE OF "FILLS THE PANE", NOT OF THE IMAGE
 *
 * 1 is the centred crop that exactly covers the pane — what the tool did before
 * this existed, so an untouched design is unchanged to the pixel. 2 reads half
 * as much of the source in each direction, so the subject is twice the size.
 *
 * BELOW 1 IS A DIFFERENT OPERATION, WHICH IS WHY IT WAS MISSING
 *
 * The paragraph that stood here was right about the mechanism and wrong about
 * the conclusion. Dividing the crop by a zoom below 1 does produce a rectangle
 * larger than the bitmap, and `drawImage` paints that overhang as nothing — a
 * black band down the side of a photograph about to be published. So zooming
 * out cannot be a smaller crop.
 *
 * It is a smaller DESTINATION instead: the source stops changing once the whole
 * frame is in view, and the drawn picture shrinks inside its pane, leaving space
 * the renderer mattes. `fitInPane` holds both regimes and `containZoom` is the
 * floor — the point where nothing further is left to reveal.
 *
 * OFFSETS ARE FRACTIONS OF THE SLACK, NOT PIXELS
 *
 * -1 is hard against one edge, 0 centred, +1 hard against the other. That makes
 * them meaningful without knowing the image's dimensions, which is what lets one
 * slider serve a phone photograph and a wide-angle shot — and what keeps a
 * saved design correct if the same framing is ever applied to a re-uploaded
 * version of the same picture at another resolution. At zoom 1 along the axis
 * with no slack, the offset has nothing to move and is ignored rather than
 * clamped to an edge.
 */
export interface Framing {
  /**
   * 1 = the centred crop that covers the pane. Down to `containZoom` the whole
   * photograph is shown, mattted inside the pane; up to `MAX_ZOOM` it crops in.
   */
  zoom: number;
  /** -1 … 1 across the slack. 0 is centred. */
  offsetX: number;
  offsetY: number;
}

export const NO_FRAMING: Framing = { zoom: 1, offsetX: 0, offsetY: 0 };

/** How far in somebody may go. Past this a 1080px pane is reading a 135px strip. */
export const MAX_ZOOM = 8;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * The zoom at which the WHOLE photograph fits inside the pane.
 *
 * Eric, 2026-12-19: *"right now they are to zoomed in and i cant change it"*.
 *
 * He was right, and it was not a broken control. Zoom 1 means `coverCrop` — the
 * largest centred crop that completely FILLS the pane — and the slider was
 * `min={1}`, so every value it could produce cropped in harder than the default.
 * There was no number anywhere in the range that showed more of the photograph.
 *
 * The arithmetic of how bad that is: side-by-side on a square canvas gives each
 * pane about 530×1080, an aspect of 0.49. A 4:3 photograph off a phone is 1.33,
 * so the fill crop keeps a full-height slice about 37% of the photograph's width
 * and discards nearly two thirds of it — before anybody touches a slider.
 *
 * This returns the other end of the range: the scale, relative to the fill
 * crop, at which the whole frame is visible. Always ≤ 1, and exactly 1 when the
 * photograph already has the pane's shape. Below it there is nothing left to
 * reveal, so it is the floor rather than an arbitrary minimum.
 */
export function containZoom(source: Size, target: Size): number {
  const sw = Math.max(1, Number(source.width) || 1);
  const sh = Math.max(1, Number(source.height) || 1);
  const tw = Math.max(1, Number(target.width) || 1);
  const th = Math.max(1, Number(target.height) || 1);
  const cover = Math.max(tw / sw, th / sh);
  const contain = Math.min(tw / sw, th / sh);
  if (!Number.isFinite(cover) || cover <= 0) return 1;
  /*
   * FLOORED, NOT ROUNDED, and to more places than a slider needs.
   *
   * Rounding to two decimals rounds UP half the time, and a fit zoom a
   * ten-thousandth above the true ratio makes the drawn picture a fraction
   * wider than its pane — which sends that axis down the crop branch in
   * `fitInPane` and quietly shaves a few pixels off the edge of a photograph
   * the person just asked to see all of. The test caught it reading 3008 of
   * 3024 pixels.
   */
  return Math.floor(clamp(contain / cover, 0.05, 1) * 10000) / 10000;
}

/**
 * Framing for both photographs, fitted and matched to each other.
 *
 * Eric, 2026-12-19, asked for *"an agent to build out the two pictures so they
 * work with the layout"* and then, asked how: both panes framed automatically,
 * *"matched to each other"*.
 *
 * THIS IS ARITHMETIC, NOT A MODEL CALL. What makes the pair work is that
 * neither photograph is cut off and both present at the same scale, and both of
 * those are decided by four numbers — two photograph shapes and two pane shapes.
 * A vision model could pick which PART of a photograph matters, which is a real
 * job and a different one; nothing it could add would improve "fits, and the two
 * match", and it would cost a call and a wait per picture to arrive at the same
 * answer.
 *
 * MATCHED MEANS THE SAME ZOOM, AND THE SMALLER OF THE TWO.
 *
 * Fitting each photograph independently gives each its best framing and makes
 * the pair worse: the before ends up at one scale and the after at another, and
 * a viewer comparing them is being shown a change of lens as well as a change of
 * room. So both get `min(containZoom(before), containZoom(after))` — the zoom at
 * which the harder of the two still fits whole, which is therefore a zoom at
 * which both do.
 *
 * Offsets reset to centred. An automatic frame that also guessed at a position
 * would be overriding a decision somebody may already have made with a slider,
 * and the sliders stay authoritative — this only ever sets a starting point.
 */
export function matchedFitFraming(
  before: Size,
  after: Size,
  beforePane: Size,
  afterPane: Size,
): { before: Framing; after: Framing } {
  const zoom = Math.min(
    containZoom(before, beforePane),
    containZoom(after, afterPane),
  );
  const framing: Framing = { zoom, offsetX: 0, offsetY: 0 };
  return { before: { ...framing }, after: { ...framing } };
}

/**
 * The crop to read AND where to draw it, once zooming out is allowed.
 *
 * Two regimes, because they are genuinely different operations and pretending
 * otherwise is how this ends up with a crop rectangle reaching outside the
 * photograph:
 *
 *   zoom ≥ 1   crop into the fill crop. The pane is covered, the dest is the
 *              whole cell, and this is exactly what shipped before — same
 *              rectangle, same rounding.
 *
 *   zoom < 1   there is no smaller crop to take; the photograph is already
 *              whole. So the SOURCE stops changing and the DEST shrinks inside
 *              the cell, which is what leaves the space the matte fills.
 *
 * `cell` comes back alongside so the renderer knows the area it has to fill
 * before drawing. It is the untouched pane, so a caller that ignores it draws
 * what it always drew.
 */
export function fitInPane(
  source: Size,
  cell: Rect,
  framing?: Partial<Framing> | null,
): { source: Rect; dest: Rect; cell: Rect } {
  const paneSize = { width: cell.width, height: cell.height };
  const floor = containZoom(source, paneSize);
  const raw = Number(framing?.zoom);
  const zoom = clamp(Number.isFinite(raw) && raw > 0 ? raw : 1, floor, MAX_ZOOM);

  if (zoom >= 1) {
    return { source: framedCrop(source, paneSize, framing), dest: cell, cell };
  }

  /*
   * BELOW 1, EACH AXIS DECIDES FOR ITSELF.
   *
   * The first version of this scaled the whole picture by `zoom / containZoom`
   * and placed it centred, which is right at the fit point and wrong everywhere
   * between there and 1: the picture grows past the cell on its long axis long
   * before the short axis stops needing a matte, and the test caught it running
   * off the right-hand side of the pane.
   *
   * So the question is asked per axis, which is also the honest description of
   * what is happening. Draw the photograph at `cover × zoom`; on an axis where
   * that still overflows the cell, CROP — the pane is covered there, exactly as
   * it always was. On an axis where it falls short, MATTE — the picture is whole
   * and the leftover is brand colour. A landscape photograph in a tall pane is
   * cropped on neither and matted top and bottom; at 0.9 it is cropped left and
   * right and still matted above and below.
   */
  const sw = Math.max(1, Number(source.width) || 1);
  const sh = Math.max(1, Number(source.height) || 1);
  const coverScale = Math.max(cell.width / sw, cell.height / sh);
  const scale = coverScale * zoom;

  const offsetX = clamp(Number(framing?.offsetX) || 0, -1, 1);
  const offsetY = clamp(Number(framing?.offsetY) || 0, -1, 1);

  /** One axis: either the crop that covers it, or the matte that frames it. */
  const axis = (
    sourceLength: number,
    cellStart: number,
    cellLength: number,
    offset: number,
  ) => {
    const drawn = sourceLength * scale;
    if (drawn >= cellLength) {
      /* Still covering: read a slice, land on the whole cell. */
      const visible = Math.min(sourceLength, cellLength / scale);
      const slack = Math.max(0, sourceLength - visible);
      return {
        sourceStart: round(clamp((slack / 2) + (offset * slack) / 2, 0, slack)),
        sourceLength: round(visible),
        destStart: round(cellStart),
        destLength: round(cellLength),
      };
    }
    /* Matted: the whole of this axis is read, and it sits inside the cell. */
    const slack = cellLength - drawn;
    return {
      sourceStart: 0,
      sourceLength: round(sourceLength),
      destStart: round(cellStart + slack / 2 + (offset * slack) / 2),
      destLength: Math.max(1, round(drawn)),
    };
  };

  const x = axis(sw, cell.x, cell.width, offsetX);
  const y = axis(sh, cell.y, cell.height, offsetY);

  return {
    source: { x: x.sourceStart, y: y.sourceStart, width: x.sourceLength, height: y.sourceLength },
    dest: { x: x.destStart, y: y.destStart, width: x.destLength, height: y.destLength },
    cell,
  };
}

/**
 * The crop to read, given a zoom and a position.
 *
 * With `NO_FRAMING` this is `coverCrop` exactly — same rectangle, same rounding
 * — which is the property that makes it safe to route every existing design
 * through it.
 */
export function framedCrop(source: Size, target: Size, framing?: Partial<Framing> | null): Rect {
  const base = coverCrop(source, target);

  const zoomRaw = Number(framing?.zoom);
  const zoom = clamp(Number.isFinite(zoomRaw) && zoomRaw > 0 ? zoomRaw : 1, 1, MAX_ZOOM);

  const offsetXRaw = Number(framing?.offsetX);
  const offsetYRaw = Number(framing?.offsetY);
  const offsetX = clamp(Number.isFinite(offsetXRaw) ? offsetXRaw : 0, -1, 1);
  const offsetY = clamp(Number.isFinite(offsetYRaw) ? offsetYRaw : 0, -1, 1);

  const sw = Math.max(1, Number(source.width) || 1);
  const sh = Math.max(1, Number(source.height) || 1);

  /*
   * Zooming reads LESS of the source, which is why it divides. A width of at
   * least one pixel, because a crop of zero paints nothing and `drawImage`
   * will not complain about it.
   */
  const width = Math.max(1, base.width / zoom);
  const height = Math.max(1, base.height / zoom);

  /*
   * The room left over on each axis, which is what an offset moves within.
   *
   * On the axis `coverCrop` already trimmed there is slack even at zoom 1 —
   * that is the part of the photograph the centred crop threw away, and being
   * able to reach it is most of the point of this. On the other axis there is
   * no slack until the zoom creates some.
   */
  const slackX = Math.max(0, sw - width);
  const slackY = Math.max(0, sh - height);

  /*
   * Centre first, then move by the offset. Expressed as the midpoint plus half
   * the slack so that +1 lands exactly on the far edge and never past it — the
   * clamps below are a belt, not the mechanism.
   */
  const x = (sw - width) / 2 + (offsetX * slackX) / 2;
  const y = (sh - height) / 2 + (offsetY * slackY) / 2;

  return {
    x: round(clamp(x, 0, slackX)),
    y: round(clamp(y, 0, slackY)),
    width: round(width),
    height: round(height),
  };
}

export interface CompositionOptions {
  layout: BeforeAfterLayout;
  size: BeforeAfterSize;
  before: Size;
  after: Size;
  /** How each photograph is framed in its pane. Absent means centred, unzoomed. */
  beforeFraming?: Partial<Framing> | null;
  afterFraming?: Partial<Framing> | null;
  /** Off for a design that is all photograph. */
  showLabels?: boolean;
  /** Off when the Content Center's own branding controls say so. */
  showBrand?: boolean;
  beforeLabel?: string;
  afterLabel?: string;
}

/**
 * The design, as rectangles.
 *
 * Every number is derived from the canvas rather than fixed, so the same
 * layout works at 1080 square and 1080x1920 without a second set of
 * constants — and so a future export size needs no changes here at all.
 */
export function composeBeforeAfter(opts: CompositionOptions): Composition {
  const canvas = OUTPUT_SIZES[opts.size] || OUTPUT_SIZES.square;
  const W = canvas.width;
  const H = canvas.height;

  const showLabels = opts.showLabels !== false;
  const showBrand = opts.showBrand !== false;
  const beforeText = (opts.beforeLabel || 'BEFORE').slice(0, 24);
  const afterText = (opts.afterLabel || 'AFTER').slice(0, 24);

  /* Proportional throughout: 3% of the short edge reads the same at every size. */
  const unit = Math.min(W, H);
  const padding = opts.layout === 'full-bleed' ? 0 : round(unit * 0.035);
  const brandHeight = showBrand && opts.layout !== 'full-bleed' ? round(unit * 0.11) : 0;
  const labelFont = round(unit * 0.045);
  const divider = round(unit * 0.008);

  const body: Rect = {
    x: padding,
    y: padding,
    width: round(W - padding * 2),
    height: round(H - padding * 2 - brandHeight),
  };

  const panes: Pane[] = [];
  let dividerKind: Composition['divider']['kind'] = 'none';

  const place = (dest: Rect, role: 'before' | 'after', source: Size) => {
    /*
     * Each photograph carries its own framing, because the two are rarely
     * wrong in the same way — the before is a wide shot of the whole room and
     * the after is the detail somebody actually wants seen.
     */
    const framing = role === 'before' ? opts.beforeFraming : opts.afterFraming;
    /*
     * `fitInPane` rather than `framedCrop`, so a zoom below 1 shrinks the
     * drawn picture inside the cell instead of being clamped away. At zoom 1
     * and above the two are the same rectangle.
     */
    const fitted = fitInPane(source, dest, framing);
    panes.push({
      source: fitted.source,
      dest: fitted.dest,
      cell: fitted.cell,
      role,
    });
  };

  switch (opts.layout) {
    /**
     * Two panes side by side. The default, and the one people mean when they
     * say "before and after" — the eye compares left to right without being
     * asked to remember anything.
     */
    case 'side-by-side':
    case 'framed':
    case 'luxury': {
      const gap = opts.layout === 'framed' ? round(unit * 0.02) : divider;
      const paneWidth = round((body.width - gap) / 2);
      place({ x: body.x, y: body.y, width: paneWidth, height: body.height }, 'before', opts.before);
      place({ x: round(body.x + paneWidth + gap), y: body.y, width: paneWidth, height: body.height }, 'after', opts.after);
      dividerKind = 'vertical';
      break;
    }

    /** Stacked. Reads better on a tall canvas, where two columns are slivers. */
    case 'horizontal-split': {
      const paneHeight = round((body.height - divider) / 2);
      place({ x: body.x, y: body.y, width: body.width, height: paneHeight }, 'before', opts.before);
      place({ x: body.x, y: round(body.y + paneHeight + divider), width: body.width, height: paneHeight }, 'after', opts.after);
      dividerKind = 'horizontal';
      break;
    }

    /**
     * Both photographs full size, one clipped to each half of a straight
     * seam — the "slider" look, without the slider.
     */
    case 'vertical-split': {
      place({ x: body.x, y: body.y, width: body.width, height: body.height }, 'before', opts.before);
      place({ x: body.x, y: body.y, width: body.width, height: body.height }, 'after', opts.after);
      dividerKind = 'vertical';
      break;
    }

    /** The same, cut on the diagonal. The renderer does the clipping. */
    case 'diagonal': {
      place({ x: body.x, y: body.y, width: body.width, height: body.height }, 'before', opts.before);
      place({ x: body.x, y: body.y, width: body.width, height: body.height }, 'after', opts.after);
      dividerKind = 'diagonal';
      break;
    }

    /** One photograph, edge to edge. The AFTER, because that is the point. */
    case 'full-bleed': {
      place({ x: 0, y: 0, width: W, height: H }, 'after', opts.after);
      break;
    }

    /**
     * A large AFTER with the BEFORE inset in the corner — the shape a
     * completion announcement usually takes, where the finished room is the
     * subject and the before is the evidence.
     */
    case 'collage': {
      place({ x: body.x, y: body.y, width: body.width, height: body.height }, 'after', opts.after);
      const inset = round(body.width * 0.32);
      place({
        x: round(body.x + body.width - inset - padding),
        y: round(body.y + body.height - round(inset * 0.75) - padding),
        width: inset,
        height: round(inset * 0.75),
      }, 'before', opts.before);
      break;
    }
  }

  /**
   * A label sits inside its own pane, never over the seam.
   *
   * Over the seam it lands on whichever photograph happens to be lighter and
   * becomes unreadable on half the jobs. Inside the pane the renderer can put
   * a plate behind it and know how wide that plate needs to be.
   */
  const labels: LabelBox[] = [];
  if (showLabels) {
    for (const pane of panes) {
      const text = pane.role === 'before' ? beforeText : afterText;
      const boxHeight = round(labelFont * 1.9);
      const boxWidth = round(Math.max(labelFont * 3.2, text.length * labelFont * 0.72));
      labels.push({
        text,
        fontSize: labelFont,
        align: 'center',
        x: round(pane.dest.x + labelFont * 0.6),
        y: round(pane.dest.y + pane.dest.height - boxHeight - labelFont * 0.6),
        width: Math.min(boxWidth, round(pane.dest.width - labelFont * 1.2)),
        height: boxHeight,
      });
    }
  }

  return {
    canvas: { width: W, height: H },
    panes,
    labels,
    brand: brandHeight > 0
      ? {
        x: 0,
        y: round(H - brandHeight),
        width: W,
        height: brandHeight,
        fontSize: round(brandHeight * 0.3),
      }
      : null,
    divider: { kind: dividerKind, width: divider },
    padding,
  };
}

/** Every layout, with the name and the sentence a person needs to choose one. */
export const LAYOUTS: Array<{ id: BeforeAfterLayout; name: string; note: string }> = [
  { id: 'side-by-side', name: 'Side by side', note: 'The classic. Left to right, nothing to remember.' },
  { id: 'horizontal-split', name: 'Stacked', note: 'One above the other — better on a tall canvas.' },
  { id: 'vertical-split', name: 'Straight seam', note: 'One image cut down the middle, slider style.' },
  { id: 'diagonal', name: 'Diagonal', note: 'The same cut on an angle. More movement.' },
  { id: 'framed', name: 'Framed', note: 'Side by side with a wider gutter and a border.' },
  { id: 'luxury', name: 'Luxury showcase', note: 'Side by side, dark ground, generous type.' },
  { id: 'full-bleed', name: 'Full transformation', note: 'The finished room, edge to edge.' },
  { id: 'collage', name: 'Completion announcement', note: 'The after, with the before inset as evidence.' },
];
