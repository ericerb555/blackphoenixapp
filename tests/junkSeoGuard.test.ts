/**
 * What a model is allowed to publish about junk removal.
 *
 * Eric, 2026-12-02: "can we create an ai agent to promote the junk removal and
 * pricing tool?" He already owns the engine — `seo-engine.tsx`, never run once,
 * zero keywords and zero articles in production — so this is the guard that
 * makes running it safe rather than a second agent beside an unused one.
 *
 * The rule that matters most is the price one. `trash-estimator` is "never
 * asked for a price; trashTakeoff.ts does the money", and the rates it would
 * be guessing at moved at 00:13 this morning.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRICER_PATH, linksToPricer, quotedPrice, inventedProof, promisedTiming,
  withinServiceArea, verdictFor, pricerCallToAction,
} from '../supabase/functions/server/junkSeoGuard.ts';

/** A page that is allowed. Long enough, linked, and promising nothing. */
const good = () => ({
  title: 'Clearing out a garage in Salem, New Hampshire',
  town: 'Salem',
  zip: '03079',
  body: [
    '# Clearing out a garage in Salem',
    '',
    'A single-width garage holds more than people expect. Timber offcuts, a dead',
    'appliance, paint tins nobody can legally tip, and the boxes that came out of',
    'the loft three summers ago and never went back.',
    '',
    'What matters for getting it taken away is access and volume: whether a truck',
    'can back onto the drive, whether there are stairs, and roughly how much is',
    'actually there once the pile is pulled apart. Photographs answer all three',
    'better than a description does.',
    '',
    'Freon appliances and mattresses are charged separately because they are tipped',
    'separately. Propane cylinders and bulk solvents we cannot take at all.',
    '',
    `Photograph the pile and get a price back: https://theblackphoenixcompany.com${PRICER_PATH}`,
  ].join('\n'),
});

/* ── the link, which is the whole point ─────────────────────────────────── */

test('A PAGE WITH NOWHERE TO GO IS CONTENT FOR ITS OWN SAKE', () => {
  assert.equal(linksToPricer(good().body), true);
  const { ok, problems } = verdictFor({ ...good(), body: good().body.replace(/https:\/\/\S+/, 'call us') });
  assert.equal(ok, false);
  assert.equal(problems[0].kind, 'no-pricer-link');
  assert.match(problems[0].detail, /\/junk-pricer/);
});

/* ── the price, which is the one that must never slip ───────────────────── */

test('ONLY THE PRICER MAY QUOTE', () => {
  for (const line of [
    'Junk removal from $149.',
    'Most garages run $300-$600.',
    'Prices start at 199 dollars.',
    'As low as 99 for a single item.',
    'Only 250 for a truckload.',
    'We charge per yard for 45.',
  ]) {
    const hit = quotedPrice(line);
    assert.ok(hit, `should have caught a price in: ${line}`);
  }
});

test('a page that quotes is refused, and told which words did it', () => {
  const { ok, problems } = verdictFor({
    ...good(),
    body: `${good().body}\n\nMost jobs come in around $450.`,
  });
  assert.equal(ok, false);
  const price = problems.find((p) => p.kind === 'states-a-price')!;
  assert.match(price.detail, /\$450/);
  assert.match(price.detail, /rates moved this morning/);
});

test('ORDINARY NUMBERS ARE NOT PRICES', () => {
  /*
   * A false positive costs a rewrite, so the shapes are broad — but a page
   * about junk removal is full of numbers that are not money, and refusing
   * those would make the guard useless.
   */
  for (const line of [
    'A 15 cubic yard truck holds about a single-width garage.',
    'Two loads, 6 hours of crew time, 25 cubic yards.',
    'Built in 1978, and anything older needs an asbestos check.',
    'Three photographs from different angles is usually enough.',
  ]) {
    assert.equal(quotedPrice(line), null, `should NOT be a price: ${line}`);
  }
});

/* ── invented proof ─────────────────────────────────────────────────────── */

test('NO REVIEWS, NO STARS, NO AWARDS — nobody can check them', () => {
  for (const line of [
    'Rated 4.9/5 by local homeowners.',
    'Voted best junk removal in New Hampshire.',
    'The #1 choice in Salem.',
    'Hundreds of happy customers.',
    'Read our reviews.',
    'Award-winning service.',
  ]) {
    assert.ok(inventedProof(line), `should have caught: ${line}`);
  }
  assert.equal(inventedProof(good().body), null, 'the good page claims nothing');
});

/* ── timing promises ───────────────────────────────────────────────────── */

test('A PAGE CANNOT PROMISE WHEN A TRUCK TURNS UP', () => {
  for (const line of [
    'Same-day junk removal.',
    'Gone within 24 hours.',
    'Next-day collection available.',
    'Satisfaction guaranteed.',
    'Available 24/7.',
  ]) {
    assert.ok(promisedTiming(line), `should have caught: ${line}`);
  }
  assert.equal(promisedTiming(good().body), null);
});

/* ── the service area, answered the same way travel is charged ──────────── */

test('A TOWN WE WILL NOT DRIVE TO IS AN ADVERT FOR A REFUSAL', () => {
  /* Salem NH is configured at a 55-mile radius on 2026-12-02. */
  assert.equal(withinServiceArea({ milesFromBase: 12, radiusMiles: 55 }), true);
  assert.equal(withinServiceArea({ milesFromBase: 55, radiusMiles: 55 }), true, 'the edge is inside');
  assert.equal(withinServiceArea({ milesFromBase: 56, radiusMiles: 55 }), false);

  const { ok, problems } = verdictFor(
    { ...good(), town: 'Portland' },
    { milesFromBase: 96, radiusMiles: 55 },
  );
  assert.equal(ok, false);
  const out = problems.find((p) => p.kind === 'outside-service-area')!;
  assert.match(out.detail, /Portland is 96 miles out/);
});

