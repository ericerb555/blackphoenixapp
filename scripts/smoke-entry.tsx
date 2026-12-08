/**
 * The page the smoke test loads. Not part of the app.
 *
 * WHY THIS EXISTS
 *
 * `vite build` proves a bundle can be produced. It does not prove a single
 * screen renders. Two failures this year got through a clean build and were
 * found by Eric using the app — a variable read before it was declared, and a
 * component using `useEffect` without importing it — because esbuild strips
 * types without reading them and never runs anything.
 *
 * So this mounts every page in the route map and reports which ones throw.
 *
 * HOW IT SURVIVES A CRASH
 *
 * Each page is wrapped in its own error boundary. Without that the first page
 * to throw takes the whole batch with it, and the run reports one failure
 * instead of the twelve that are actually there.
 *
 * WHY IT REPORTS OVER HTTP RATHER THAN INTO THE PAGE
 *
 * The first version wrote its verdict into the DOM and the runner read it back
 * with --dump-dom, which requires --virtual-time-budget to wait for the lazy
 * imports. That works until a page polls. Several of them do, quite correctly:
 * the owners' dashboard refreshes on a thirty second interval. Under virtual
 * time a repeating interval means the page is never idle, so the clock races
 * ahead firing it and the dump never happens. A batch of three reported; a
 * batch of six did not, and the culprit looked like a broken page when it was
 * a broken measurement.
 *
 * So the page posts each verdict to the runner as it lands. Real time, no
 * virtual clock, and a page that polls forever is no longer a problem — its
 * neighbours have already reported.
 */
