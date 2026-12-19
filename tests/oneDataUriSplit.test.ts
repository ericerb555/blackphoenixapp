/**
 * ONE `data:` URI SPLIT, NOT FOUR.
 *
 * `tasks/found-not-fixed.md`, 2026-11-21: `bid-intake.tsx`, `house-capture.tsx`
 * and `trash-estimator.tsx` each carried a private copy of the same six-line
 * function, and `dataUri.ts` was written as a fourth rather than as their
 * replacement — deliberately, because they were route modules other sessions
 * were editing and a mechanical change across three of them was a merge
 * conflict for no behavioural gain.
 *
 * A month later that reasoning had expired and the debt had not. CLAUDE.md §13
 * is explicit: extracting a shared rule counts as repair, copying it does not,
 * and leaving the original bodies in place adds a copy instead of removing one.
 *
 * What the copies did differently, and why swapping them was safe: they matched
 * `data:image/...` in the pattern itself, while this one matches any media type
 * and then refuses anything that is not an image. Same answer for every input a
 * caller can produce — a `storage://` ref, a plain URL and a PDF data URI all
 * come back null from both.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { splitDataUri } from '../supabase/functions/server/dataUri.ts';

const root = join(import.meta.dirname, '..');
const DIR = join(root, 'supabase/functions/server');

test('an image data URI splits into its type and its base64', () => {
  const got = splitDataUri('data:image/jpeg;base64,/9j/4AAQSkZJRg==');
  assert.deepEqual(got, { mediaType: 'image/jpeg', base64: '/9j/4AAQSkZJRg==' });
  /* The type is lowered, because a caller hands it straight to a model as a
     media_type and the providers are not all forgiving about case. */
  assert.equal(splitDataUri('DATA:IMAGE/PNG;BASE64,iVBORw0KGgo=')?.mediaType, 'image/png');
  /* Whitespace from a textarea or a JSON round-trip is not a reason to fail. */
  assert.equal(splitDataUri('  data:image/webp;base64,UklGRg==  ')?.mediaType, 'image/webp');
});

test('anything that is not an image data URI is null, never a throw', () => {
  /* Callers skip rather than throw: one unusable frame out of twelve must not
     fail the read. */
  for (const input of [
    'storage://project-photos/guest/trash-estimate/1796389851605_image.jpg',
    'https://example.test/photo.jpg',
    'data:application/pdf;base64,JVBERi0=',
    'data:image/jpeg;base64,',
    'data:image/jpeg,notbase64',
    '',
    null as any,
    undefined as any,
  ]) {
    assert.equal(splitDataUri(input), null, `expected null for ${String(input).slice(0, 40)}`);
  }
});

test('there is exactly one definition of it on the server', () => {
  const definers: string[] = [];
  for (const file of readdirSync(DIR)) {
    if (!/\.tsx?$/.test(file)) continue;
    const src = readFileSync(join(DIR, file), 'utf8');
    if (/^\s*(export )?function splitDataUri\(/m.test(src)) definers.push(file);
  }
  assert.deepEqual(
    definers, ['dataUri.ts'],
    'a second copy is back — import it from dataUri.ts instead: ' + definers.join(', '),
  );
});

test('the three former copies import it', () => {
  for (const file of ['bid-intake.tsx', 'house-capture.tsx', 'trash-estimator.tsx']) {
    const src = readFileSync(join(DIR, file), 'utf8');
    assert.match(
      src,
      /import \{ splitDataUri \} from "\.\/dataUri\.ts";/,
      `${file} should take the shared one`,
    );
    assert.match(src, /splitDataUri\(/, `${file} should still use it`);
  }
});
