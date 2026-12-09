/**
 * A PDF is decided by its first five bytes, and by nothing else.
 *
 * Eric, 2026-12-08: *"can the recipt also have a photo or an attachent pdf to
 * attach to it"*. This check already existed inside `quoteAttachments.ts` and
 * now has two callers, so it moved to a module of its own rather than into
 * `sniffPhoto` or `mediaSniff` — widening either would change what a
 * different uploader accepts.
 *
 * The property that must not change: the DECLARED type never decides. A
 * caller can label anything `application/pdf`, and the stored content type
 * comes from these bytes, which is what stops a signed url being made to serve
 * something else.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikePdf } from '../supabase/functions/server/pdfSniff.ts';

const bytes = (...n: number[]) => new Uint8Array(n);
/** `%PDF-1.4` — a real header, which is all of one this check reads. */
const header = (version = '1.4') =>
  new Uint8Array([...'%PDF-'].map((c) => c.charCodeAt(0)).concat([...version].map((c) => c.charCodeAt(0))));

test('a PDF header is a PDF', () => {
  assert.equal(looksLikePdf(header()), true);
});

test('the version digits are not checked, so an unfamiliar one still passes', () => {
  assert.equal(looksLikePdf(header('1.0')), true);
  assert.equal(looksLikePdf(header('2.0')), true);
  assert.equal(looksLikePdf(header('9.9')), true);
});

test('an image is not a PDF', () => {
  /* JPEG: FF D8 FF, and then some. */
  assert.equal(looksLikePdf(bytes(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10)), false);
  /* PNG. */
  assert.equal(looksLikePdf(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)), false);
});

test('a PDF signature that is not at the start is not a header', () => {
  const late = new Uint8Array([0x00, ...header()]);
  assert.equal(looksLikePdf(late), false);
});

test('nothing, and not-enough, are refused rather than throwing', () => {
  assert.equal(looksLikePdf(null), false);
  assert.equal(looksLikePdf(undefined), false);
  assert.equal(looksLikePdf(bytes()), false);
  /* Four of the five bytes. */
  assert.equal(looksLikePdf(bytes(0x25, 0x50, 0x44, 0x46)), false);
});

test('exactly the five bytes is enough', () => {
  assert.equal(looksLikePdf(bytes(0x25, 0x50, 0x44, 0x46, 0x2d)), true);
});

test('the hyphen is part of the signature', () => {
  /* `%PDF` followed by anything else is not the header every PDF starts with. */
  assert.equal(looksLikePdf(bytes(0x25, 0x50, 0x44, 0x46, 0x20)), false);
});
