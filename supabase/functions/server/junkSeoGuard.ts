/**
 * What a junk-removal page written by a model is allowed to say.
 *
 * Eric, 2026-12-02: "can we create an ai agent to promote the junk removal and
 * pricing tool?" — then "promot", correcting it to promote.
 *
 * WHY THIS IS A GUARD AND NOT A NEW AGENT
 *
 * He already owns the engine. `seo-engine.tsx` discovers keywords, writes
 * articles with an SEO score, keeps a draft → scheduled → published queue and
 * tracks AI visibility. It has never been run: zero keywords, zero articles,
 * zero settings in production on 2026-12-02. Building a second agent beside an
 * unused one is how you get two things that half-work.
 *
 * What the engine does not know is the one thing that makes it worth running
 * here: that the point of every page is to get somebody to the instant pricer,
 * and that there are three sentences it must never write.
 *
 * THE THREE THINGS A PAGE MUST NOT DO
 *
 *   state a price      The pricer is the only thing allowed to quote. A figure
 *                      in an article is a promise made to a customer by a
 *                      model, on a page Eric did not read first. This is the
 *                      same rule `trash-estimator` already follows — it is
 *                      "never asked for a price; trashTakeoff.ts does the
 *                      money" — and the rates it would be guessing at moved as
 *                      recently as 00:13 this morning.
 *
 *   invent proof       No reviews, no star ratings, no "voted best", no
 *                      testimonial from a named customer. Those are claims
 *                      about the world that nobody can check, and an invented
 *                      one is worse than nothing: it is the fabricated-figures
 *                      fault that got the demo alerts deleted, pointed at the
 *                      public.
 *
 *   promise the day    "Same day", "within 24 hours", "guaranteed". Whether a
 *                      truck can be somewhere tomorrow depends on the crew and
 *                      the dump run, and a page cannot know. Breaking it is a
 *                      refund conversation; not saying it costs nothing.
 *
 * AND THE ONE THING IT MUST DO: link the pricer. A page about junk removal
 * that gives the reader nowhere to go is content for its own sake.
 *
 * Pure. The route does the reading, the model does the writing, and this says
 * yes or no.
 */

/** Where every one of these pages has to end up. */
export const PRICER_PATH = '/junk-pricer';

export type ProblemKind =
  | 'no-pricer-link'
  | 'states-a-price'
  | 'invents-proof'
  | 'promises-timing'
  | 'outside-service-area'
  | 'too-thin';

export interface Problem {
  kind: ProblemKind;
  /** What to tell whoever has to fix it — the offending words where there are any. */
  detail: string;
}

export interface PageDraft {
  title?: unknown;
  body?: unknown;
  town?: unknown;
  zip?: unknown;
}

export interface AreaCheck {
  /** Miles from the company's own address, by the same measure that charges travel. */
  milesFromBase?: number | null;
  /** The configured radius. Salem NH is set to 55 on 2026-12-02. */
  radiusMiles?: number | null;
}

const str = (v: unknown): string => String(v ?? '').trim();

/**
 * A money figure, in the forms a model actually writes.
 *
 * `$149`, `$1,200`, `149 dollars`, `starting at 99`. Deliberately broad: a
 * false positive costs a rewrite, and a missed one is a price on a public page.
 */
const PRICE_SHAPES: RegExp[] = [
  /*
   * The WHOLE figure, not its first digit. `/\$\s?\d/` matched and then
   * reported `"$4"` out of `$450`, so the refusal named a number that was not
   * on the page — which is the sort of detail that makes somebody distrust the
   * message rather than fix the page.
   */
  /\$\s?\d[\d,]*(?:\.\d+)?/,
  /\b\d[\d,]*\s*(?:dollars|usd|bucks)\b/i,
  /\b(?:starting|starts|from|as low as|only|just)\s+(?:at\s+)?\d/i,
  /\bper\s+(?:yard|load|truck|item|ton)\s+(?:for\s+)?\d/i,
];

/** Claims about how good we are that nobody can check. */
const PROOF_SHAPES: RegExp[] = [
  /\b\d(?:\.\d)?\s*(?:\/\s*5|stars?|-star)\b/i,
  /\b(?:voted|rated|ranked|award[- ]winning|number one)\b/i,
  /*
   * `#1` on its own, WITHOUT a leading `\b`. A word boundary needs a word
   * character on one side, and `#` is not one — so `/\b#\s?1/` could never
   * match "The #1 choice in Salem", which is exactly the claim this is for.
   */
  /#\s?1\b/,
  /\b(?:hundreds|thousands|dozens)\s+of\s+(?:happy|satisfied|five|5)/i,
  /\b(?:reviews?|testimonials?)\b/i,
  /\b(?:trusted by|loved by)\s+\d/i,
];

