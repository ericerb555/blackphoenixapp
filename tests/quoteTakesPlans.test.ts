/**
 * Plans and PDFs on a quote.
 *
 * Eric, 2026-12-08: "how do i add pdfs and plans to the create a quote?" The
 * answer was that you could not. The attachment panel offered `image/*,video/*`
 * and the server refused anything else BY NAME — "only photos and video can be
 * attached to a quote" — so a plan could arrive on a customer's work request or
 * in the design centre, neither of which is where a quote gets priced.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/*
 * Source is read with its line endings NORMALISED, and every slice below
 * depends on that.
 *
 * These files are committed CRLF. A boundary that spans a line break — the
 * `</div>` + `)}` closing the customer block — then matches nothing, and an
 * `indexOf` of -1 turns `slice(0, -1)` into the whole REST OF THE FILE rather
 * than one section. The customer-files assertion failed exactly that way: the
 * section it checked for a delete control had swallowed the staff section,
 * which has one by design.
 */
const read = (f: string) => readFileSync(f, 'utf8').split('\r\n').join('\n');

const server = read('supabase/functions/server/quoteAttachments.ts');
const panel = read('src/app/components/quotes/QuoteAttachmentsPanel.tsx');
/* The signature itself, now that two uploaders share it. */
const sniff = read('supabase/functions/server/pdfSniff.ts');

