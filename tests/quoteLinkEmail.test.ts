/**
 * The email that carries a quote link.
 *
 * Eric, 2026-11-29: "check if it emails and wire it if not". It did not. The
 * route minted a token, returned the URL, and the pipeline copied it to the
 * clipboard and announced "Quote sent!" — so a customer waiting for a quote
 * got nothing, and the follow-ups were scheduled anyway.
 *
 * The link in this email signs a contract, which is why what it says is built
 * in a pure module and asserted here.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQuoteLinkEmail } from '../supabase/functions/server/quoteLinkEmail.ts';

const base = {
  companyName: 'Black Phoenix Builds',
  customerName: 'Denise Erb',
  quoteNumber: 'Q-2026-0007',
  projectTitle: 'Back porch rebuild',
  total: 10,
  deposit: 10,
  link: 'https://example.test/customer-quote-approval?token=abc',
  expiresInDays: 30,
};

test('THE SUBJECT CARRIES THE COMPANY, THE NUMBER AND THE PRICE', () => {
  // It arrives among a dozen others and this line decides whether it is opened.
  const { subject } = buildQuoteLinkEmail(base);
  assert.match(subject, /Black Phoenix Builds/);
  assert.match(subject, /Q-2026-0007/);
  assert.match(subject, /\$10\.00/);
});

test('the link is in both the HTML and the text part', () => {
  // A quote that only renders as HTML is a blank message in some clients, and
  // the link has to survive that.
  const { html, text } = buildQuoteLinkEmail(base);
  assert.ok(html.includes(base.link), 'missing from the HTML');
  assert.ok(text.includes(base.link), 'missing from the text');
});

test('the deposit is offered as a way to start, never as money owed', () => {
  // Nothing is owed until they accept, and a figure labelled due on a quote
  // nobody has agreed to is what generates the phone call.
  const { html } = buildQuoteLinkEmail(base);
  assert.match(html, /Deposit to get started/);
  assert.ok(!/due now/i.test(html));
});

test('it says how long the link lasts', () => {
  // A link that quietly stops working reads as a broken system rather than an
  // expired one.
  const { html, text } = buildQuoteLinkEmail(base);
  assert.match(html, /works for 30 days/);
  assert.match(text, /works for 30 days/);
});

test('NAMES ARE ESCAPED — this is HTML sent to a third party', () => {
  const { html } = buildQuoteLinkEmail({ ...base, customerName: '<script>alert(1)</script>' });
  assert.ok(!html.includes('<script>'), 'a typed name must not become markup');
  assert.match(html, /&lt;script&gt;/);
});

test('a quote with no number, title or deposit still reads properly', () => {
  const { subject, html, text } = buildQuoteLinkEmail({
    companyName: 'Black Phoenix Builds',
    total: 0,
    link: base.link,
    expiresInDays: 30,
  });
  assert.equal(subject, 'Your quote from Black Phoenix Builds');
  assert.ok(html.includes(base.link));
  assert.ok(!/\$0\.00/.test(html), 'an absent total must not print as zero');
  assert.ok(!/undefined|NaN/.test(html + text));
});

test('an unnamed customer is greeted without a gap where the name was', () => {
  const { html, text } = buildQuoteLinkEmail({ ...base, customerName: '' });
  assert.match(html, /Hi,/);
  assert.match(text, /^Hi,/);
  assert.ok(!/Hi \s*,/.test(text));
});

test('a silly expiry is clamped rather than printed', () => {
  for (const days of [0, -5, NaN as any]) {
    const { html } = buildQuoteLinkEmail({ ...base, expiresInDays: days });
    assert.ok(!/works for (0|-5|NaN) days/.test(html), String(days));
  }
});

/* ── who the email is sent to, and who it is NOT ────────────────────────── */

import { readFileSync } from 'node:fs';

test('A PREVIEW DOES NOT EMAIL THE CUSTOMER', () => {
  /*
   * `generate-link` began sending this email on 2026-11-29. "Preview as
   * customer" in the quote editor calls that same route — and did not say it
   * was a preview, so from that deploy until this test every preview sent the
   * customer their quote: a link, a price and a deposit request they had not
   * been shown on purpose, from a button whose whole promise is that it only
   * looks.
   *
   * Asserted at the call site rather than on the route, because the route is
   * right: sending is the default, and a caller that must not send has to say
   * so.
   */
  const editor = readFileSync('src/app/components/QuoteToContractEditor.tsx', 'utf8');
  const call = editor.slice(editor.indexOf('const handlePreviewAsCustomer'));
  const body = call.slice(0, call.indexOf('});') + 3);
  assert.match(body, /quotes\/generate-link/);
  assert.match(body, /notify: false/, 'the preview must opt out of the email');
});