import { Component, Suspense, useEffect, type ReactNode, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import { pageMap } from '../src/app/routes';
import { modalMap } from './smokeModals';
import { installFixtureFetch, installFixtureSession } from './smokeFixtures';
import { supabase as smokeSupabase } from '../src/app/lib/supabase';
import { AuthProvider } from '../src/app/contexts/AuthContext';
import { CompanyContextProvider } from '../src/app/contexts/CompanyContext';
import { ActiveCompanyProvider } from '../src/app/contexts/ActiveCompanyContext';
import { UserProvider } from '../src/app/lib/user-context';
import { ThemeProvider } from '../src/app/components/ThemeManager';

/*
 * THE APPLICATION'S STYLESHEET. `main.tsx` imports this and this harness did
 * not, which mattered the moment the harness started measuring layout.
 *
 * Without it every page mounts unstyled: Tailwind is absent, so `w-full` does
 * nothing and an image renders at its natural 1200px; the reset in globals.css
 * is absent, so is every breakpoint, and an `<input>` reports Chrome's UA
 * default of 13.3333px. A first --mobile sweep "found" 145 pages with fields
 * under 16px and 358 pages bleeding past the viewport. Every one was an
 * artifact of this missing line.
 *
 * It did not matter for the original job — a component throws or it does not,
 * whether or not it is styled — which is why it went unnoticed. It is fatal
 * for a layout audit, and this file's own note says why: a test that reports
 * its own missing scaffolding as broken code is worse than no test.
 */
import '../src/styles/index.css';

interface Result {
  name: string;
  status: 'ok' | 'threw' | 'hung';
  error?: string;
  /** Phone-width findings, present only on a `--mobile` sweep. See measure(). */
  mobile?: MobileFindings;
}

interface MobileFindings {
  /** Widest point of the page's own subtree, against a 390px viewport. */
  widest: number;
  /** Elements sticking out past the right edge, outside any sideways scroller. */
  bleed: number;
  /** The worst offender, named, so the finding is actionable without a rerun. */
  bleedWorst?: string;
  /** Up to eight bleeding elements, named, so a fix does not start with a hunt. */
  bleeders?: string[];
  /** Form fields under 16px — every one of these zooms iOS Safari on focus. */
  tinyFields: number;
  /** A field that does it, named. */
  tinyFieldWorst?: string;
  /** Buttons and links under 40px in either axis. */
  smallTargets: number;
  /**
   * Controls with something else painted on top of them.
   *
   * The check that was missing. On 2026-11-19 the live-chat bubble was
   * lifted 4rem on every phone page — a lift meant for the one screen with
   * a fixed bottom bar — and on /sign-up it landed on the Confirm Password
   * field, covering its show/hide toggle completely. The widget is z-9998,
   * so the toggle could not be tapped at all.
   *
   * Nothing here would have caught it. `bleed` measures the right edge,
   * `tinyFields` the font size, `smallTargets` the box — and the box was a
   * perfectly good 20x20. It was simply underneath something. Eric reported
   * it three times and two plausible causes were found, fixed and shipped
   * before anybody rendered the page at 390px.
   */
  covered: number;
  /** The control, and what is sitting on it. */
  coveredWorst?: string;
  /**
   * Pairs of controls close enough that a thumb cannot choose between them.
   *
   * THE CHECK THAT WAS MISSING, AGAIN. Eric, 2026-11-29: "when i am on mobile
   * devices the buttoms in the pipeline are not easy to use ... make sure
   * everything in the mobile version are not crowded and or to close
   * together."
   *
   * The sweep said the pipeline was clean, and it was — of everything it
   * knew how to ask. Nothing bled, nothing was covered, no field zoomed, no
   * box was under 40px. Two perfectly sized buttons two pixels apart pass
   * every one of those and are still miserable to tap, because the finger
   * lands on a ~45px contact patch and the gap decides which control it
   * hits.
   *
   * 8px is the floor, which is Material's 8dp and the loosest of the common
   * recommendations — chosen so a hit means "nobody could reasonably call
   * this spaced out" rather than "this is tighter than I would have drawn
   * it". A 0px gap is reported separately below.
   */
  crowded: number;
  /** Pairs side by side. The 390px width is real, so these are a worklist. */
  crowdedAcross: number;
  /** Pairs stacked. Height collapses in this harness, so these are candidates. */
  crowdedDown: number;
  /** The tightest pair, named with the gap, so it is actionable without a rerun. */
  crowdedWorst?: string;
  /**
   * How many controls this page actually put on screen.
   *
   * WITHOUT THIS, A PAGE THAT RENDERED NOTHING LOOKS LIKE A PAGE WITH NOTHING
   * WRONG. Every count in this report is a count of defects, so zero reads as
   * good news — and `unified-project-pipeline` and `master-schedule` both
   * reported a clean sweep while rendering no controls at all, one because
   * its toolbar needs data and one because it had not finished mounting.
   *
   * A screen with twenty buttons reporting zero of everything is not a pass,
   * it is a page the harness never saw, and the two have to be told apart
   * before anybody works a list.
   */
  controls: number;
  /**
   * Controls sharing an edge exactly.
   *
   * Counted apart from `crowded` because flush is often deliberate — a
   * segmented control, a number stepper, cells in a table — and a rule that
   * cannot tell those from two buttons jammed together would cry wolf on
   * every well-built toolbar in the app. Reported as a number to look at,
   * not as a defect.
   */
  flush: number;
}

/**
 * What a page looks like on a phone.
 *
 * MEASURED PER PAGE, NOT PER DOCUMENT, and that is the whole reason this lives
 * here rather than in the runner. A batch mounts fifteen pages stacked into one
 * document, so `document.scrollWidth` is the widest of fifteen pages and tells
 * you nothing about any of them. Every measurement below is scoped to the
 * page's own `[data-page]` subtree.
 *
 * WHAT IT DELIBERATELY DOES NOT MEASURE. Overlap between FIXED elements and
 * content. Fixed positioning is relative to the viewport, so in a stacked batch
 * every page's floating widgets pile into the same corner and would report
 * overlaps that no real visitor could ever see. Fixed-element overlap needs one
 * page per document, which is what the browser sweep is for.
 *
 * So this answers "does this page FIT and do its controls WORK at 390px",
 * which is the half that can be answered honestly for all 376 pages at once.
 */
/**
 * Does anything above this element refuse to show what spills out of it?
 *
 * `hidden` and `clip` contain as firmly as `auto` and `scroll`: an element
 * cannot drag the page sideways if an ancestor will not reveal the overflow.
 *
 * STOPS BELOW `body`, and that is the difference between a useful report and
 * a blank one. `globals.css` sets `html, body { overflow-x: clip }` under
 * 640px as a safety net, so a walk that reaches that far finds EVERY element
 * on EVERY page contained. That net is not containment, it is damage control:
 * it stops the sideways scroll by cutting the content off instead of making
 * it reachable. Something only `body` contains is still a defect.
 */
function clippedByAnAncestor(el: HTMLElement): boolean {
  let p: HTMLElement | null = el.parentElement;
  while (p && p !== document.body && p !== document.documentElement) {
    const ox = getComputedStyle(p).overflowX;
    if (ox === 'auto' || ox === 'scroll' || ox === 'hidden' || ox === 'clip') return true;
    p = p.parentElement;
  }
  return false;
}

/**
 * Is this element, or anything it sits inside, mid-transform?
 *
 * The element-only check missed the commonest case by far. A framer-motion
 * entrance — `initial={{ x: 20 }}` on a wrapper — shifts every DESCENDANT
 * right without any of them carrying a transform of their own, so each one
 * reports a right edge of 390 + however far the animation has got.
 *
 * `customer-registration` showed 25 "bleeding" elements at 409px, then 401,
 * then 396 across three runs — the whole subtree at one identical number,
 * drifting toward 390 as the animation settled. That is the signature this
 * file already names for the single-element case: a real layout bug does not
 * land on the same number everywhere, and it does not move between runs.
 *
 * Walking to the page root rather than the document: the harness's own
 * container is not transformed, and stopping there keeps this honest if a
 * future wrapper ever is.
 */
function insideATransform(el: HTMLElement, root: HTMLElement): boolean {
  let node: HTMLElement | null = el;
  while (node && node !== root) {
    if (getComputedStyle(node).transform !== 'none') return true;
    node = node.parentElement;
  }
  return false;
}

function measure(root: HTMLElement): MobileFindings {
  const vw = 390;
  let widest = 0;
  let bleed = 0;
  let bleedWorst: string | undefined;
  const bleeders: string[] = [];
  let worstRight = 0;

  const rootLeft = root.getBoundingClientRect().left;

  for (const el of Array.from(root.querySelectorAll<HTMLElement>('*'))) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;

    /*
     * FIXED ELEMENTS ARE SKIPPED, and the measurements are why.
     *
     * A fixed element is positioned against the VIEWPORT, not against this
     * page's container. Headless Edge refuses to give us a 390px viewport —
     * `--window-size=390,844` clamps to 472 — so every fixed element lands at
     * viewport-relative coordinates that have nothing to do with a phone:
     *
     *   div.fixed.top-4.right-4        reported 456 = 472 - 16  (right-4)
     *   button.fixed.bottom-6.right-6  reported 448 = 472 - 24  (right-6)
     *   div.fixed.inset-0              reported 472 = the viewport itself
     *
     * All three are arithmetic on a viewport we did not ask for, not defects.
     * On top of that, a batch stacks fifteen pages into one document, so every
     * page's fixed widgets coexist in the same corner and could not be judged
     * here even with the right viewport.
     *
     * So fixed positioning is out of scope for this sweep, and deliberately:
     * it needs one page per document at a real phone viewport, which is a
     * browser session, not this harness. What remains measured is flow
     * content against its own 390px container, which is the question this
     * harness CAN answer honestly for all 376 pages.
     *
     * AND THAT APPLIES TO THEIR DESCENDANTS TOO. Skipping only the fixed
     * element itself left the artifact one level down: the Sign In button
     * INSIDE `div.fixed.top-4.right-4` reported 456, and modal panels inside
     * `fixed inset-0` reported exactly 472 — the viewport, again. A child
     * measures against whatever its fixed ancestor was given, so the whole
     * subtree is out of scope, not just its root.
     */
    let fixedAncestor: HTMLElement | null = el;
    let viewportAnchored = false;
    while (fixedAncestor) {
      if (getComputedStyle(fixedAncestor).position === 'fixed') { viewportAnchored = true; break; }
      fixedAncestor = fixedAncestor.parentElement;
    }
    if (viewportAnchored) continue;

    /*
     * A TRANSFORMED ELEMENT IS MEASURED BY ITS LAYOUT BOX, NOT ITS RECT.
     *
     * `getBoundingClientRect` includes transforms, and this runs two frames
     * after mount — nowhere near the end of a 0.6s entry animation. Six
     * landing pages reported a button at exactly 420px, which is 390 + 30,
     * and the button is a `motion.button` with `initial={{ x: 30 }}` sliding
     * to `x: 0`. Caught in flight. It settles at 390 and was never a defect.
     *
     * `offsetWidth` ignores transforms, so for anything mid-animation the
     * question becomes "is this box wider than the screen" rather than "where
     * is it right now". That still catches an element genuinely too wide, and
     * stops reporting one that is merely in motion.
     */
    const transformed = insideATransform(el, root);
    if (transformed) {
      /*
       * CONTAINED COUNTS HERE TOO, AND NOT CHECKING IT COST 25 OF 39.
       *
       * This branch used to report and `continue`, so a transformed element
       * never reached the containment walk below — the walk written for
       * exactly this element. The advertising marquee is a list duplicated
       * so it can scroll forever: it is transformed BECAUSE it scrolls, and
       * it sits inside `overflow: hidden` BECAUSE it is a marquee. Both
       * halves of what makes it fine were what made it report.
       *
       * It came out as "div is 5622px wide (transformed)" on 25 portal and
       * landing pages — two thirds of every bleed finding, all one element,
       * none of them a defect.
       */
      if (el.offsetWidth > vw + 1 && !clippedByAnAncestor(el)) {
        bleed++;
        if (el.offsetWidth > worstRight) {
          worstRight = el.offsetWidth;
          bleedWorst = `${el.tagName.toLowerCase()} is ${el.offsetWidth}px wide (transformed)`;
        }
      }
      continue;
    }

    const right = r.right - rootLeft;
    if (right > widest) widest = right;
    if (right <= vw + 1) continue;

    /*
     * CONTAINED, AND THAT MEANS CLIPPED AS WELL AS SCROLLED.
     *
     * The first version checked only `auto` and `scroll`, and stopped walking
     * at the page root. It reported 348 of 350 pages as bleeding, every one
     * led by the same `div.flex.items-center.gap-4` at 5814px — which is the
     * advertising marquee: a list duplicated so it can scroll forever, held
     * inside an ancestor with `overflow: hidden`. Working exactly as designed.
     *
     * `hidden` and `clip` contain just as firmly as `auto` and `scroll`. An
     * element cannot drag the page sideways if ANY ancestor refuses to show
     * what spills out of it, so all four count — and the walk goes past the
     * page root, because the clipping ancestor is often the shell the page is
     * mounted into.
     *
     * BUT IT STOPS BELOW `body`, and that is the whole difference between a
     * useful report and a blank one. `globals.css` sets
     * `html, body { overflow-x: clip }` under 640px as a safety net, so if the
     * walk reaches that far EVERY element on EVERY page looks contained — a
     * second version of this reported "nothing bleeds" across all 350 pages,
     * which was as wrong as the 348 before it.
     *
     * That net is not containment, it is damage control: it stops the page
     * scrolling sideways by HIDING what spills, so the content is cut off
     * instead of reachable. Something only `body` contains is still a defect,
     * and this is the check that has to find it.
     */
    if (clippedByAnAncestor(el)) continue;

    bleed++;
    /*
     * EVERY BLEEDER, NOT JUST THE WIDEST.
     *
     * `bleedWorst` alone named one element per page, so fixing a page meant
     * guessing which component held it and grepping for a class name — on
     * `portal-global-settings` that was a chain of three files before the
     * input turned up. Twenty-five bleeding elements and one clue between
     * them. Eric asked for an audit of every page followed by the fixes;
     * the audit is only actionable if it says where to look.
     *
     * Capped at eight because a page bleeding more than that has one cause,
     * not eight, and the list is for finding it rather than enumerating it.
     */
    const named = `${el.tagName.toLowerCase()}${
      el.className && typeof el.className === 'string'
        ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.')
        : ''
    } reaches ${Math.round(right)}px`;
    if (bleeders.length < 8) bleeders.push(named);
    if (right > worstRight) {
      worstRight = right;
      bleedWorst = named;
    }
  }

  let tinyFields = 0;
  let tinyFieldWorst: string | undefined;
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('input,select,textarea'))) {
    const r = el.getBoundingClientRect();
    if (r.width === 0) continue;
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (!(size < 16)) continue;
    tinyFields++;
    if (!tinyFieldWorst) {
      const ph = (el as HTMLInputElement).placeholder || el.getAttribute('name') || '';
      tinyFieldWorst = `${el.tagName.toLowerCase()}${ph ? ` "${ph.slice(0, 30)}"` : ''} at ${size}px`;
    }
  }

  let smallTargets = 0;
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('button,a,[role="button"]'))) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.height < 40 || r.width < 40) smallTargets++;
  }

  /*
   * CAN IT ACTUALLY BE TAPPED?
   *
   * `elementFromPoint` at the control's centre answers the real question,
   * which comparing rectangles does not: a rectangle tells you two things
   * occupy the same space, hit-testing tells you which one the finger gets.
   * It is what proved the chat-bubble defect — the point in the middle of
   * the password toggle returned the bubble.
   *
   * WHY THE NESTING CHECKS MATTER. A control almost always sits inside
   * wrappers and often contains an icon, so the hit is rarely the control
   * itself. Anything that is the control, inside it, or an ancestor of it
   * is the control for this purpose; only an element from somewhere else in
   * the tree counts as covering it.
   *
   * AND THE HIT HAS TO BELONG TO THIS PAGE, WHICH IS THE WHOLE TRAP.
   *
   * A batch stacks fifteen pages into one document, so `elementFromPoint`
   * answers for the topmost element anywhere in that pile — usually a
   * different page sitting over this one. The first run of this check
   * reported 17 pages with buried controls, and its own output gave it away:
   * "button 'Sign In' is under Sign In", two pages’ identical buttons on top
   * of each other. Every one of those was an artefact of the harness.
   *
   * So a hit outside this page’s own subtree is discarded. The cost is real
   * and worth stating: a body-level floating widget — the live-chat bubble,
   * for instance — is outside every page root, so this check would NOT have
   * caught the defect described above. It catches overlaps WITHIN a page.
   * Catching a global overlay needs one page per document, which this
   * harness is deliberately not built for.
   *
   * AND IT MEASURES MID-ANIMATION, SO TREAT A HIT AS A CANDIDATE.
   *
   * The measurement runs two animation frames after mount, which is after
   * layout and well before a framer-motion entrance has settled. A page
   * whose sections animate in with a y offset will report controls sliding
   * under each other that are nowhere near each other a moment later —
   * `contractor-network-landing-page` does exactly this, and its "covered"
   * button measures 30px tall where its own `py-4` would make it about
   * 62px, which is the giveaway that nothing had finished moving.
   *
   * So confirm a hit before acting on it: re-run the page on its own with
   * --only and --batch 1, and check the geometry is stable.
   */
  let covered = 0;
  let coveredWorst: string | undefined;
  const CONTROLS = 'button,a,input,select,textarea,[role="button"]';
  for (const el of Array.from(root.querySelectorAll<HTMLElement>(CONTROLS))) {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    /* Off-screen controls cannot be hit-tested; the answer would be null. */
    if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight) continue;

    const hit = document.elementFromPoint(cx, cy);
    if (!hit || hit === el || el.contains(hit) || hit.contains(el)) continue;
    /* Another page in the stack, not a defect on this one. See above. */
    if (!root.contains(hit)) continue;

    covered++;
    if (!coveredWorst) {
      const name = (el as HTMLInputElement).placeholder
        || el.getAttribute('aria-label')
        || (el.textContent || '').trim().slice(0, 24)
        || el.getAttribute('name') || '';
      const by = (hit as HTMLElement).getAttribute?.('aria-label')
        || (hit.textContent || '').trim().slice(0, 24)
        || hit.tagName.toLowerCase();
      /* Coordinates, so the finding can be acted on without a rerun — the
         same reason `bleedWorst` names its element and its width. */
      const hr = (hit as HTMLElement).getBoundingClientRect();
      coveredWorst = `${el.tagName.toLowerCase()}${name ? ` "${name}"` : ''}`
        + ` at ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`
        + ` is under ${by} at ${Math.round(hr.left)},${Math.round(hr.top)} ${Math.round(hr.width)}x${Math.round(hr.height)}`;
    }
  }

  /**
   * HOW CLOSE TWO CONTROLS ARE TO EACH OTHER.
   *
   * Only pairs that actually sit side by side are compared: boxes that
   * overlap on one axis, measured on the other. Two buttons in different
   * columns of the page are not neighbours however near their corners come,
   * and a diagonal gap is not what a thumb runs into.
   *
   * Nesting is skipped — a button inside a link is one control with two
   * elements, and its "gap" is an artifact of the markup. So are hidden
   * controls, which have no box to miss.
   *
   * The loop is bounded by sorting on `top` and stopping once the second
   * element starts below the first one's bottom plus the floor: beyond that
   * nothing can be within 8px vertically, and nothing further down the page
   * can be either. That turns a quadratic scan over a few hundred controls
   * into a short one, which matters because this runs for 376 pages.
   */
  let crowded = 0;
  let crowdedAcross = 0;
  let crowdedDown = 0;
  let flush = 0;
  let crowdedWorst: string | undefined;
  let tightest = Infinity;
  const FLOOR = 8;

  const targets = Array.from(root.querySelectorAll<HTMLElement>(CONTROLS))
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.width >= 4 && r.height >= 4)
    .sort((a, b) => a.r.top - b.r.top);

  const describe = (el: HTMLElement) => {
    const name = (el as HTMLInputElement).placeholder
      || el.getAttribute('aria-label')
      || (el.textContent || '').trim().slice(0, 20)
      || el.getAttribute('name') || '';
    return `${el.tagName.toLowerCase()}${name ? ` "${name}"` : ''}`;
  };

  for (let i = 0; i < targets.length; i++) {
    const a = targets[i];
    for (let j = i + 1; j < targets.length; j++) {
      const b = targets[j];
      if (b.r.top > a.r.bottom + FLOOR) break;
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;

      const overlapsVertically = a.r.top < b.r.bottom && b.r.top < a.r.bottom;
      const overlapsHorizontally = a.r.left < b.r.right && b.r.left < a.r.right;

      let gap: number | null = null;
      if (overlapsVertically && !overlapsHorizontally) {
        gap = b.r.left >= a.r.right ? b.r.left - a.r.right : a.r.left - b.r.right;
      } else if (overlapsHorizontally && !overlapsVertically) {
        gap = b.r.top >= a.r.bottom ? b.r.top - a.r.bottom : a.r.top - b.r.bottom;
      }
      if (gap === null || gap < 0) continue;

      if (gap < 0.5) { flush++; continue; }
      if (gap >= FLOOR) continue;

      /*
       * SIDE BY SIDE IS EVIDENCE; STACKED IS A LEAD.
       *
       * The width here is real — the page is laid out in a 390px column, and
       * two buttons 4px apart across are 4px apart on a phone.
       *
       * The height is not. This harness gives a page a scroll container, not
       * a viewport, so anything laid out with `h-full`, `h-screen` or a
       * `flex-1` column collapses: `master-schedule` draws a button that its
       * own `py-3` makes about 44px tall as 26px, and the row below it lands
       * flush underneath. That is the 1px pair reported on six pages, and it
       * is the harness, not the page.
       *
       * So they are counted apart. The horizontal number is a worklist; the
       * vertical one is a list of candidates for a real device.
       */
      if (overlapsVertically) crowdedAcross++; else crowdedDown++;

      crowded++;
      /*
       * THE NAMED EXAMPLE COMES FROM THE LIST IT IS PRINTED UNDER.
       *
       * The first version tracked the tightest pair of either kind, while the
       * report counts and ranks side-by-side pairs only — so
       * `digital-products-admin` was listed under "side by side" and
       * illustrated with two buttons stacked 1px apart. A count that says one
       * thing and an example that shows another is worse than no example.
       */
      if (overlapsVertically && gap < tightest) {
        tightest = gap;
        /*
         * BOTH BOXES, not just the first one's corner.
         *
         * The first run of this check reported "Publish & Notify" 1px from a
         * search field that is plainly 33px below it in the markup — two
         * `p-4` blocks either side of a border. Without the second rect there
         * was no way to tell a real 1px gap from a measurement that had
         * picked the wrong neighbour, and a list of 623 findings is worth
         * nothing if its examples cannot be checked.
         */
        crowdedWorst = `${describe(a.el)} ${Math.round(a.r.left)},${Math.round(a.r.top)}`
          + ` ${Math.round(a.r.width)}x${Math.round(a.r.height)}`
          + ` and ${describe(b.el)} ${Math.round(b.r.left)},${Math.round(b.r.top)}`
          + ` ${Math.round(b.r.width)}x${Math.round(b.r.height)}`
          + ` are ${gap.toFixed(1)}px apart side by side`;
      }
    }
  }

  return {
    widest: Math.round(widest), bleed, bleedWorst, bleeders,
    tinyFields, tinyFieldWorst, smallTargets, covered, coveredWorst,
    crowded, crowdedAcross, crowdedDown, crowdedWorst, flush, controls: targets.length,
  };
}

