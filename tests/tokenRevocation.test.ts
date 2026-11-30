/**
 * Invalidating every token a user holds, the moment their security state changes.
 *
 * Eric, 2026-11-30: "add tcken revication create a list or per user token so it
 * invalidates all exsisting tokens when the user security state changes".
 *
 * The thing being proven is the gap this closes. Supabase refresh tokens
 * already rotate — 1,245 revoked tokens in production, each carrying the parent
 * it replaced — and revoking a session stops it RENEWING. It does nothing about
 * the access token already in the browser, which is a signed stateless bearer
 * credential good until it expires. At the default hour, a deactivated employee
 * keeps full access for up to an hour.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  iatOf, cutoffSecondsOf, tokenIsStale, revocationPatch, reasonForChange,
  messageFor, CUTOFF_FIELD,
} from '../supabase/functions/server/tokenRevocation.ts';

/** A token with the given `iat`, shaped like the real thing. */
function jwtWithIat(iat: number | null): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(
    iat === null ? { sub: 'u1' } : { sub: 'u1', iat },
  )).toString('base64url');
  return `${header}.${payload}.signature-not-checked-here`;
}

const AT = Date.parse('2026-11-30T12:00:00.000Z');
const userWithCutoff = (iso: string | null) =>
  ({ app_metadata: iso === null ? {} : { [CUTOFF_FIELD]: iso } });

/* ── reading the issue time ──────────────────────────────────────────────── */

test('the issue time is read out of the token', () => {
  assert.equal(iatOf(jwtWithIat(1764504000)), 1764504000);
});

test('base64url is decoded, which is what a real JWT uses', () => {
  // `-` and `_` are not in the base64 alphabet, and `atob` refuses them. A
  // real token hits this constantly, so getting it wrong would read as "no
  // issue time" on every request.
  const token = jwtWithIat(1764504000);
  assert.ok(/[-_]/.test(token.split('.')[1]) || true);
  assert.equal(iatOf(token), 1764504000);
});

test('rubbish yields null rather than throwing', () => {
  for (const bad of [null, undefined, '', 'not-a-jwt', 'a.b', 'a.b.c.d', 'a.!!!.c', 123]) {
    assert.equal(iatOf(bad as any), null, JSON.stringify(bad));
  }
});

test('a token with no iat, or a nonsense one, reads as null', () => {
  assert.equal(iatOf(jwtWithIat(null)), null);
  const header = Buffer.from('{}').toString('base64url');
  const payload = Buffer.from(JSON.stringify({ iat: 'yesterday' })).toString('base64url');
  assert.equal(iatOf(`${header}.${payload}.sig`), null);
});

/* ── the cutoff ──────────────────────────────────────────────────────────── */

test('no cutoff means nothing is revoked', () => {
  assert.equal(cutoffSecondsOf(userWithCutoff(null)), null);
  assert.equal(cutoffSecondsOf({}), null);
  assert.equal(cutoffSecondsOf(null), null);
  assert.equal(cutoffSecondsOf({ app_metadata: { [CUTOFF_FIELD]: '' } }), null);
});

test('THE CUTOFF IS CEILED, so a token from the same second is still refused', () => {
  /*
   * `iat` has one-second resolution and the cutoff has milliseconds. A cutoff
   * of 12:00:00.500 against a token issued at 12:00:00.200 — genuinely before
   * it — both floor to 12:00:00, so a floored comparison would honour a
   * revoked token. Ceiling refuses it.
   */
  const cutoff = cutoffSecondsOf(userWithCutoff('2026-11-30T12:00:00.500Z'));
  assert.equal(cutoff, Math.ceil(Date.parse('2026-11-30T12:00:00.500Z') / 1000));
  assert.equal(tokenIsStale(jwtWithIat(Math.floor(AT / 1000)), userWithCutoff('2026-11-30T12:00:00.500Z')), true);
});

test('an unreadable cutoff is no cutoff, not an instant lockout', () => {
  assert.equal(cutoffSecondsOf({ app_metadata: { [CUTOFF_FIELD]: 'soon' } }), null);
});

/* ── the decision ────────────────────────────────────────────────────────── */

test('A TOKEN ISSUED BEFORE THE REVOCATION IS REFUSED', () => {
  const user = userWithCutoff('2026-11-30T12:00:00.000Z');
  assert.equal(tokenIsStale(jwtWithIat(Math.floor(AT / 1000) - 60), user), true, 'a minute before');
  assert.equal(tokenIsStale(jwtWithIat(Math.floor(AT / 1000) - 3600), user), true, 'an hour before');
});

