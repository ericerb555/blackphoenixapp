/**
 * What an invited person is asked for, and what survives a reconcile.
 *
 * Eric, 2026-12-01: "when i invite a enployee to a portal i expect them to
 * have anytihng then need to fill out sent to there portal" — "they can choose
 * 1099 sub as well."
 *
 * The two tests that matter most here are the ones about NOT changing things:
 * the live vendor intake keeps its three task ids, and a document somebody has
 * already uploaded is never asked for twice.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  PORTAL_TYPES, requirementsFor, capabilitiesFor, portalIsGated, taxPathOf,
  reconcileRequirements, requirementsComplete, isPortalType,
  portalTypeForApplication,
} from '../supabase/functions/server/portalRequirements.ts';

const ids = (portal: string, context?: any) =>
  requirementsFor(portal, context).map((r) => r.id);

/* ── the employee, and the choice Eric added ─────────────────────────────── */

test('AN INVITED EMPLOYEE IS ASKED TO CHOOSE FIRST', () => {
  const list = requirementsFor('employee');
  assert.equal(list[0].id, 'tax_path', 'the choice decides the rest, so it leads');
  assert.equal(list[0].kind, 'choice');
  assert.deepEqual(list[0].options?.map((o) => o.value), ['employee_w4', 'independent_contractor_1099']);
});

test('the W-4 path asks for employment forms and a background authorisation', () => {
  assert.deepEqual(ids('employee'), ['tax_path', 'identity', 'w9_or_tax', 'background']);
  const forms = requirementsFor('employee').find((r) => r.id === 'w9_or_tax');
  assert.match(String(forms?.label), /W-4/);
});

test('CHOOSING 1099 MAKES THEM A SUBCONTRACTOR, paperwork and all', () => {
  const context = { taxClassification: { requestedPath: 'independent_contractor_1099' } };
  assert.deepEqual(ids('employee', context), ['tax_path', 'identity', 'w9_or_tax', 'insurance']);

  const forms = requirementsFor('employee', context).find((r) => r.id === 'w9_or_tax');
  assert.match(String(forms?.label), /W-9/, 'a contractor files a W-9, not a W-4');

  /*
   * And the background authorisation is gone while a certificate of insurance
   * has appeared — the old code swapped only the tax form and left a
   * contractor being asked for employee paperwork.
   */
  assert.ok(!ids('employee', context).includes('background'));
  assert.ok(ids('employee', context).includes('insurance'));
});

test('absent, blank or unrecognised classification means the employee path', () => {
  for (const c of [undefined, null, {}, { taxClassification: null },
    { taxClassification: { requestedPath: '' } },
    { taxClassification: { requestedPath: 'something_else' } }]) {
    assert.equal(taxPathOf(c as any), 'employee_w4', JSON.stringify(c));
  }
  /*
   * The safe default to SHOW is the one that asks for more. A document asked
   * for and not needed is recoverable; paying somebody as a contractor who
   * should have been on payroll is not.
   */
  assert.ok(ids('employee', {}).includes('background'));
});

/* ── nothing that already worked changes ─────────────────────────────────── */

test("THE LIVE VENDOR'S THREE TASK IDS ARE UNCHANGED", () => {
  /*
   * One real intake exists from the public application path, a vendor, with
   * three required tasks. Its ids are `identity`, `w9_or_tax` and `insurance`.
   * Renaming any of them would orphan that person's uploads.
   */
  assert.deepEqual(ids('vendor'), ['identity', 'w9_or_tax', 'insurance']);
  assert.deepEqual(ids('subcontractor'), ['identity', 'w9_or_tax', 'insurance']);
  assert.deepEqual(ids('property_manager'), ['identity', 'insurance']);
});

test('THE EIGHT UNDECIDED PORTALS ASK FOR NOTHING, rather than something invented', () => {
  /*
   * These lists are now actually delivered. The old base task required a
   * government photo ID of EVERY portal type — harmless while invites got an
   * empty list, and the moment they do not, it starts demanding a driving
   * licence from a customer invited to read a quote.
   */
  for (const portal of ['customer', 'landlord', 'tenant', 'investor', 'advertiser',
    'condo_manager', 'condo_association', 'territory_owner']) {
    assert.deepEqual(requirementsFor(portal), [], portal);
  }
});

test('an unknown portal type gets nothing, not a default set', () => {
  for (const v of ['', null, undefined, 'admin', 'owner', 'EMPLOYEE ', 42, {}]) {
    assert.deepEqual(requirementsFor(v as any), [], JSON.stringify(v));
    assert.equal(isPortalType(v), false, JSON.stringify(v));
  }
});

/* ── the gate ────────────────────────────────────────────────────────────── */