test('a PDF is recognised by its BYTES, not its label', () => {
  /*
   * Same reasoning the photos already had: a caller can label anything
   * `application/pdf`, and the stored content type is what a signed URL serves
   * back with. `%PDF-` is the signature.
   *
   * THE CHECK MOVED, 2026-12-08. It was written in this file with a note
   * saying the quote was the only caller that wanted documents, so the check
   * belonged with it. Then the receipt form wanted documents too — Eric: "can
   * the recipt also have a photo or an attachent pdf to attach to it" — and
   * two copies of a file signature is how one of them learns about a version
   * digit. It is now `pdfSniff.ts`, which is a module of its own rather than a
   * widening of `sniffPhoto` or `mediaSniff`: that part of the original
   * reasoning still holds, and `pdfSniff.ts` carries it.
   *
   * So this asserts the guarantee rather than the location: the quote still
   * decides by the bytes, through the shared check, and the signature itself
   * is tested in `pdfSniff.test.ts`.
   */
  assert.match(server, /import \{ looksLikePdf \} from "\.\/pdfSniff\.ts";/);
  assert.match(sniff, /0x25, 0x50, 0x44, 0x46, 0x2d/);
  assert.doesNotMatch(server, /function looksLikePdf/, 'the extraction left a copy behind');

  /* The version digits after `%PDF-` are deliberately not checked. */
  assert.equal(/1\.[0-9]/.test(sniff.replace(/\/\*[\s\S]*?\*\//g, '')), false, 'do not pin a PDF version');
});

test('the byte check runs BEFORE the photo sniffer', () => {
  /* Otherwise a PDF falls into the "could not be read as a photo" branch and
     is refused — which is exactly what used to happen. */
  const upload = server.slice(server.indexOf('const isVideo = VIDEO_TYPES.has(declared)'));
  const pdfAt = upload.indexOf('looksLikePdf(bytes)');
  const sniffAt = upload.indexOf('sniffPhoto(bytes)');
  assert.ok(pdfAt > -1 && sniffAt > -1);
  assert.ok(pdfAt < sniffAt, 'the PDF check must come first');
});

test('a stored PDF carries application/pdf, whatever was declared', () => {
  const branch = server.slice(server.indexOf('if (isPdf)'), server.indexOf('} else if (isVideo)'));
  assert.match(branch, /mimeType = "application\/pdf"/);
  assert.match(branch, /ext = "pdf"/);
  assert.equal(branch.includes('declared'), false, 'the label must not decide the stored type');
});

test('it is recorded as a document, not as an image', () => {
  assert.match(server, /kind: "image" \| "video" \| "document"/);
  assert.match(server, /kind: isPdf \? "document"/);
});

test('the refusal message no longer says documents are unwelcome', () => {
  /* It used to read "only photos and video can be attached to a quote", which
     would now be false and would send somebody looking for a feature that is
     there. */
  assert.equal(
    server.includes('only photos and video can be attached'), false,
    'the old refusal wording should be gone',
  );
  assert.match(server, /a quote takes photos, video and PDF plans/);
  assert.match(server, /Plans: PDF/);
});

test('the PDF picker is its own control, and PDF only', () => {
  /*
   * Eric, 2026-12-14: *"i uploaded it from the quote editor on my iphone,
   * pdf"* — and the server never saw a POST, only the GET that listed the
   * attachments. One mixed `accept` makes iOS show its media action sheet, and
   * a PDF saved out of an email lives in Files, which is behind the third
   * option. Tapping Photo Library shows nothing and looks like an attach that
   * worked.
   *
   * So the document picker is separate and carries `application/pdf` alone,
   * which opens the Files browser with no sheet. The extension stays beside the
   * MIME type for the Android pickers that match on it.
   */
  assert.match(panel, /const ACCEPT_MEDIA = 'image\/\*,video\/\*'/);
  assert.match(panel, /const ACCEPT_DOC = 'application\/pdf,\.pdf'/);
  assert.ok(
    !/const ACCEPT = 'image\/\*,video\/\*,application\/pdf/.test(panel),
    'one mixed accept is back, and on iOS that hides the PDF behind a sheet',
  );
  /* Two inputs, two refs, and the document button reaches the second. */
  assert.match(panel, /accept=\{ACCEPT_MEDIA\}/);
  assert.match(panel, /accept=\{ACCEPT_DOC\}/);
  assert.match(panel, /onClick=\{\(\) => docRef\.current\?\.click\(\)\}/);
  assert.match(panel, /Add a PDF/);
});

test('the device re-encode leaves a PDF alone', () => {
  /*
   * THE ONE THAT WOULD HAVE BEEN SILENT. The panel re-encodes uploads to JPEG
   * on the device, because every iPhone writes HEIC and only Safari can show
   * it. Run over a PDF, that uploads a picture of nothing.
   *
   * `toUploadableImage` returns any non-image untouched, so this already
   * holds — asserted so it keeps holding.
   */
  const fn = panel.slice(panel.indexOf('async function toUploadableImage'));
  assert.match(
    fn.slice(0, 300),
    /if \(!file\.type\.startsWith\('image\/'\) && !\/\\.\(heic\|heif\)\$\/i\.test\(file\.name\)\) return file;/,
  );
});

test('a plan renders as a link, never an embedded viewer', () => {
  /*
   * A plan is read full size or pinched on a phone; a PDF in a 160px tile is
   * unreadable either way and costs the whole file on every quote anybody
   * opens.
   *
   * And `rel="noreferrer"`, because the href is a SIGNED STORAGE URL — without
   * it the token travels in the Referer header to whatever the viewer loads.
   */
  /* The RENDER, not the count — `a.kind === 'document'` also appears in the
     counts above, and slicing from there reads the wrong code. */
  const block = panel.slice(panel.indexOf("a.url && a.kind === 'document'"), panel.indexOf("a.url && a.kind === 'document'") + 900);

  /* The CODE, not the prose. The comment above the element explains why an
     <iframe> is wrong, and a test that forbade the word would get the
     explanation deleted instead of the iframe. */
  const code = block.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(code, /rel="noreferrer"/);
  assert.match(code, /target="_blank"/);
  assert.match(code, /<a[\s>]/, 'a plan opens through a link');
  assert.equal(/<iframe[\s>]/.test(code), false, 'no embedded viewer');
});

test('documents are counted separately and additively', () => {
  /* A caller reading only photos and videos keeps working; one that wants to
     say "1 plan attached" now can. */
  assert.match(panel, /documents: items\.filter\(\(a\) => a\.kind === 'document'\)\.length/);
  assert.match(panel, /documents: number/);
});

/* ── the half where plans actually arrive ─────────────────────────────────── */

/**
 * A customer uploads plans on the work request form, through
 * `BlueprintUploadWidget`, long before anybody prices anything. The quote
 * never showed them, so the plan sat on a record nobody opens while the
 * estimator asked for it again.
 */
test('the quote shows the work request plans, and does not copy them', () => {
  /*
   * SHOWN, NOT COPIED. A second set of bytes can drift from the first and
   * leaves two answers to "which plan did they send". The work request owns
   * the files; the quote borrows a view.
   */
  assert.match(server, /request-media/);
  const route = server.slice(server.indexOf('"/make-server-3eae23a6/quotes/:quoteId/request-media"'));
  const body = route.slice(0, 3000);

  assert.match(body, /readWorkRequests/, 'reuse the one reader that signs');
  assert.equal(body.includes('.upload('), false, 'nothing is re-uploaded');
  assert.equal(body.includes('storagePath'), false, 'no new attachment record is written');
});

test('it reads the work request id from BOTH quote shapes', () => {
  /* The editor and the PDF read `pipeline_<wr>.quote`; `quote:<id>` is the
     other copy. Either may carry the id, and an empty answer is
     indistinguishable from "the customer sent nothing". */
  const route = server.slice(server.indexOf('"/make-server-3eae23a6/quotes/:quoteId/request-media"'));
  assert.match(route.slice(0, 2600), /quote:\$\{quoteId\}/);
  assert.match(route.slice(0, 2600), /pipeline_\$\{quoteId\}/);
});

test('no work request behind a quote is a normal answer', () => {
  /* A quote started from the Command Center has none, and that must not read
     as an error or an empty heading. */
  const route = server.slice(server.indexOf('"/make-server-3eae23a6/quotes/:quoteId/request-media"'));
  assert.match(route.slice(0, 3200), /workRequestId: null, photos: \[\], videos: \[\], blueprints: \[\]/);

  /* And a failure to fetch returns empty rather than 500: the customer's
     plans are context on somebody else's screen. */
  const tail = route.slice(route.indexOf('catch (error: any)'));
  assert.match(tail.slice(0, 500), /success: true/);
});

test('the customer section offers no way to delete their files', () => {
  /* They arrived with the request and are not the quote's to remove. */
  const block = panel.slice(panel.indexOf("Sent with the customer"));
  const section = block.slice(0, block.indexOf('</div>\n      )}'));
  assert.equal(/Trash2|onDelete|remove/i.test(section), false, 'read-only');
  assert.match(section, /rel="noreferrer"/);
});

test('it renders nothing when the customer sent nothing', () => {
  /* An empty heading is worse than no heading — it implies something is
     missing rather than that nothing was sent. */
  assert.match(
    panel,
    /fromRequest\.blueprints\.length > 0\s*\|\|\s*fromRequest\.photos\.length > 0\s*\|\|\s*fromRequest\.videos\.length > 0/,
  );
});