test('and the route sends unless a caller opts out', () => {
  // The default is the point: a quote link that is minted and not sent is how
  // customers were left waiting while the pipeline announced "Quote sent!".
  const server = readFileSync('supabase/functions/server/index.tsx', 'utf8');
  assert.match(server, /if \(body\.notify === false\)/);
  assert.match(server, /Not sent: the caller asked for the link only\./);
});

test('THE QUOTE EDITOR CAN SEND IT — there was no such control', () => {
  /*
   * Eric, 2026-11-29: "i see it in the quote editor but i dont see where i can
   * send the deposit request."
   *
   * Because there was nowhere. The editor had three controls that each sound
   * like the answer: "Email customer" sends the PDF, "View as customer" opens
   * a tab and emails nobody, "Send to Customer" records `status: sent` and
   * sends nothing. The only button on the platform that emailed the
   * signing-and-deposit link lived on the pipeline card — so a quote with no
   * pipeline card could not be sent at all, which is exactly the state the
   * demo quote was in.
   */
  const editor = readFileSync('src/app/components/QuoteToContractEditor.tsx', 'utf8');
  const call = editor.slice(editor.indexOf('const handleSendQuoteLink'));
  const body = call.slice(0, call.indexOf('\n  };'));

  assert.match(body, /quotes\/generate-link/, 'it asks the route that actually sends');
  assert.ok(!/notify: false/.test(body), 'and does NOT opt out of the email');
  assert.match(body, /markQuoteSent\(\)/, 'then records the quote as sent');

  // The email must succeed before the record is marked: a quote recorded as
  // sent that the customer never got leaves Eric waiting on a reply to
  // something that never arrived.
  assert.ok(
    body.indexOf('generate-link') < body.indexOf('markQuoteSent()'),
    'the email goes first, the record second',
  );

  // A failure is reported as one, with the link kept recoverable.
  assert.match(body, /clipboard/, 'a failed send leaves the link in hand');

  // And the button is wired to it.
  assert.match(editor, /onClick=\{handleSendQuoteLink\}/);
});

/* ── the text ───────────────────────────────────────────────────────────── */

import { buildQuoteLinkSms } from '../supabase/functions/server/quoteLinkEmail.ts';

const smsBase = {
  companyName: 'Black Phoenix Builds',
  quoteNumber: 'Q-2026-0007',
  projectTitle: 'Back porch rebuild',
  total: 8450,
  deposit: 2535,
  link: 'https://example.test/customer-quote-approval?token=abc',
};

test('THE TEXT CARRIES THE COMPANY, THE NUMBER, THE PRICE AND THE LINK', () => {
  const sms = buildQuoteLinkSms(smsBase);
  assert.match(sms, /^Black Phoenix Builds:/, 'the company first — an unknown number must be legible as real');
  assert.match(sms, /Q-2026-0007/);
  assert.match(sms, /\$8,450\.00/);
  assert.ok(sms.includes(smsBase.link), 'the link is the point of the message');
});

test('it names no customer, deliberately', () => {
  // "Hi Denise" from an unknown number reads like a scam, and a message
  // carrying a payment link is the last one that can afford to.
  const sms = buildQuoteLinkSms(smsBase);
  assert.ok(!/\bHi\b/.test(sms));
});

test('REPLY STOP is there, and last', () => {
  // Application-to-person traffic to a customer's mobile. `smsConsent.ts`
  // honours STOP coming back; this is the half that says so. Last, so the
  // link stays above it on a small screen.
  const sms = buildQuoteLinkSms(smsBase);
  assert.match(sms, /Reply STOP to opt out\.$/);
  assert.ok(sms.indexOf(smsBase.link) < sms.indexOf('Reply STOP'));
});

test('it fits three segments, and the LINK survives the trim', () => {
  const sms = buildQuoteLinkSms({
    ...smsBase,
    projectTitle: 'Full rear elevation rebuild including the deck, the railings, the stairs, '
      + 'the footings, the skirting and every last piece of trim on the back of the house',
  });
  assert.ok(sms.length <= 480, `too long: ${sms.length}`);
  assert.ok(sms.includes(smsBase.link), 'a trim must never eat the URL');
  assert.match(sms, /Reply STOP to opt out\.$/);
});

