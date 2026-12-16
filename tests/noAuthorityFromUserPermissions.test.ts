/**
 * NOTHING DECIDES AUTHORITY FROM `user_permissions`.
 *
 * `tasks/found-not-fixed.md`, 2026-11-16: ten server modules gated on a
 * fine-grained permissions record that nothing writes. Nine of those reads were
 * cleaned up over the following month — `design-links`, `identity`, `plans` and
 * `time-tracking` all carry the note. What the entry missed, and what was found
 * on 2026-12-15 while closing it, is that `auth.tsx` still had FOUR admin
 * routes gating on it:
 *
 *     GET    /admin/users
 *     PATCH  /admin/users/:userId/role
 *     PATCH  /admin/users/:userId/status
 *     DELETE /admin/users/:userId
 *
 *     const isAdmin = roleData?.role_name === "master_admin"
 *       || roleData?.role_name === "admin"
 *       || roleData?.permissions?.all === true;
 *
 * `/auth/signup` is the only writer and always writes `role_name: "client"`
 * with `permissions: {}` — six rows in production, all identical — so those
 * four answered 403 to everybody, the owner included. And the role route wrote
 * the new role back into the same unread record, so a promotion would have
 * changed what the browser was told and not what the server enforces.
 *
 * Both directions are held here: the record may not grant, and the role this
 * server REPORTS is the one it ENFORCES.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const DIR = join(root, 'supabase/functions/server');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

const auth = read('supabase/functions/server/auth.tsx');

test('no server file authorises on a permissions record', () => {
  /* The exact shape of the gate that was there, and any other spelling of
     "this record says admin, so let them". */
  const offenders: string[] = [];
  for (const file of readdirSync(DIR)) {
    if (!/\.tsx?$/.test(file)) continue;
    const src = readFileSync(join(DIR, file), 'utf8');
    /* Comments explaining the removal are expected; code is not. */
    const lines = src.split(/\r?\n/).filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l));
    const body = lines.join('\n');
    if (/roleData\?\.role_name\s*===/.test(body)) offenders.push(`${file}: roleData.role_name gate`);
    if (/permissions\?\.all\s*===\s*true/.test(body)) offenders.push(`${file}: permissions.all gate`);
  }
  assert.deepEqual(offenders, [], offenders.join('; '));
});

test('the four duplicate admin routes are gone', () => {
  for (const route of [
    '"/make-server-3eae23a6/admin/users"',
    '"/make-server-3eae23a6/admin/users/:userId/role"',
    '"/make-server-3eae23a6/admin/users/:userId/status"',
    '"/make-server-3eae23a6/admin/users/:userId"',
  ]) {
    assert.ok(
      !auth.includes(`authRouter.get(${route}`)
      && !auth.includes(`authRouter.patch(${route}`)
      && !auth.includes(`authRouter.delete(${route}`),
      `${route} is back — it refuses everyone and writes a role nothing reads`,
    );
  }
  /* And the reason is left where the next person will look for it. */
  assert.match(auth, /THE FOUR `\/admin\/users` ROUTES WERE REMOVED/);
});

test('the role this server reports is the role it enforces', () => {
  /* `/auth/verify` answered from the KV record, so an account promoted on the
     team screen was still told it was a customer. */
  assert.match(auth, /role: trustedRole\(user\) \|\| roleData\?\.role_name \|\| "client",/);
  assert.match(auth, /import \{ trustedRole \} from "\.\/trustedRole\.ts";/);
  assert.ok(
    !/role: roleData\?\.role_name \|\| "client",/.test(auth),
    'the reported role is back to the unwritten record',
  );
});

test('there is still exactly one place that changes a role', () => {
  /* `POST /team/members/role` — it reads trustedRole, refuses an account that
     does not exist, respects deactivation, and writes the bag the server
     reads. A second writer is how the first one stops being true. */
  const team = read('supabase/functions/server/teamDirectory.ts');
  assert.match(team, /\/team\/members\/role/);
  const writers = readdirSync(DIR)
    .filter((f) => /\.tsx?$/.test(f))
    .filter((f) => /updateUserById\([^)]*\{\s*app_metadata/.test(readFileSync(join(DIR, f), 'utf8')));
  /* Account creation writes app_metadata too; what matters is that auth.tsx is
     no longer in the business of re-roling somebody. */
  assert.ok(!writers.includes('auth.tsx') || !/admin\/users/.test(auth), 'auth.tsx is re-roling again');
});
