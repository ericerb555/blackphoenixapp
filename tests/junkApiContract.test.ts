/**
 * THE SHARED WIRE CONTRACT MUST NOT DRIFT FROM THE SERVER THAT SERVES IT.
 *
 * `packages/junk-api` restates the request and reply of
 * `POST /trash-estimator/read` so the phone app and the website can share one
 * definition. It has to restate them: the authoritative types live in
 * `trashTakeoff.ts`, a Deno module that neither Vite nor Metro can load.
 *
 * That is a copy, and CLAUDE.md §13 is right that copies rot. So this file
 * reads the SERVER source and fails when a field the package promises stops
 * existing there, or when a limit moves. The copy is allowed; drifting in
 * silence is not — and silence is the real risk here, because a renamed field
 * does not throw on a phone, it renders as blank.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  MAX_IMAGES, ATTESTATION_IS_REQUIRED, junkPricerEndpoint,
  readEstimate, JunkPricerError,
} from '../packages/junk-api/src/index.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

const takeoff = read('supabase/functions/server/trashTakeoff.ts');
const reading = read('supabase/functions/server/trashReading.ts');
const route = read('supabase/functions/server/trash-estimator.tsx');
const pkg = read('packages/junk-api/src/index.ts');

/* ── the reply ───────────────────────────────────────────────────────────── */

test('every line field the package promises exists on the server', () => {
  const line = takeoff.slice(
    takeoff.indexOf('export interface TakeoffLine'),
    takeoff.indexOf('export interface Band'),
  );
  for (const field of ['kind', 'label', 'quantity', 'unit', 'unitCost', 'cost', 'from', 'assumed']) {
    assert.match(line, new RegExp(`\\b${field}:`), `TakeoffLine has no ${field}`);
  }
});

test('the line kinds are the server\'s list, exactly', () => {
  const declared = takeoff.match(/export type LineKind =([^;]+);/)![1];
  const kinds = [...declared.matchAll(/"([a-z]+)"/g)].map((m) => m[1]).sort();
  const ours = [...pkg.match(/export type LineKind =([\s\S]*?);/)![1].matchAll(/'([a-z]+)'/g)]
    .map((m) => m[1]).sort();
  assert.deepEqual(ours, kinds, 'a line kind was added or removed on the server');
});

test('the band is still low/likely/high', () => {
  assert.match(takeoff, /export interface Band<T> \{ low: T; likely: T; high: T \}/);
});

test('the estimate fields the app renders are the ones the server builds', () => {
  /* These are the names the website already reads off a real estimate, so they
     are proven to exist on the wire — not guessed from the type. */
  for (const field of ['cost', 'volumeCuYd', 'loads', 'labourHours', 'needsSiteVisit']) {
    assert.match(takeoff, new RegExp(`\\b${field}:`), `TrashTakeoff has no ${field}`);
  }
  for (const field of ['refused', 'excluded', 'basis']) {
    assert.ok(route.includes(field), `the route no longer mentions ${field}`);
  }
});

/* ── the request ─────────────────────────────────────────────────────────── */

test('twelve images, the same twelve the server will read', () => {
  assert.match(reading, /export const MAX_IMAGES = 12;/);
  assert.equal(MAX_IMAGES, 12);
});

test('the attestation is still required, and is still both fields', () => {
  /* The server refuses without BOTH the tick and the name, so the package
     sends the tick as a constant rather than offering it as a parameter
     somebody could leave out. */
  assert.match(route, /body\?\.agreedToAttestation !== true \|\| !signedName/);
  assert.equal(ATTESTATION_IS_REQUIRED, true);
  assert.ok(!/agreedToAttestation\?:/.test(pkg), 'the attestation became optional');
});