test('GATED WHERE THE PAPERWORK MAKES THE WORK LAWFUL, and nowhere else', () => {
  // Eric: "Gate only where it matters."
  assert.equal(portalIsGated('employee'), true);
  assert.equal(portalIsGated('subcontractor'), true);
  for (const open of ['customer', 'vendor', 'landlord', 'tenant', 'investor',
    'advertiser', 'property_manager', 'condo_manager', 'condo_association',
    'territory_owner']) {
    assert.equal(portalIsGated(open), false, open);
  }
  assert.equal(portalIsGated('nonsense'), false);
});

/* ── what they can do ────────────────────────────────────────────────────── */

test('EVERY PORTAL SAYS WHAT IT IS FOR — all twelve, none empty', () => {
  for (const portal of PORTAL_TYPES) {
    const can = capabilitiesFor(portal);
    assert.ok(can.length >= 3, `${portal} should say at least three things, got ${can.length}`);
    for (const line of can) {
      assert.equal(typeof line, 'string');
      assert.ok(line.trim().length > 20, `${portal}: "${line}" is too thin to be useful`);
    }
  }
});

test("the landlord is told tenant invitations are theirs to send", () => {
  /*
   * A standing rule: a tenant is invited by their landlord, not by Black
   * Phoenix, because invitation authority follows the real-world
   * relationship. The landlord's own portal is the place that sentence lands.
   */
  assert.ok(capabilitiesFor('landlord').some((l) => /tenant/i.test(l) && /yours/i.test(l)));
});

test('an unknown portal promises nothing', () => {
  assert.deepEqual(capabilitiesFor('nope'), []);
  assert.deepEqual(capabilitiesFor(null), []);
});

/* ── reconcile: the retrofit, and what it must not touch ─────────────────── */

test('RECONCILE FILLS AN EMPTY LIST — the ten invited people', () => {
  const fresh = requirementsFor('employee');
  const merged = reconcileRequirements([], fresh);
  assert.deepEqual(merged.map((r) => r.id), ['tax_path', 'identity', 'w9_or_tax', 'background']);
  assert.ok(merged.every((r) => r.status === 'pending'));
});

test('WORK ALREADY DONE IS NEVER ASKED FOR AGAIN', () => {
  const existing = [
    { id: 'identity', label: 'Old wording', required: true, status: 'complete', submittedAt: 'T1', reviewedAt: 'T2' },
    { id: 'w9_or_tax', label: 'Old wording', required: true, status: 'submitted', submittedAt: 'T3' },
  ];
  const merged = reconcileRequirements(existing, requirementsFor('vendor'));

  const identity = merged.find((r) => r.id === 'identity')!;
  assert.equal(identity.status, 'complete', 'a completed item stays complete');
  assert.equal((identity as any).submittedAt, 'T1');
  assert.equal((identity as any).reviewedAt, 'T2');
  /* The wording is refreshed, because that is the current sentence. */
  assert.match(identity.label, /photo ID/);

  assert.equal(merged.find((r) => r.id === 'w9_or_tax')!.status, 'submitted');
  /* And the item they had not been asked for yet appears, pending. */
  assert.equal(merged.find((r) => r.id === 'insurance')!.status, 'pending');
});

test('a requirement no longer asked for drops off', () => {
  const existing = [{ id: 'retired_thing', required: true, status: 'pending' }];
  const merged = reconcileRequirements(existing, requirementsFor('property_manager'));
  assert.deepEqual(merged.map((r) => r.id), ['identity', 'insurance']);
});

test('switching to 1099 mid-onboarding keeps the documents that still apply', () => {
  /*
   * They uploaded ID and a W-9, then elected 1099. ID and the tax document
   * still apply and must not reset; the background authorisation goes and a
   * certificate of insurance appears.
   */
  const existing = reconcileRequirements([], requirementsFor('employee')).map((r) =>
    r.id === 'identity' || r.id === 'w9_or_tax' ? { ...r, status: 'complete' } : r);

  const merged = reconcileRequirements(
    existing,
    requirementsFor('employee', { taxClassification: { requestedPath: 'independent_contractor_1099' } }),
  );
  assert.deepEqual(merged.map((r) => r.id), ['tax_path', 'identity', 'w9_or_tax', 'insurance']);
  assert.equal(merged.find((r) => r.id === 'identity')!.status, 'complete');
  assert.equal(merged.find((r) => r.id === 'w9_or_tax')!.status, 'complete');
  assert.equal(merged.find((r) => r.id === 'insurance')!.status, 'pending');
});

test('rubbish in the stored list does not break the merge', () => {
  const merged = reconcileRequirements(
    [null, undefined, {}, { id: '' }, 'nonsense'] as any,
    requirementsFor('vendor'),
  );
  assert.deepEqual(merged.map((r) => r.id), ['identity', 'w9_or_tax', 'insurance']);
});