const params = new URLSearchParams(location.search);
const from = Number(params.get('from') || 0);
const to = Number(params.get('to') || 20);

// Sorted so a batch means the same thing between runs. An unstable order makes
// "batch 7 failed" impossible to reproduce.
/**
 * Pages and modals together.
 *
 * A modal is not a page — it renders only when somebody presses a button, so
 * nothing here ever rendered one. That gap let a crash reach production on
 * 2026-09-27: a discount panel in the invoice modal read a function above the
 * line declaring it and threw on every render. Typecheck allowed it (temporal
 * dead zone is a runtime rule) and this harness never opened the modal, so
 * both checks passed and a person found it.
 *
 * They are one list rather than two runs because everything downstream —
 * batching, the error boundary, the verdict — already works per name and does
 * not care what kind of thing it mounted.
 */
const targets: Record<string, any> = { ...pageMap, ...modalMap };
const names = Object.keys(targets).sort();

/**
 * Either an explicit list of pages, or a slice of all of them.
 *
 * The list is how a pre-commit run stays fast: the runner works out which pages
 * could reach the files that changed and names only those, so a typical change
 * mounts two or three rather than three hundred and thirty.
 */
const only = (params.get('only') || '').split(',').map(s => s.trim()).filter(Boolean);
const slice = only.length
  ? only.filter(nm => nm in targets)
  : names.slice(from, to);

