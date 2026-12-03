/**
 * A failed sign-in has to help the person in front of it without telling a
 * stranger which addresses are real.
 *
 * Josh, 2026-12-03: invited, no password ever set, never signed in, told
 * "password is incorrect" — with three unused invitation links in the KV store
 * and, on the portal door, a "Forgot password?" button that had no onClick and
 * did nothing when pressed. Four of eight invited accounts were in that state,
 * the oldest since September.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { signInMessage, signInFailureKind } from '../src/app/lib/signInMessage.ts';

/* ── classification ──────────────────────────────────────────────────────── */

test('SUPABASE SAYS THE SAME THING FOR A WRONG PASSWORD AND NO PASSWORD', () => {
  /*
   * This is the whole reason Josh was stuck. `Invalid login credentials` is
   * the answer for a mistyped password, for an account that has never had one,
   * and for an address with no account at all. The client cannot tell them
   * apart — so the message must serve all three.
   */
  assert.equal(signInFailureKind(new Error('Invalid login credentials')), 'credentials');
  assert.equal(signInFailureKind(new Error('Invalid credentials')), 'credentials');
  assert.equal(signInFailureKind({ message: 'invalid_grant' }), 'credentials');
});

test('a missing account is NOT told apart from a wrong password', () => {
  /* Deliberate. See the enumeration note in signInMessage.ts. */
  assert.equal(signInFailureKind(new Error('User not found')), 'credentials');
  assert.equal(
    signInMessage(new Error('User not found')),
    signInMessage(new Error('Invalid login credentials')),
    'an unknown address and a wrong password must read identically',
  );
});

test('an unconfirmed address is its own case, because the way out differs', () => {
  /*
   * Checked BEFORE the credential patterns. Telling this person to "try your
   * password again" is a loop with no exit — the password is fine and the
   * address is the problem.
   */
  assert.equal(signInFailureKind(new Error('Email not confirmed')), 'unconfirmed');
  assert.equal(signInFailureKind({ message: 'email_not_confirmed' }), 'unconfirmed');
});

test('rate limiting and a dead network are not credential problems', () => {
  assert.equal(signInFailureKind(new Error('Too many requests')), 'rate-limited');
  assert.equal(signInFailureKind(new Error('Request rate limit reached')), 'rate-limited');
  assert.equal(signInFailureKind(new TypeError('Failed to fetch')), 'offline');
  assert.equal(signInFailureKind(new Error('Load failed')), 'offline');
});

test('anything unrecognised stays unknown rather than being guessed at', () => {
  assert.equal(signInFailureKind(new Error('Database is on fire')), 'unknown');
  assert.equal(signInFailureKind(null), 'unknown');
  assert.equal(signInFailureKind(undefined), 'unknown');
  assert.equal(signInFailureKind({}), 'unknown');
  assert.equal(signInFailureKind(''), 'unknown');
});

/* ── the wording ─────────────────────────────────────────────────────────── */

test('THE CREDENTIALS MESSAGE NAMES THE INVITATION, which is what Josh needed', () => {
  const msg = signInMessage(new Error('Invalid login credentials'));
  assert.match(msg, /invited/i, 'the case that was silently failing has to be named');
  assert.match(msg, /Forgot password/i, 'and it has to point at the thing that works');
});

test('it never states that the account exists, or that it has no password', () => {
  /*
   * The message may raise the invitation as a POSSIBILITY. The moment it
   * asserts something about this particular address, the login page becomes an
   * address-checker for anyone who can load it.
   */
  const msg = signInMessage(new Error('Invalid login credentials'));
  assert.ok(!/no password|never set|account exists|not registered|no account/i.test(msg), msg);
  assert.match(msg, /if you were invited/i, 'a conditional, not a statement');
});

test('the unconfirmed message says the reset link does BOTH things', () => {
  /*
   * `/auth/reset-password` passes `email_confirm: true` precisely so these
   * accounts can be rescued. Somebody told only to "confirm your email" would
   * go looking for a confirmation mail that was never deliverable.
   */
  const msg = signInMessage(new Error('Email not confirmed'));
  assert.match(msg, /Forgot password/i);
  assert.match(msg, /confirms/i);
});