/* ── done or not ─────────────────────────────────────────────────────────── */

test('complete means every REQUIRED item is complete', () => {
  assert.equal(requirementsComplete([]), true, 'nothing required is nothing outstanding');
  assert.equal(requirementsComplete([{ required: true, status: 'complete' }]), true);
  assert.equal(requirementsComplete([{ required: true, status: 'submitted' }]), false,
    'submitted is not approved');
  assert.equal(requirementsComplete([{ required: true, status: 'rejected' }]), false);
  assert.equal(requirementsComplete([
    { required: true, status: 'complete' },
    { required: false, status: 'pending' },
  ]), true, 'an optional item does not hold the gate shut');
  assert.equal(requirementsComplete(null as any), true);
});

/* ── the invite form and this file must agree about what a portal is ─────── */

test('EVERY AUDIENCE THE INVITE FORM OFFERS IS A PORTAL TYPE THE SERVER KNOWS', () => {
  /*
   * The one thing the tests above cannot see, because they only look at this
   * side of the wire.
   *
   * `CreatePortalPanel` is the dropdown Eric actually invites people from, and
   * whatever it puts in `portalType` is posted to
   * `/owner-provisioning/invites`, which builds the intake with
   * `requirementsFor(portalType)`. `isPortalType` rejects anything not in
   * `PORTAL_TYPES`, and a rejection is not an error — it returns an empty
   * list. So renaming an option to 'propertymanager', or adding 'contractor'
   * because it reads better in the dropdown, would invite a real person into a
   * portal type the server has never heard of, ask them for nothing, and
   * report success. Silently, which is the only kind of failure this
   * subsystem has ever had.
   *
   * Read out of the component rather than imported: an edge function cannot
   * import from `src/`, which is the same reason `capabilityRegistry.ts` lives
   * where it does.
   */
  const panel = readFileSync('src/app/components/portals/CreatePortalPanel.tsx', 'utf8');
  const offered = [...panel.matchAll(/\{\s*value:\s*'([a-z_]+)'/g)].map((m) => m[1]);

  assert.ok(offered.length >= 10, `expected the ten audiences, found ${offered.length}`);

  for (const audience of offered) {
    assert.ok(
      isPortalType(audience),
      `the invite form offers '${audience}', which is not in PORTAL_TYPES — `
      + 'an invite sent for it would ask the person for nothing and still say it worked',
    );
  }
});

/* ── which portal an application becomes ─────────────────────────────────── */

const becomes = (applicationType: string) => portalTypeForApplication({ applicationType });

test('A LANDLORD WHO APPLIES GETS A LANDLORD PORTAL, not a property manager one', () => {
  /*
   * The bug this function was moved out of `index.tsx` to expose. One line
   * matched 'property', 'landlord' and 'condo' and returned `property_manager`
   * for all three, which took away rent, renewals, leases and inviting their
   * own tenants, and handed them a turn on the on-call rota instead.
   *
   * `SignUpOptionsModal` sends `applicationType: "landlord"` deliberately —
   * there is a comment there about not letting them fall through to a customer
   * portal — so this is the spelling that actually arrives.
   */
  assert.equal(becomes('landlord'), 'landlord');
  assert.equal(becomes('Landlord'), 'landlord', 'case must not decide a portal');
  assert.equal(becomes('landlord-signup'), 'landlord', 'hyphens arrive normalised');
});

test('AN INVESTOR WHO APPLIES IS NOT FILED AS A CUSTOMER', () => {
  /*
   * There was no investor branch at all, so `applicationType: "investor"` —
   * which `InvestorApplication.tsx` sends, from a routed page — fell through
   * to the final `return 'customer'`. The one account type with accreditation
   * and real legal weight behind it was the one being quietly downgraded.
   */
  assert.equal(becomes('investor'), 'investor');
});

test('the condo association and its manager are not the same portal', () => {
  assert.equal(becomes('condo_association'), 'condo_association');
  assert.equal(becomes('condo-association'), 'condo_association', 'as the signup spells it');
  assert.equal(becomes('condo_manager'), 'condo_manager');
  assert.equal(becomes('condo'), 'condo_manager', 'a bare condo is the manager applying');
});

test('EVERY OTHER MAPPING IS EXACTLY AS IT WAS — the move changed nothing else', () => {
  /*
   * The point of this one is the move, not the rule: these are the answers the
   * version in `index.tsx` gave, asserted so that lifting it into a testable
   * file cannot have altered anybody's portal as a side effect.
   */
  assert.equal(becomes('vendor'), 'vendor');
  assert.equal(becomes('subcontractor'), 'subcontractor');
  assert.equal(becomes('service_provider'), 'subcontractor');
  assert.equal(becomes('contractor'), 'subcontractor');
  assert.equal(becomes('advertiser'), 'advertiser');
  assert.equal(becomes('property_manager'), 'property_manager');
  assert.equal(becomes('territory_owner'), 'territory_owner');
  assert.equal(becomes('employee'), 'employee');
  assert.equal(becomes('field_technician'), 'employee', "'tech' still means employee");
  assert.equal(becomes('general'), 'customer');
  assert.equal(becomes(''), 'customer');
});

test('every portal an application can become is a portal that exists', () => {
  /*
   * Otherwise the approval writes a `portal_access` record for a type with no
   * capability list and no requirements, and the person lands nowhere.
   */
  for (const spelling of [
    'vendor', 'subcontractor', 'service_provider', 'advertiser', 'landlord',
    'condo_association', 'condo', 'property_manager', 'territory_owner',
    'employee', 'investor', 'general', '', 'something nobody has thought of',
  ]) {
    const portal = becomes(spelling);
    assert.ok(isPortalType(portal), `'${spelling}' became '${portal}', which is not a portal`);
    assert.ok(capabilitiesFor(portal).length > 0, `'${portal}' has no capability list`);
  }
});

test('EVERY applicationType THE APP ACTUALLY SENDS LANDS WHERE IT SHOULD', () => {
  /*
   * The test that would have caught all three bugs above, and the one that
   * catches the next form somebody adds.
   *
   * A signup form chooses its own `applicationType` string, and the server
   * decides a portal from it. Nothing connected the two, so a form could send
   * a spelling the mapping had never heard of and the applicant would be
   * filed as a customer — silently, because falling through to `customer` is
   * indistinguishable from meaning it. That is exactly what happened to
   * investor, and to condo_manager before its form existed at all.
   *
   * So: every spelling sent anywhere in `src/`, with the portal it must
   * become, written out. A new form fails this until its spelling is added
   * here and in the mapping — which is the point.
   */
  const EXPECTED: Record<string, string> = {
    employee: 'employee',
    field_technician: 'employee',
    vendor: 'vendor',
    subcontractor: 'subcontractor',
    service_provider: 'subcontractor',
    advertiser: 'advertiser',
    investor: 'investor',
    landlord: 'landlord',
    property_manager: 'property_manager',
    condo_association: 'condo_association',
    condo_manager: 'condo_manager',
    territory_owner: 'territory_owner',
    /* The deliberate one: a general enquiry is a customer. */
    general: 'customer',
  };

  const sent = new Set<string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { walk(path); continue; }
      if (!/\.(ts|tsx)$/.test(entry.name)) continue;
      for (const m of readFileSync(path, 'utf8').matchAll(/applicationType: *["']([a-z_]+)["']/g)) {
        sent.add(m[1]);
      }
    }
  };
  walk('src');

  assert.ok(sent.size > 0, 'no applicationType found anywhere — this test has stopped reading');

  for (const spelling of sent) {
    assert.ok(
      spelling in EXPECTED,
      `a form sends applicationType '${spelling}', which this test has never been told about. `
      + 'Add it here AND to portalTypeForApplication, or the applicant becomes a customer.',
    );
    assert.equal(
      portalTypeForApplication({ applicationType: spelling }),
      EXPECTED[spelling],
      `'${spelling}' must become the ${EXPECTED[spelling]} portal`,
    );
  }
});

test('the condo management company can apply, as itself', () => {
  /*
   * Eric, 2026-12-06: "yes build the condo manager form". Before it, the only
   * condo route in was the association's, so a managing agent applied as one
   * of the buildings they look after — the wrong party, and a portal for a
   * single property rather than a portfolio.
   */
  const modal = readFileSync('src/app/components/SignUpOptionsModal.tsx', 'utf8');

  assert.match(modal, /id: 'condo-manager'/, 'the option must be on the signup list');
  assert.match(modal, /applicationType: "condo_manager"/, 'and it must apply as a condo manager');
  assert.match(
    modal, /if \(optionId === 'condo-manager'\) \{/,
    'and clicking it must open the form, not fall through to the generic route',
  );

  /* The portal it resolves to is a real one with something in it. */
  assert.equal(portalTypeForApplication({ applicationType: 'condo_manager' }), 'condo_manager');
  assert.ok(capabilitiesFor('condo_manager').length > 0);
});

test('a missing or rubbish application does not throw', () => {
  assert.equal(portalTypeForApplication(null), 'customer');
  assert.equal(portalTypeForApplication(undefined), 'customer');
  assert.equal(portalTypeForApplication({}), 'customer');
  assert.equal(portalTypeForApplication({ type: 'vendor' }), 'vendor', '`type` is read as well');
});