const verdicts = new Map<string, Result>();

/**
 * Rewrite the report.
 *
 * Anything in this batch without a verdict yet is reported as `hung` rather
 * than omitted. A page still loading when the browser gave up is a real
 * finding — it is the one that stopped the others finishing — and leaving it
 * out would hide exactly the page worth looking at.
 */
const REPORT_TO = params.get('report') || '';
/** Set by `npm run smoke -- --mobile`; turns on the phone-width measurements. */
const MOBILE = params.get('mobile') === '1';

/**
 * FIXTURES, so a list screen gets past its empty state and draws its toolbar.
 *
 * The first audit in one-page-per-document mode found 119 of 383 pages
 * rendering fewer than four controls — close to a third of the app measured
 * as an empty shell and scored as a pass. `unified-project-pipeline`, the
 * page Eric was actually complaining about, rendered none at all.
 *
 * THE FETCH FIXTURE stays `--mobile` only, and that restriction is the point.
 * The commit-time smoke test asks "does this page throw", and a page that
 * throws while handling a real fetch failure SHOULD throw there — feeding it
 * invented rows would hide the class of bug that test exists to catch. The
 * layout audit asks a different question and needs the screen populated to
 * ask it.
 *
 * THE SESSION FIXTURE IS DIFFERENT, and sharing that `if (MOBILE)` was a
 * mistake that cost this harness its most important page. It invents no rows.
 * All it says is that somebody is logged in — and these are staff screens, so
 * without it every one of them takes its signed-out branch instead of the
 * branch the commit is about.
 *
 * On `unified-dashboard` — the screen Eric lands on — that branch is not a
 * render at all. It is `window.location.href = '/login'`. So a normal sweep
 * mounted the dashboard, bailed to the login page, and recorded a pass,
 * because the verdict is posted when the component mounts without throwing
 * and the redirect happens after. Found 2026-12-02 by driving the harness by
 * hand and photographing what it had actually drawn: a password field.
 *
 * Two things followed from that, and the second is the worse one. The sweep
 * was vouching for a screen it never rendered — it could not have caught the
 * failure CLAUDE.md §12 describes, a component mounted past
 * `UnifiedDashboard`'s `if (!classicLayout)` early return, because it never
 * reached that branch. And a batch is one document, so the redirect took
 * every page mounted alongside it that had not yet reported. With `--all`
 * that is up to fourteen neighbours, counted as "did not report" with no
 * indication that another page had pulled the floor out.
 */