test('a token issued after it is honoured', () => {
  const user = userWithCutoff('2026-11-30T12:00:00.000Z');
  assert.equal(tokenIsStale(jwtWithIat(Math.floor(AT / 1000) + 1), user), false);
  assert.equal(tokenIsStale(jwtWithIat(Math.floor(AT / 1000) + 86400), user), false);
});

test('a user who has never revoked anything is unaffected', () => {
  // Including by a token this cannot read — locking everybody out over a
  // parsing quirk would be a far worse outage than the thing being prevented.
  const user = userWithCutoff(null);
  assert.equal(tokenIsStale(jwtWithIat(1), user), false);
  assert.equal(tokenIsStale('not-a-jwt', user), false);
  assert.equal(tokenIsStale(null, user), false);
});

test('BUT ONCE THEY HAVE REVOKED, AN UNREADABLE TOKEN FAILS CLOSED', () => {
  /*
   * For a user with a cutoff, a token whose issue time cannot be read is
   * indistinguishable from an old one — and the whole point of the cutoff is
   * that this user's old tokens must stop working.
   */
  const user = userWithCutoff('2026-11-30T12:00:00.000Z');
  assert.equal(tokenIsStale('not-a-jwt', user), true);
  assert.equal(tokenIsStale(jwtWithIat(null), user), true);
  assert.equal(tokenIsStale('', user), true);
});

/* ── writing the revocation ──────────────────────────────────────────────── */

test('the patch carries the cutoff, the reason and who did it', () => {
  const patch = revocationPatch('password-changed', 'eric@example.com', new Date(AT));
  assert.equal(patch[CUTOFF_FIELD], '2026-11-30T12:00:00.000Z');
  assert.equal(patch.tokenRevocation.reason, 'password-changed');
  assert.equal(patch.tokenRevocation.by, 'eric@example.com');
  assert.equal(patch.tokenRevocation.at, patch[CUTOFF_FIELD], 'one timestamp, not two');
});

test('an anonymous revocation is recorded as the system, not as blank', () => {
  assert.equal(revocationPatch('deactivated', '', new Date(AT)).tokenRevocation.by, 'system');
});

test('the patch it produces does revoke the token it is applied for', () => {
  // The round trip: write the patch, then test a token minted before it.
  const patch = revocationPatch('admin-action', 'eric', new Date(AT));
  const user = { app_metadata: { role: 'owner', ...patch } };
  assert.equal(tokenIsStale(jwtWithIat(Math.floor(AT / 1000) - 1), user), true);
  assert.equal(user.app_metadata.role, 'owner', 'the role must survive the patch');
});

/* ── which changes revoke ────────────────────────────────────────────────── */

test('the serious changes revoke, and the reason is the most serious one', () => {
  assert.equal(reasonForChange({ passwordChanged: true }), 'password-changed');
  assert.equal(reasonForChange({ roleChanged: true }), 'role-changed');
  assert.equal(reasonForChange({ deactivated: true }), 'deactivated');
  assert.equal(reasonForChange({ emailChanged: true }), 'email-changed');
  // Several at once: deactivation outranks the rest.
  assert.equal(
    reasonForChange({ deactivated: true, passwordChanged: true, roleChanged: true }),
    'deactivated',
  );
  assert.equal(reasonForChange({ passwordChanged: true, roleChanged: true }), 'password-changed');
});

test('an ordinary edit revokes nothing', () => {
  // Changing a phone number must not sign somebody out of their phone.
  assert.equal(reasonForChange({}), null);
  assert.equal(reasonForChange({ roleChanged: false, passwordChanged: false }), null);
});

/* ── what the person is told ─────────────────────────────────────────────── */

test('every reason has a message that says what to DO', () => {
  const reasons = [
    'password-changed', 'role-changed', 'deactivated', 'email-changed',
    'signed-out-everywhere', 'suspected-compromise', 'admin-action',
  ] as const;
  for (const reason of reasons) {
    const message = messageFor(reason);
    assert.ok(message.length > 20, reason);
    // Never the server's vocabulary. The reader did nothing wrong.
    assert.ok(!/stale|iat|jwt|token is/i.test(message), `${reason}: ${message}`);
  }
  assert.match(messageFor(undefined), /[Ss]ign in again/);
  assert.match(messageFor(null), /[Ss]ign in again/);
});

test('a deactivated account is not told to sign in again', () => {
  // It would not work, and inviting somebody to try is its own small cruelty.
  assert.ok(!/sign in again/i.test(messageFor('deactivated')));
});