/** Promises about when a truck turns up. */
const TIMING_SHAPES: RegExp[] = [
  /\bsame[- ]day\b/i,
  /\bwithin\s+\d+\s*(?:hours?|hrs?|days?)\b/i,
  /\b(?:next[- ]day|overnight)\b/i,
  /\bguarantee(?:d|s)?\b/i,
  /\b24\s*\/\s*7\b/,
];

const firstMatch = (text: string, shapes: RegExp[]): string | null => {
  for (const shape of shapes) {
    const hit = shape.exec(text);
    if (hit) return hit[0].trim();
  }
  return null;
};

/** Does the page send the reader to the tool? */
export function linksToPricer(body: unknown): boolean {
  return str(body).includes(PRICER_PATH);
}

/** The price it should not have quoted, or null. */
export function quotedPrice(body: unknown): string | null {
  return firstMatch(str(body), PRICE_SHAPES);
}

/** The claim it should not have made, or null. */
export function inventedProof(body: unknown): string | null {
  return firstMatch(str(body), PROOF_SHAPES);
}

/** The promise it should not have made, or null. */
export function promisedTiming(body: unknown): string | null {
  return firstMatch(str(body), TIMING_SHAPES);
}

/**
 * Is this somewhere we actually go?
 *
 * Answered by the same measure that charges for the drive — `milesBetween` off
 * `zipCentroid`, against the configured radius — rather than by a list of town
 * names somebody typed. A page inviting a town we will not drive to is an
 * advert for a refusal.
 *
 * UNKNOWN IS ALLOWED. A ZIP the geocoder has not seen yet gives null miles,
 * and refusing on that would make the whole thing depend on a third party
 * being up. The office sees the town on the draft either way.
 */
export function withinServiceArea(area: AreaCheck | null | undefined): boolean {
  const miles = Number(area?.milesFromBase);
  const radius = Number(area?.radiusMiles);
  if (!Number.isFinite(miles) || !Number.isFinite(radius) || radius <= 0) return true;
  return miles <= radius;
}

export interface Verdict {
  ok: boolean;
  problems: Problem[];
}

/**
 * Everything wrong with this page, or nothing.
 *
 * ALL the problems rather than the first: whoever is fixing a draft wants the
 * list, and a model being asked to rewrite does better with every fault than
 * with one at a time. That is the opposite of `readAnonContact`, which reports
 * one at a time because a person is filling in a form field by field — the
 * reader is different, so the rule is.
 */
export function verdictFor(draft: PageDraft, area?: AreaCheck | null): Verdict {
  const body = str(draft?.body);
  const problems: Problem[] = [];

  /*
   * Thin first, because everything below is a search through text and a
   * two-line page fails all of them for the same uninteresting reason.
   */
  if (body.length < 400) {
    problems.push({
      kind: 'too-thin',
      detail: `${body.length} characters. A page this short ranks for nothing and reads as filler.`,
    });
  }

  if (!linksToPricer(body)) {
    problems.push({
      kind: 'no-pricer-link',
      detail: `Nothing links to ${PRICER_PATH}. The page exists to get somebody to the pricer.`,
    });
  }

  const price = quotedPrice(body);
  if (price) {
    problems.push({
      kind: 'states-a-price',
      detail: `Quotes a figure ("${price}"). Only the pricer may quote — the rates moved this morning.`,
    });
  }

  const proof = inventedProof(body);
  if (proof) {
    problems.push({
      kind: 'invents-proof',
      detail: `Claims something nobody can check ("${proof}").`,
    });
  }

  const timing = promisedTiming(body);
  if (timing) {
    problems.push({
      kind: 'promises-timing',
      detail: `Promises when ("${timing}"). A page cannot know what the crew and the dump run allow.`,
    });
  }

  if (!withinServiceArea(area)) {
    problems.push({
      kind: 'outside-service-area',
      detail: `${str(draft?.town) || 'That town'} is ${Number(area?.milesFromBase)} miles out, past the `
        + `${Number(area?.radiusMiles)}-mile radius. Inviting it is an advert for a refusal.`,
    });
  }

  return { ok: problems.length === 0, problems };
}

/**
 * The line a page should end on, built rather than left to the model.
 *
 * The model writes prose; the call to action is a URL and a sentence that has
 * to be exactly right, so code owns it. Same division as everywhere else here:
 * the model observes and writes, code decides anything that has to be true.
 */
export function pricerCallToAction(siteUrl: string, town?: unknown): string {
  const base = str(siteUrl).replace(/\/+$/, '');
  const where = str(town);
  const lead = where
    ? `Clearing out a place in ${where}?`
    : 'Clearing a place out?';
  return `${lead} Photograph the pile and get a price back in about a minute — `
    + `no account needed, no visit to arrange first: ${base}${PRICER_PATH}`;
}