const restoreFetch = MOBILE ? installFixtureFetch(REPORT_TO) : null;
installFixtureSession(smokeSupabase);
void restoreFetch;

/**
 * A page that navigates the document away fails, and says so.
 *
 * The session fixture above removes the one redirect we know about. This is
 * for the next one: any page that takes the document somewhere else destroys
 * its whole batch, and until now did it silently — the neighbours just never
 * reported, which reads identically to a slow chunk.
 *
 * `sendBeacon` rather than `publish()`, because a `fetch` started during
 * unload is abandoned with the page. And reported as `threw` rather than a
 * status of its own: the runner buckets results into ok/hung/threw and prints
 * those three counts, so anything else would be dropped from the summary —
 * which is the same silence this is meant to end.
 */
addEventListener('beforeunload', () => {
  if (!REPORT_TO) return;
  const gone = `navigated away to ${location.href} — this page, or one in its batch, redirected`;
  const results: Result[] = slice.map(
    (name) => verdicts.get(name) || { name, status: 'threw', error: gone },
  );
  try {
    navigator.sendBeacon(REPORT_TO, JSON.stringify({ total: names.length, from, to, results }));
  } catch { /* nothing further is possible from here */ }
});

function publish() {
  const results: Result[] = slice.map(
    (name) => verdicts.get(name) || { name, status: 'hung' },
  );
  const payload = JSON.stringify({ total: names.length, from, to, results });

  // Into the page as well, so the harness can be opened by hand and read.
  let out = document.getElementById('smoke-results');
  if (!out) {
    out = document.createElement('pre');
    out.id = 'smoke-results';
    document.body.appendChild(out);
  }
  out.textContent = payload;

  // And back to the runner. text/plain keeps this a simple request, so no
  // preflight is needed and the runner can stay a plain HTTP listener.
  if (REPORT_TO) {
    fetch(REPORT_TO, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain' },
      body: payload,
    }).catch(() => { /* the next verdict will carry the same picture */ });
  }
}