test('AN UNKNOWN DISTANCE IS ALLOWED, not refused', () => {
  /*
   * A ZIP the geocoder has not seen gives null miles. Refusing on that would
   * make the whole thing depend on a third party being up, and the office sees
   * the town on the draft either way.
   */
  for (const area of [null, undefined, {}, { milesFromBase: null, radiusMiles: 55 },
    { milesFromBase: 12, radiusMiles: 0 }, { milesFromBase: NaN, radiusMiles: 55 }]) {
    assert.equal(withinServiceArea(area as any), true, JSON.stringify(area));
  }
});

/* ── thin pages ────────────────────────────────────────────────────────── */

test('a two-line page ranks for nothing and reads as filler', () => {
  const { ok, problems } = verdictFor({ town: 'Salem', body: `Junk removal in Salem. ${PRICER_PATH}` });
  assert.equal(ok, false);
  assert.ok(problems.some((p) => p.kind === 'too-thin'));
});

/* ── all the problems, not the first ───────────────────────────────────── */

test('EVERY FAULT IS REPORTED AT ONCE', () => {
  /*
   * The opposite of `readAnonContact`, which reports one at a time because a
   * person is filling in a form field by field. Here the reader is Eric or a
   * model being asked to rewrite, and both do better with the whole list.
   */
  const { ok, problems } = verdictFor({
    town: 'Portland',
    body: 'Same-day junk removal from $149. Rated 5 stars.',
  }, { milesFromBase: 96, radiusMiles: 55 });

  assert.equal(ok, false);
  const kinds = problems.map((p) => p.kind).sort();
  assert.deepEqual(kinds, [
    'invents-proof', 'no-pricer-link', 'outside-service-area',
    'promises-timing', 'states-a-price', 'too-thin',
  ].sort());
});

test('THE GOOD PAGE PASSES — or the guard is just a wall', () => {
  const verdict = verdictFor(good(), { milesFromBase: 0.4, radiusMiles: 55 });
  assert.deepEqual(verdict.problems, []);
  assert.equal(verdict.ok, true);
});

/* ── the call to action, which code owns ───────────────────────────────── */

test('THE CALL TO ACTION IS BUILT, not left to the model', () => {
  const cta = pricerCallToAction('https://theblackphoenixcompany.com/', 'Windham');
  assert.match(cta, /Clearing out a place in Windham\?/);
  assert.match(cta, /https:\/\/theblackphoenixcompany\.com\/junk-pricer/);
  assert.ok(!cta.includes('.com//'), 'a trailing slash must not double up');
  /* And it promises nothing the guard would then refuse. */
  assert.equal(quotedPrice(cta), null);
  assert.equal(promisedTiming(cta), null);
  assert.equal(inventedProof(cta), null);
});

test('with no town it still reads as a sentence', () => {
  const cta = pricerCallToAction('https://theblackphoenixcompany.com');
  assert.match(cta, /Clearing a place out\?/);
  assert.match(cta, /\/junk-pricer$/);
});

/* ── and the engine actually uses it ─────────────────────────────────────── */

import { readFileSync } from 'node:fs';

const engine = readFileSync('supabase/functions/server/seo-engine.tsx', 'utf8')
  .split('\r\n').join('\n');

test('THE GUARD IS WIRED INTO THE ENGINE, not sitting beside it', () => {
  /*
   * The recurring fault of 2026-12-02: four separate things were correct and
   * unreachable. A guard nobody calls is the fifth.
   */
  assert.match(engine, /import \{\s*\n?\s*verdictFor, pricerCallToAction/, 'the engine must import it');
  assert.match(engine, /const verdict = verdictFor\(/, 'and run it');
  assert.match(engine, /junkGuard = \{/, 'and keep the answer on the article');
});

test('THE CALL TO ACTION IS ADDED BY CODE, and only when missing', () => {
  /* A URL and a sentence that have to be exactly right are not the model's
     job. And a page that already links the pricer must not get a second
     copy bolted on the end. */
  assert.match(engine, /if \(!linksToPricer\(article\.contentHtml\)\)/);
  assert.match(engine, /const cta = pricerCallToAction\(site, body\.town\)/);
});

test('ONLY JUNK PAGES ARE TOUCHED', () => {
  /* This engine writes for the whole business. A bathroom article has no
     reason to carry a junk link or to be judged by these rules. */
  assert.match(engine, /const aboutJunk = /);
  assert.match(engine, /if \(aboutJunk\) \{/);
});

test('A FLAGGED DRAFT IS STORED, not thrown away', () => {
  /*
   * The queue is draft → scheduled → published and a human is the next step
   * either way, so a draft nobody can see is worse than a flagged one. It is
   * logged too: a flagged draft that looks like a clean one is how something
   * unchecked reaches a public page.
   */
  const block = engine.slice(engine.indexOf('const aboutJunk'), engine.indexOf('await kv.set(`${ART_PREFIX}'));
  assert.ok(!/throw |return c\.json\(\{ success: false/.test(block),
    'a problem must not lose the draft');
  assert.match(block, /console\.log\(/);
});

test('the article still reaches the store and the caller', () => {
  /* The guard runs between the model and the write, so nothing about the
     existing draft → queue behaviour changes. */
  const writeAt = engine.indexOf('await kv.set(`${ART_PREFIX}${article.id}`');
  const guardAt = engine.indexOf('const verdict = verdictFor(');
  assert.ok(guardAt > 0 && writeAt > guardAt,
    'the guard has to run before the article is stored');
});
