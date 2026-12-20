/**
 * THE PHASE 2 TABLES, AND WHO MAY READ THEM.
 *
 * Eric's brief: "Tables: leads, quotes, jobs, orders, products, deck_plans" and
 * "Database changes only through Supabase migrations, with row-level security."
 *
 * The migration is the deliverable, so this test reads the migration. It cannot
 * reach a database — that is what applying it to a branch is for — but the
 * POSTURE is a decision rather than an implementation detail, and a decision
 * belongs where a reviewer and a future session can see it stated.
 *
 * The three things it holds, each of which has gone wrong somewhere in this
 * codebase before:
 *
 *   1. RLS enabled at all. A table with policies and `enable row level
 *      security` missing is a table with no policies.
 *   2. An anonymous row cannot be read by an anonymous request. `owner_id` is
 *      nullable because the junk pricer is public — so `owner_id = auth.uid()`
 *      alone is TRUE when both sides are null, which is every signed-out
 *      request. The null check is the whole fix.
 *   3. No blanket grant to signed-in company-side accounts. Eric's rule of
 *      2026-11-29 — customer data is owners and admins only — is enforced by
 *      `trustedRole.ts` through the edge function, and a permissive
 *      `authenticated` policy here would quietly undo it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const DIR = join(root, 'supabase/migrations');

const file = readdirSync(DIR).find((f) => f.includes('phase2_business_records_with_rls'));
assert.ok(file, 'the phase 2 migration should exist');
const sql = readFileSync(join(DIR, file!), 'utf8').split('\r\n').join('\n');

const CUSTOMER_TABLES = ['leads', 'quotes', 'jobs', 'orders'];
const CATALOGUE_TABLES = ['products', 'deck_plans'];

test('all six tables exist, with the ids the business already prints', () => {
  for (const t of [...CUSTOMER_TABLES, ...CATALOGUE_TABLES]) {
    assert.match(sql, new RegExp(`create table if not exists public\\.${t} \\(`), t);
    /* Text ids, not uuids: `est_…`, `wr_…` and `qt-…` are on documents
       customers hold, and a new uuid makes a record unmatchable to its own
       history. */
    assert.match(sql, new RegExp(`create table if not exists public\\.${t} \\(\\n  id\\s+text primary key`), `${t} id`);
  }
});

test('row-level security is ENABLED, not just policed', () => {
  for (const t of [...CUSTOMER_TABLES, ...CATALOGUE_TABLES]) {
    assert.match(sql, new RegExp(`alter table public\\.${t}\\s+enable row level security;`), t);
  }
  /* And forced on the customer-owned four, so even a table owner cannot read
     around the policies. */
  for (const t of CUSTOMER_TABLES) {
    assert.match(sql, new RegExp(`alter table public\\.${t}\\s+force row level security;`), t);
  }
});

test('an anonymous row is not readable by an anonymous request', () => {
  /*
   * THE ONE THAT WOULD HAVE BEEN SILENT. `owner_id` is nullable because an
   * estimate exists before the account does — so `owner_id = auth.uid()` is
   * null = null, which Postgres answers as NULL, not TRUE... but a policy that
   * compared them without the null guard would still be one edit away from
   * leaking every unclaimed estimate. It is written explicitly.
   */
  assert.match(sql, /owner_id is not null and owner_id = \(select auth\.uid\(\)\)/);
  assert.ok(
    !/using \(owner_id = \(select auth\.uid\(\)\)\)/.test(sql),
    'a policy compares owner_id without the null guard',
  );
});

test('a customer may create a lead and nothing else', () => {
  /* A quote is what we charge, a job is work committed to, an order is money.
     A customer who could insert one could book work nobody priced. */
  assert.match(sql, /create policy leads_owner_insert on public\.leads/);
  for (const t of ['quotes', 'jobs', 'orders']) {
    assert.ok(
      !new RegExp(`create policy ${t}_owner_insert`).test(sql),
      `${t} has an insert policy for customers`,
    );
  }
  assert.match(sql, /grant select, update on table public\.quotes, public\.jobs, public\.orders to authenticated;/);
});

test('the catalogue is readable by a stranger, and writable by nobody but the server', () => {
  for (const t of CATALOGUE_TABLES) {
    assert.match(sql, new RegExp(`create policy ${t}_public_read on public\\.${t}`), t);
  }
  /* Published rows only — an unpublished product is not a public one. */
  assert.equal((sql.match(/using \(visible = true\)/g) || []).length, 2);
  assert.match(sql, /revoke insert, update, delete on table public\.products, public\.deck_plans from anon, authenticated;/);
});

test('customer records are revoked from anon outright', () => {
  assert.match(
    sql,
    /revoke all on table public\.leads, public\.quotes, public\.jobs, public\.orders from anon;/,
  );
});

test('there is no second authority written in SQL', () => {
  /*
   * Staff and admin are decided by `trustedRole.ts` reading `app_metadata`, and
   * the edge function applies them. A policy here that granted every signed-in
   * company-side account a view of customer rows would be a second answer to
   * "who is an administrator" — and the looser answer always wins.
   */
  /* The CODE, not the commentary: the header explains that authority is read
     from `app_metadata` through `trustedRole.ts`, and saying so is the point. */
  const code = sql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/app_metadata/.test(code), 'a policy is reading roles out of the token');
  assert.ok(!/is_admin|staff/i.test(code), 'a role check has been written into SQL');
  assert.match(sql, /grant all on table[\s\S]*?to service_role;/);
});

test('the engineer-review flag is a column, not a json field', () => {
  /*
   * Over 30 inches, attached to a house, or ground snow over 50 psf — Merrimack
   * NH is 60 — is not buildable from prescriptive tables. `deckStructural.ts`
   * already refuses to size those. The storefront has to be able to refuse to
   * sell one as construction-ready without unpacking a document.
   */
  assert.match(sql, /requires_engineer_review boolean not null default false/);
  assert.match(sql, /ground_snow_psf integer/);
});

test('every function it adds pins its search_path', () => {
  /* The repository already found one prune function shipped without it. */
  const functions = sql.match(/create or replace function[\s\S]*?\$\$;/g) || [];
  assert.ok(functions.length >= 1);
  for (const fn of functions) {
    assert.match(fn, /set search_path = ''/, 'a function is missing a pinned search_path');
  }
});

test('it is additive: nothing drops, and the kv store is untouched', () => {
  /*
   * The kv store stays the source of truth until readers are moved one at a
   * time. Two live answers to "what did this job cost" is the failure mode this
   * repository has paid for; a table nobody reads yet cannot disagree.
   */
  assert.ok(!/drop table/i.test(sql), 'the migration drops a table');
  assert.ok(!/kv_store_57095a78/.test(sql.replace(/--.*$/gm, '')), 'the migration touches the kv store');
  /* `drop policy if exists` and `drop trigger if exists` are re-runnability,
     not destruction — but nothing else may be dropped. */
  for (const m of sql.match(/drop \w+/gi) || []) {
    assert.match(m.toLowerCase(), /drop (policy|trigger)/, `unexpected ${m}`);
  }
});