class Catcher extends Component<{ name: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error) {
    verdicts.set(this.props.name, {
      name: this.props.name,
      status: 'threw',
      // The message alone. A stack from a dev-server bundle is mostly noise,
      // and the errors worth acting on name their own file and line.
      error: String(error?.message || error).slice(0, 300),
    });
    publish();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Records that this page got as far as committing without throwing. */
function Landed({ name }: { name: string }) {
  useEffect(() => {
    if (!verdicts.has(name)) verdicts.set(name, { name, status: 'ok' });

    /*
     * Measured one frame late, and on purpose.
     *
     * This effect runs on commit, before the browser has laid anything out, so
     * every rect would read 0 and every page would look perfect. One rAF puts
     * the measurement after layout. A second one is cheap insurance against a
     * page that sizes itself in its own effect — several here do, the canvas
     * and map pages especially.
     */
    if (MOBILE) {
      /*
       * MEASURED WHEN THE GEOMETRY STOPS MOVING, not two frames after commit.
       *
       * Two rAFs put the measurement after first layout, which is enough for a
       * static page and wrong for this one. Nearly every screen here animates
       * in through framer-motion — `initial={{ opacity: 0, y: 30 }}` and
       * friends — so two frames in, elements are still part-way through a
       * transform. Web fonts have not swapped either, and the fixture fetch
       * has not resolved, so the rows a list is about do not exist yet.
       *
       * What that produced: on 2026-12-07 five different components on five
       * different pages all reported their search input at EXACTLY 54x49, and
       * three "a control is covered" findings were chased as layout bugs. A
       * real defect does not land on the same number everywhere; a shared
       * animation start state does.
       *
       * So: wait for the fonts, then sample until two consecutive readings
       * agree. Stable usually lands on the second sample; the ceiling stops a
       * page with a looping animation from holding the sweep open. When it
       * times out the reading is still taken, because a late measurement is
       * worth more than none — it is just not promised to be settled.
       */
      void (async () => {
        const root = document.querySelector<HTMLElement>(`[data-page="${CSS.escape(name)}"]`);
        if (!root) return;

        try { await (document as any).fonts?.ready; } catch { /* no font API */ }

        const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));
        let last = JSON.stringify(measure(root));
        for (let i = 0; i < 12; i++) {
          await settle(200);
          const now = JSON.stringify(measure(root));
          if (now === last) break;
          last = now;
        }

        const v = verdicts.get(name);
        if (v) verdicts.set(name, { ...v, mobile: measure(root) });
        publish();
      })();
    }

    publish();
  });
  return null;
}

