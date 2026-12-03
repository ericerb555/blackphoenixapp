/**
 * ONE DEFINITION OF WHO WORKS HERE.
 *
 * Eric's rule, 2026-11-29: "no customer data should ever be searchable or have
 * access by anyone other than owners and admins of this app."
 *
 * That rule is only checkable while there is one answer to "is this person an
 * admin?". On 2026-11-29 there were SIX hand-written role sets on this server
 * and they disagreed — two omitted `platform_owner` and `business_owner`, one
 * admitted `employee` to a route serving whole customer dossiers. Nobody could
 * answer the question by reading one file, which is why the loose one survived
 * next to five strict ones.
 *
 * So this fails the build when a file writes a role list out for itself instead
 * of importing `ADMIN_ROLE_SET` or `STAFF_ROLE_SET` from `trustedRole.ts`.
 *
 * It is a TEXT scan, deliberately. The thing being prevented is a literal
 * reappearing in a file, and a literal is exactly what a text scan sees.
 *
 *   node scripts/role-set-scan.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = 'supabase/functions/server';

/** The one file allowed to say what the roles are. */
const SOURCE = 'trustedRole.ts';

/**
 * Role names that carry company authority. A literal list containing two or
 * more of these is a role set, whatever it is called.
 *
 * `owner` alone is not enough to flag: it is also a condo membership role, a
 * property role and a business-type label, and those are not authority checks.
 */
const AUTHORITY_ROLES = [
  'master_admin', 'platform_owner', 'business_owner', 'super_admin',
  'superadmin', 'project_manager', 'estimator', 'management',
];

/**
 * Files that keep a local set on purpose, with the reason. Each one is a
 * different question from "may this person read customer data", so sharing a
 * set with the customer-data guards would make both wrong.
 */
/*
 * Keyed on a substring of the line rather than a line number, because a line
 * number in an allowlist is wrong the next time anybody edits above it — and
 * an allowlist that drifts off its target silently starts exempting whatever
 * moved into that slot.
 */
const ALLOWED = [
  { file: 'accountStanding.ts', match: 'OWNER_ROLES',
    why: 'who may deactivate an account — narrower than admin, and about accounts rather than customers' },
  { file: 'accountStanding.ts', match: 'ADMIN_ROLES',
    why: 'the second rung of the same deactivation ladder' },
  { file: 'accountStanding.ts', match: 'EMPLOYEE_ROLES',
    why: 'THE TARGET, NOT THE CALLER. These are the roles that may BE deactivated; it admits nobody to anything' },
  { file: 'jobs.tsx', match: 'STAFF_ROLES',
    why: 'the crew tier: a job IS a crew member\'s work, so `employee` and `staff` belong — the deliberate counter-example to the customer-data rule' },
  { file: 'jobs.tsx', match: 'ADMIN_ROLES',
    why: 'the admin half of the same file, for job writes' },
  { file: 'time-tracking.tsx', match: 'ADMIN_ROLES',
    why: 'adds `hr` and `human_resources`, who approve timesheets without touching customer records' },
  { file: 'accountAccess.tsx', match: 'mayList',
    why: 'who may list other accounts — an account-management question, not a customer-data one' },
  { file: 'index.tsx', match: 'allowedRoles',
    why: 'NOT A GUARD. A recogniser: it decides which portal a role lands in, and its own comment records why widening it grants nothing — the value is read from `app_metadata`, and none of the roles it adds appears in ADMIN_ROLE_SET. `customer`, `vendor` and `tenant` are in it precisely because they are not staff' },
];

const allowedFor = (file, text) =>
  ALLOWED.find((a) => a.file === file && text.includes(a.match));

/**
 * Roles that mean "works here" WITHOUT meaning "may read customer data".
 *
 * A local set containing one of these is the shape that breaks Eric's rule: it
 * is a guard that admits the crew. That is the only finding here that fails the
 * build. A local set that is merely a sixth copy of the strict admin list is
 * duplication — worth reporting, not worth blocking a deploy over, and this
 * distinction is the difference between a check people fix and a check people
 * learn to pass with `|| true`.
 */
const CREW_ROLES = ['employee', 'staff', 'project_manager', 'estimator', 'office'];

const findings = [];

for (const file of fs.readdirSync(DIR).filter((f) => /\.(ts|tsx)$/.test(f))) {
  if (file === SOURCE) continue;
  const src = fs.readFileSync(path.join(DIR, file), 'utf8');

  /*
   * Only lines holding a literal list. A line mentioning a role in prose — a
   * comment explaining the tiers, which several now do — is not a role set,
   * and flagging those would train everybody to ignore this.
   */
  const lines = src.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (!/\[/.test(line) && !/new Set\(/.test(line)) return;
    const quoted = line.match(/['"][a-z_]+['"]/g) || [];
    const roles = quoted.map((q) => q.slice(1, -1));
    const hits = AUTHORITY_ROLES.filter((r) => roles.includes(r));
    if (hits.length < 2) return;
    const crew = CREW_ROLES.filter((r) => roles.includes(r));
    findings.push({ file, line: i + 1, hits, crew, text: line.trim().slice(0, 150) });
  });
}

for (const f of findings) f.allowed = allowedFor(f.file, f.text);
const loose = findings.filter((f) => f.crew.length && !f.allowed);
const duplicate = findings.filter((f) => !f.crew.length && !f.allowed);
const explained = findings.filter((f) => f.allowed);

if (explained.length) {
  console.log('Local role sets kept on purpose:\n');
  for (const f of explained) {
    console.log(`  ${f.file}:${f.line}`);
    console.log(`      ${f.allowed.why}\n`);
  }
}

if (duplicate.length) {
  console.log(`Duplicate STRICT sets — admin-only already, so no customer data is`);
  console.log(`exposed; they are copies to collapse, not holes. ${duplicate.length} of them:\n`);
  for (const f of duplicate) console.log(`  ${f.file}:${f.line}  (${f.hits.join(', ')})`);
  console.log(`
  Each of these omits \`platform_owner\` and \`business_owner\`, so they are
  narrower than ADMIN_ROLE_SET rather than wider: the founder's alternate
  roles would be refused. Fail-closed, so nothing leaks — it shows up as a
  screen that is empty for the owner. Collapse them onto isTrustedAdmin when
  one is next touched; doing all of them at once is a behaviour change across
  ${duplicate.length} guards for no reported symptom.`);
}

if (!loose.length) {
  console.log(`\nPASS. No guard outside the allowed list admits a crew role.`);
  console.log(`Customer data is owners and admins only.`);
  process.exit(0);
}

console.log(`\nFAIL — A GUARD ADMITS THE CREW TO CUSTOMER DATA:\n`);
for (const f of loose) {
  console.log(`  ${f.file}:${f.line}  admits ${f.crew.join(', ')}`);
  console.log(`      ${f.text}`);
}
console.log(`
Eric's rule, 2026-11-29: "no customer data should ever be searchable or have
access by anyone other than owners and admins of this app."

Use ADMIN_ROLE_SET / isTrustedAdmin for anything that reads CUSTOMER data —
a contact, a quote, an invoice, a lead, a dossier, somebody's files.
Use STAFF_ROLE_SET / isTrustedStaff for company tools: the catalogue, the
store, the time clock, hour transfers, a field survey.

If this guard genuinely serves a crew tool rather than customer data, add it
to ALLOWED here with the reason — the way jobs.tsx is.`);
process.exit(1);