test('the route is where the package posts', () => {
  assert.match(route, /trashEstimatorRouter\.post\("\/read"/);
  assert.equal(
    junkPricerEndpoint('https://x.supabase.co/functions/v1'),
    'https://x.supabase.co/functions/v1/make-server-3eae23a6/trash-estimator/read',
  );
  /* A trailing slash is the kind of thing a config file grows. */
  assert.equal(
    junkPricerEndpoint('https://x.supabase.co/functions/v1/'),
    'https://x.supabase.co/functions/v1/make-server-3eae23a6/trash-estimator/read',
  );
});

/* ── it is a caller, not a pricer ────────────────────────────────────────── */

test('the package computes no money of its own', () => {
  /*
   * The whole point. A phone that worked out its own number would be a second
   * answer to "what does this cost". Every figure is the server's.
   */
  assert.ok(!/\bperTon\b|\bperHour\b|\bperLoad\b|rateCard|RATES/.test(pkg),
    'a rate leaked into the shared package');
  assert.ok(!/\*\s*quantity|cost\s*=\s*[^;]*[*+]/.test(pkg),
    'the package does arithmetic on money');
});

/* ── how it behaves ──────────────────────────────────────────────────────── */

test('it refuses before spending a request it knows will fail', () => {
  const cfg = { functionsUrl: 'https://x/functions/v1', anonKey: 'k' };
  return Promise.all([
    assert.rejects(
      () => readEstimate({ images: ['data:image/jpeg;base64,aa'], signedName: '  ' }, cfg),
      (e: any) => e instanceof JunkPricerError && e.status === 400,
    ),
    assert.rejects(
      () => readEstimate({ images: [], signedName: 'Eric' }, cfg),
      (e: any) => /at least one photograph/.test(e.message),
    ),
  ]);
});

test('no session is not an error — anybody may price a job', async () => {
  let sent: any = null;
  const fakeFetch = (async (_url: string, init: any) => {
    sent = { headers: init.headers, body: JSON.parse(init.body) };
    return { ok: true, json: async () => ({ success: true, estimate: { id: 'est_1' } }) };
  }) as unknown as typeof fetch;

  const estimate = await readEstimate(
    { images: ['data:image/jpeg;base64,aa'], signedName: 'Eric Erb', zip: ' 03054 ' },
    { functionsUrl: 'https://x/functions/v1', anonKey: 'anon-key', fetch: fakeFetch },
  );

  assert.equal(estimate.id, 'est_1');
  assert.equal(sent.headers.Authorization, 'Bearer anon-key', 'it did not fall back to the anon key');
  assert.equal(sent.body.zip, '03054', 'the ZIP was not trimmed');
  assert.equal(sent.body.agreedToAttestation, true);
  assert.equal(sent.body.signedName, 'Eric Erb');
});

test('a session is preferred when there is one', async () => {
  let auth = '';
  const fakeFetch = (async (_url: string, init: any) => {
    auth = init.headers.Authorization;
    return { ok: true, json: async () => ({ success: true, estimate: { id: 'est_2' } }) };
  }) as unknown as typeof fetch;

  await readEstimate(
    { images: ['data:image/jpeg;base64,aa'], signedName: 'Eric' },
    { functionsUrl: 'https://x/functions/v1', anonKey: 'anon-key', accessToken: 'jwt', fetch: fakeFetch },
  );
  assert.equal(auth, 'Bearer jwt');
});

test('more than twelve photographs is trimmed, not refused', async () => {
  let count = 0;
  const fakeFetch = (async (_url: string, init: any) => {
    count = JSON.parse(init.body).images.length;
    return { ok: true, json: async () => ({ success: true, estimate: { id: 'est_3' } }) };
  }) as unknown as typeof fetch;

  await readEstimate(
    { images: Array(20).fill('data:image/jpeg;base64,aa'), signedName: 'Eric' },
    { functionsUrl: 'https://x/functions/v1', anonKey: 'k', fetch: fakeFetch },
  );
  assert.equal(count, MAX_IMAGES);
});

test('the server\'s own words reach the customer', async () => {
  /* The refusals are written for a person to read. Replacing them with a
     generic failure is how a fixable problem becomes a dead end. */
  const fakeFetch = (async () => ({
    ok: false, status: 403,
    json: async () => ({ success: false, error: 'That pricing link is no longer good. Ask us for a new one.' }),
  })) as unknown as typeof fetch;

  await assert.rejects(
    () => readEstimate(
      { images: ['data:image/jpeg;base64,aa'], signedName: 'Eric', linkToken: 't' },
      { functionsUrl: 'https://x/functions/v1', anonKey: 'k', fetch: fakeFetch },
    ),
    (e: any) => e.message === 'That pricing link is no longer good. Ask us for a new one.' && e.status === 403,
  );
});

test('HEIC is called out, because an iPhone shoots it by default', () => {
  /* The server skips an unusable frame rather than failing, so a HEIC upload
     looks like a thinner estimate instead of an error. That has to be stated
     where the app author will read it. */
  assert.match(pkg, /HEIC IS NOT ACCEPTED/);
});