test('no price and no deposit still reads properly', () => {
  // A total of zero is a quote still being priced; "$0.00" in a text reads as
  // a mistake rather than as an absence.
  const sms = buildQuoteLinkSms({ companyName: 'Black Phoenix Builds', total: 0, link: smsBase.link });
  assert.ok(!/\$0\.00/.test(sms));
  assert.ok(!/undefined|NaN/.test(sms));
  assert.ok(sms.includes(smsBase.link));
});

test('THE ROUTE TEXTS THROUGH THE CONSENT DOOR, never around it', () => {
  // There is one number on this account and it carries the on-call emergency
  // pages. A complaint earned by a bypassed check suspends that line.
  const server = readFileSync('supabase/functions/server/index.tsx', 'utf8');
  const route = server.slice(server.indexOf("quotes/generate-link'"));
  const block = route.slice(0, route.indexOf('\napp.'));
  assert.match(block, /sendTextMessage\(toE164\(smsTo\), sms, 'transactional'\)/);
  /* A CALL, not a mention — the comment above that line names `sendBirdSms`
     to say why it is not used, and the first version of this test failed on
     its own prose. */
  assert.ok(!/sendBirdSms\s*\(/.test(block), 'never the raw transport');
  assert.match(block, /buildQuoteLinkSms/);
  // The phone comes from the record unless the caller names one — the same
  // rule the email leg follows.
  assert.match(block, /body\.phone \|\| quote\.clientPhone \|\| quote\.customerPhone/);
  // And a failed text neither undoes the link nor fails the request.
  assert.match(block, /texted = \{ sent: false, to: smsTo, error:/);
  assert.match(block, /expiresInDays: QUOTE_LINK_DAYS, emailed, texted/);
});

/* ── the toolbar at the top of the editor ───────────────────────────────── */

test('THE TOP ROW HAS ONE SHAPE AND ONE EMPHASIS', () => {
  /*
   * Eric, 2026-11-30: "can you fix the buttons in the top of the quote editor
   * as well the are all mis matched".
   *
   * Seven controls, each written at a different moment, each picking its own
   * look: orange filled, orange outline, purple outline, blue outline, grey
   * outline, red outline. Five accent colours for one row of actions — so
   * none of them read as emphasis, and the one button that genuinely matters
   * could not stand out by being coloured because everything already was.
   * Only one carried `min-h-11`, so it also stood taller than its neighbours,
   * which is the part the eye catches first.
   */
  const editor = readFileSync('src/app/components/QuoteToContractEditor.tsx', 'utf8')
    .split('\r\n').join('\n');

  /*
   * Eric, 2026-11-30: "can we make them look like the buttons on the
   * unified dash revenue owed to you overdue active job but make them half
   * the size". So the row borrows `StatCard` from CommandCenterHome — a
   * bordered, gradient-tinted tile with a small uppercase label — at half
   * its height. 44px is also the minimum tap target this row needs on a
   * phone, so the two constraints agree rather than compete.
   */
  /* A plain string, not a regex: the class list contains `text-[11px]`, and
     `[11px]` in a regex is a character class — the first version of this line
     matched nothing and said so for the wrong reason. */
  assert.ok(
    editor.includes(
      "const TOOLBAR_CARD = 'inline-flex min-h-11 items-center gap-2 rounded-xl border"
      + " bg-gradient-to-br px-3 py-2 text-[11px] font-bold uppercase tracking-wide"
      + " transition hover:brightness-125 disabled:opacity-50';",
    ),
    'the row shares one card shape, half the height of a StatCard',
  );

  // EXACTLY ONE filled button in the row: the one that asks for money.
  const primaryUses = (editor.match(/className=\{TOOLBAR_PRIMARY\}/g) || []).length;
  assert.equal(primaryUses, 1, 'only one action in this row is emphasised');

  // And the colours that meant nothing are gone from it.
  /* The row runs from the first toolbar button to the tab strip beneath it.
     Bounded by the shared class rather than by a label — the labels carry
     emoji and non-breaking characters, and `indexOf` on one of those returned
     -1, which silently made this window the whole file. */
  const row = editor.slice(
    editor.indexOf('className={showWorkRequestDrawer ? TOOLBAR_QUIET_ON : TOOLBAR_QUIET}'),
    editor.indexOf('Main Tabs'),
  );
  assert.ok(row.length > 2000, 'the toolbar was located');
  assert.ok(!/purple-500\/40|purple-600\/10/.test(row), 'no purple for the estimator');
  assert.ok(!/blue-500\/40|blue-600\/10/.test(row), 'no blue for the customer view');

  // Red survives, because it is the only destructive control here.
  /*
   * Red survives on the delete, as a gradient tint like the rest of the row.
   *
   * It USED to go solid at its armed step, and that assertion lived here. On
   * 2026-12-13 the tile stopped arming altogether: it opens the shared
   * `DeleteQuoteButton` dialog instead, because the three-click relabelling
   * sent nothing on the first two presses and Eric lost five deletions to it
   * — *"i just deleted 5 quotes and they are still there why?"*. There is no
   * armed state left to be emphatic about, which is the point.
   */
  assert.match(row, /from-red-600/, 'delete stays red');
  assert.match(row, /<DeleteQuoteButton/, 'the delete opens the shared dialog');
  assert.doesNotMatch(row, /deleteStep/, 'the tile arms itself again instead of asking once');
});

test('AND THE BUTTONS INSIDE THE SCREEN, NOT JUST THE SEVEN AT THE TOP', () => {
  /*
   * Eric, 2026-11-30: *"WHY DIDNT the buttons in the editor change in the
   * editor like i asked to look like the button in the unified dash"*, and
   * within the hour *"lets change the pipeline top buttons as well they dont
   * look good"*.
   *
   * THREE PASSES TO REACH ONE SCREEN, which is the thing this test exists to
   * stop happening a fourth time. The first fixed the seven buttons at the top
   * of the editor. Nineteen more in the body of the same file were not
   * touched; six more in `QuoteProcessEnhancements`, which renders INSIDE that
   * editor, were not either; and the pipeline's own top row was five controls
   * in three looks. Each pass fixed whichever file was open, because that is
   * where the look lived.
   *
   * So the look lives in `src/app/lib/actionButtons.ts` now, and this asserts
   * that the screens take it from there rather than keeping a copy.
   */
  const read = (p: string) => readFileSync(p, 'utf8').split('\r\n').join('\n');
  /* Comments stripped: the notes quote the glow they removed, and a search of
     the raw files would find their own explanations. */
  const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');

  const shared = read('src/app/lib/actionButtons.ts');
  const screens = {
    'src/app/components/QuoteToContractEditor.tsx': 19,
    'src/app/components/QuoteProcessEnhancements.tsx': 6,
    /*
     * 7, not the 5 the top row started with: the crew block added two more
     * (the person toggle, which is one button rendered in two states, and the
     * Book control). The count is deliberately exact — a button written the
     * old way fails here rather than on Eric's screen — so it moves when the
     * screen does, with a note saying why.
     */
    'src/app/pages/UnifiedProjectPipeline.tsx': 7,
  };

  /* ONE DEFINITION, and these are the figures Eric named: the StatCard tile. */
  assert.ok(
    shared.includes(
      "export const ACTION_CARD =\n  'inline-flex items-center gap-2 rounded-lg border"
      + " bg-gradient-to-br px-3 py-1.5 text-sm font-bold transition"
      + " hover:brightness-125 disabled:opacity-50';",
    ),
    'the body size is not the shape it was agreed to be',
  );
  assert.match(shared, /ACTION_CARD_LG =\n  'inline-flex[^']*px-4 py-2/, 'the bigger actions keep their size');
  assert.match(shared, /ACTION_CARD_SM =\n  'inline-flex[^']*px-3 py-1 /, 'the dense chips have a size too');

  /* And the accents that survive are the ones that say something. */
  assert.match(shared, /const GO = 'border-green-500\/30/, 'green no longer means money or forward');
  assert.match(shared, /const PRIMARY = 'border-orange-500\/30/, "the app's own accent is no longer the emphasis");
  assert.match(shared, /const DANGER = 'border-red-500\/30/, 'red no longer means destructive');

  for (const [path, expected] of Object.entries(screens)) {
    const code = strip(read(path));

    assert.match(
      code,
      /from '(\.\.\/)?lib\/actionButtons'/,
      path + ' keeps its own copy of the look instead of importing it',
    );

    const uses = (code.match(/ACTION_[A-Z_]+\}/g) || []).length;
    assert.equal(uses, expected, path + ': the number of converted buttons moved');

    /*
     * TWO GLOWS SURVIVE IN THE EDITOR, AND THEY ARE NOT ACTIONS.
     *
     * The contract-type cards — Standard against Blockchain — are a choice
     * between two things, where the colour is which option this is rather than
     * decoration on an action. `border-2` is what separates them from a row of
     * actions, and flattening them would make the selected one unreadable. The
     * vendor cards are the same: blue is Lowe's, orange is Home Depot.
     */
    const glowing = code.match(/className="[^"]*hover:shadow-\[0_0_[^"]*"/g) || [];
    assert.ok(
      glowing.every((c) => c.includes('border-2')),
      path + ': an action button is glowing again',
    );
  }
});