/**
 * One page, mounted in isolation.
 *
 * `Suspense` is required rather than optional: every entry in the route map is
 * a `lazy()` import, so mounting one starts a dynamic import. A module that
 * throws while loading surfaces as a rejected promise, which the boundary
 * catches — exactly the failure this is hunting.
 */
function Slot({ name, Cmp }: { name: string; Cmp: any }) {
  return (
    /*
     * On a --mobile run the container is pinned to exactly 390px.
     *
     * A batch stacks fifteen pages into ONE document, so without this the body
     * is as wide as the widest page in the batch and every `w-full` element in
     * every OTHER page inherits that width. A run without the pin reported the
     * same ~460px "bleed" on dozens of unrelated pages, with a different
     * selector each time — the signature of contamination rather than a defect,
     * because a real layout bug does not land on the same number everywhere.
     *
     * Pinned, `w-full` resolves to 390 the way it would on a phone, and only
     * content that genuinely cannot fit sticks out. overflow stays visible on
     * purpose: this container must not become the clipping ancestor that hides
     * the very thing being measured.
     */
    <div
      data-page={name}
      /*
       * `--app-header-h: 0px` because THERE IS NO APP HEADER HERE.
       *
       * The harness mounts the page component alone — no nav, no header, no
       * spacer. Nine sticky bars offset themselves by the app header's height
       * so they do not end up underneath it, and with nothing above them that
       * offset pushes the bar DOWN over the first rows of the page. Sticky
       * does not reflow its siblings, so the overlap is real geometry and the
       * covered-control check reported it faithfully: "Punch in … is under
       * Timesheet" on `employee-portal`, which cannot happen in the app.
       *
       * Chased on 2026-12-07 as a phone bug, and it was the harness. The
       * variable is set to the height the header actually has in this
       * document, which is none, so a bar meant to clear it sits where it
       * would on the real screen.
       *
       * It does NOT paper over the real defect that search found: those bars
       * were pinned at a hardcoded `top-16`, which is 4rem, while the header
       * is `calc(4rem + env(safe-area-inset-top))` — so on a notched iPhone
       * they sat about fifty pixels too high, underneath it. That is fixed in
       * `lib/underAppHeader.ts`, and is invisible here either way because a
       * headless browser has no inset.
       */
      style={MOBILE
        ? ({ width: 390, overflow: 'visible', '--app-header-h': '0px' } as CSSProperties)
        : undefined}
    >
      <Catcher name={name}>
        <Suspense fallback={null}>
          <Cmp />
          <Landed name={name} />
        </Suspense>
      </Catcher>
    </div>
  );
}

function Harness() {
  useEffect(() => { publish(); }, []);
  return (
    <>
      {slice.map((name) => (
        <Slot key={name} name={name} Cmp={targets[name]} />
      ))}
    </>
  );
}

/**
 * The same providers App wraps everything in.
 *
 * Without them seventy-six pages "failed" on a first run with "useAuth must be
 * used within an AuthProvider" — a fault in the harness, not the app. A test
 * that reports its own missing scaffolding as broken code is worse than no
 * test, because somebody spends a morning chasing it.
 */
createRoot(document.getElementById('root')!).render(
  <ThemeProvider>
    <AuthProvider>
      <UserProvider>
        <CompanyContextProvider>
          <ActiveCompanyProvider>
            <Harness />
          </ActiveCompanyProvider>
        </CompanyContextProvider>
      </UserProvider>
    </AuthProvider>
  </ThemeProvider>,
);
