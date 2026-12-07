/**
 * A receipt is evidence of what a job cost. It is not a logo.
 *
 * Eric, 2026-12-07: "i dont want personal or app data to be leaked anywhere."
 *
 * `image-upload.tsx` is honest in its own header about being a PUBLIC bucket
 * with permanent URLs, so company logos display for ever. The destination was
 * decided entirely by a string the caller passed, and `JobDetail` passed
 * `job-receipts`. Proved by request before this change: HTTP 200,
 * `image/jpeg`, 1,875,134 bytes, with no credentials sent at all.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const upload = readFileSync('supabase/functions/server/image-upload.tsx', 'utf8');
const signing = readFileSync('supabase/functions/server/mediaSigning.ts', 'utf8');

test('receipts and note photographs go to a private bucket', () => {
  const list = upload.slice(upload.indexOf('const PRIVATE_FOLDERS'));
  const block = list.slice(0, list.indexOf(']'));
  for (const folder of ['job-receipts', 'job-notes']) {
    assert.ok(block.includes(folder), `${folder} must be private`);
  }
  assert.match(upload, /const PRIVATE_BUCKET = "make-57095a78-private"/);
});

test('the private bucket is created private, never public', () => {
  /*
   * The one setting that must not be wrong. `ensureBucket` creates on demand,
   * so a private folder arriving first would otherwise create its bucket with
   * whatever default the call carries — and a public one reopens the hole.
   */
  assert.match(upload, /public: !isPrivate/);
});

test('an allowlist of PRIVATE, not a denylist of public', () => {
  /*
   * The two fail in opposite directions. Forget to add a folder to a private
   * allowlist and it goes public — which is exactly how receipts leaked — so
   * the comment has to say which way round it is, and the next person adding
   * a folder has to see it.
   */
  const note = upload.slice(upload.indexOf('const PRIVATE_FOLDERS') - 700, upload.indexOf('const PRIVATE_FOLDERS'));
  assert.match(note, /ALLOWLIST OF PRIVATE/);
});

test('a private upload returns an identifier, not a link', () => {
  /* `storage://bucket/path` is what the signer reads. Returning a public URL
     for a private object would hand out a link that does not work and looks
     like one that does. */
  const fn = upload.slice(upload.indexOf('async function uploadBytes'));
  assert.match(fn.slice(0, 1800), /if \(isPrivate\) return storageRef\(bucket, path\)/);
});

test('the signer treats the new bucket as private', () => {
  const list = signing.slice(signing.indexOf('PRIVATE_MEDIA_BUCKETS = ['));
  assert.ok(list.slice(0, list.indexOf(']')).includes('make-57095a78-private'));
});

test('receipts already holding PUBLIC urls keep working', () => {
  /*
   * THE REASON NOTHING HAD TO BE MIGRATED, and the property that makes this
   * change safe on a live app. `parseStoredMedia` returns null for any bucket
   * not on the private list, and `signMediaValues` leaves those values
   * untouched — so the twenty-one receipts written before today still open
   * while every new one is private and expires in an hour.
   *
   * Were this to change, the visible symptom would be staff unable to open a
   * receipt, which is worse than the leak it replaced because it is noticed
   * immediately and the data is evidence of what a job cost.
   */
  assert.match(signing, /if \(!PRIVATE_SET\.has\(bucket\)\) return null;/);
});

test('the job snapshot signs what it hands back', () => {
  const fin = readFileSync('supabase/functions/server/job-financials.tsx', 'utf8');
  assert.match(fin, /entries: await signJobMedia\(entries\)/);

  /* Named fields rather than a generic walk, so a field added later is a
     deliberate decision rather than a silent signing. */
  const fn = fin.slice(fin.indexOf('async function signJobMedia'));
  assert.match(fn.slice(0, 1600), /receiptUrl", "receiptUrls/);
  assert.match(fn.slice(0, 1600), /photoUrl/);
});