test('an unknown failure keeps its own text rather than being flattened', () => {
  assert.equal(signInMessage(new Error('Database is on fire')), 'Database is on fire');
  assert.equal(signInMessage(null), 'Could not sign you in. Please try again.');
});

test('every message is a finished sentence', () => {
  for (const err of [
    new Error('Invalid login credentials'), new Error('Email not confirmed'),
    new Error('Too many requests'), new TypeError('Failed to fetch'), null,
  ]) {
    const msg = signInMessage(err);
    assert.ok(msg.length > 0 && /[.!]$/.test(msg), JSON.stringify(msg));
  }
});

/* ── and both doors use it ───────────────────────────────────────────────── */

test('BOTH SIGN-IN SCREENS USE IT — one wording, not two', () => {
  /*
   * There are exactly two callers of `signIn()`. PortalAccess is the one
   * invitees arrive at, and it was throwing Supabase's raw string at the
   * toast. A fix applied to only one door leaves the other saying the thing
   * that trapped Josh.
   */
  for (const path of ['src/app/pages/Login.tsx', 'src/app/pages/PortalAccess.tsx']) {
    const src = readFileSync(path, 'utf8');
    assert.match(src, /import \{ signInMessage \} from '\.\.\/lib\/signInMessage'/, path);
    assert.match(src, /signInMessage\(error\)/, `${path} has to actually use it`);
  }

  /*
   * And the old hand-rolled wording is gone, not sitting beside the new one.
   *
   * Matched on the toast CALL rather than the bare phrase: the comment that
   * replaced this code quotes the old string to explain what was wrong with
   * it, and a test that cannot tell a quotation from a live message would
   * forbid recording why the change was made.
   */
  const login = readFileSync('src/app/pages/Login.tsx', 'utf8');
  assert.ok(!/toast\.error\(\s*['"`]Incorrect email or password/.test(login),
    'the message that told Josh he had a password must not survive');
  assert.ok(!/msg\.includes\('invalid login credentials'\)/.test(login),
    'and nor must the hand-rolled classification it was attached to');

  const portal = readFileSync('src/app/pages/PortalAccess.tsx', 'utf8');
  assert.ok(!/if \(error\) throw error;/.test(portal),
    'the portal door must not throw the raw Supabase error any more');
});

/* ── and the way out has to be a real door ───────────────────────────────── */

test('"FORGOT PASSWORD?" ACTUALLY DOES SOMETHING ON BOTH SCREENS', () => {
  /*
   * PortalAccess rendered `<button type="button" className="…">Forgot
   * password?</button>` — no onClick, no handler, nothing. It looked like the
   * way out and did nothing when pressed, on the door invitees arrive at.
   *
   * Found only because the new sign-in message tells people to use it. A
   * message pointing at a dead control is worse than the one it replaced, so
   * this is asserted rather than left to be noticed again: both screens must
   * route somewhere, and `forgot-password` must be a page the app serves.
   */
  for (const path of ['src/app/pages/Login.tsx', 'src/app/pages/PortalAccess.tsx']) {
    const src = readFileSync(path, 'utf8').split('\r\n').join('\n');
    const at = src.indexOf('Forgot password?');
    assert.ok(at > 0, `${path} must still offer a way out`);

    /* The control it sits in, back to the opening <button. */
    const control = src.slice(src.lastIndexOf('<button', at), at);
    assert.match(control, /onClick=/, `${path}: the button must have a handler`);
    assert.match(control, /forgot-password/, `${path}: and it must lead to the reset page`);
  }

  /*
   * And the destination is real. forgot-password is not in routes.tsx's map —
   * App.tsx serves it as a public page — so checking the map alone would have
   * called a working link dead.
   */
  const app = readFileSync('src/app/App.tsx', 'utf8');
  assert.match(app, /pageToRender === "forgot-password"/,
    'App.tsx has to actually render the page both buttons point at');
});
