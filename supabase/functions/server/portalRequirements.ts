/**
 * What a new person has to do to make their portal work, and what it lets
 * them do once it does.
 *
 * Eric, 2026-12-01: "when i invite a enployee to a portal i expect them to
 * have anytihng then need to fill out sent to there portal for them to do or
 * fill out. the same with all the portals they should give the new person to
 * get the portal full functioning and offer them what they can do lets map
 * this out." And then: "they can choose 1099 sub as well."
 *
 * WHY NOTHING WAS ARRIVING
 *
 * The onboarding screen was never the problem. `PortalOnboarding.tsx` already
 * lists requirements, uploads a file per item, tracks
 * pending → submitted → complete | rejected, shows the reviewer's note and
 * routes the person into their portal when it clears. There is an admin review
 * flow behind it. It was being handed an EMPTY LIST.
 *
 * Two code paths create an intake and only one filled it in:
 *
 *   public application   `ensureIntake` → `intakeTasks(portalType, …)`
 *   owner invite         `requiredTasks: []`, hardcoded
 *
 * Measured in production, 2026-12-01 — every intake that exists:
 *
 *     10 owner-invited    customer ×4, employee ×3, landlord ×2, vendor ×1
 *                         required tasks: 0, every one
 *      1 public (vendor)  required tasks: 3
 *
 * So every person Eric has ever invited got a portal with nothing in it. Codey
 * Parsons was not a special case; he was all ten.
 *
 * THE IDS ARE THE OLD IDS, DELIBERATELY
 *
 * `identity`, `w9_or_tax`, `insurance` and `background` are the ids
 * `intakeTasks` has been writing. That live vendor intake holds three of them,
 * so reusing the spellings means reconciling an existing intake maps one to
 * one and nothing anybody has already submitted is reset. A tidier set of
 * names would cost a real person their uploaded documents.
 *
 * WHAT THIS DOES NOT DO: invent paperwork. The required sets below are the
 * ones the app already asserted, plus the 1099 branch Eric asked for. Eight
 * portals have no documents required because nobody has decided what they
 * should be — and now that invites actually receive these lists, a guess here
 * would start demanding a driving licence from his customers. The gaps are
 * listed at the bottom for him to fill, not filled in by me.
 */

export const PORTAL_TYPES = [
  'customer', 'employee', 'subcontractor', 'vendor', 'landlord', 'tenant',
  'investor', 'advertiser', 'property_manager', 'condo_manager',
  'condo_association', 'territory_owner',
] as const;

export type PortalType = typeof PORTAL_TYPES[number];

/**
 * The two ways somebody can be engaged, spelled as the application form
 * already stores them (`applicationTaxClassification`). Not re-spelled: a
 * second spelling of 'independent_contractor_1099' would silently put a
 * contractor on the W-4 path.
 */
export type TaxPath = 'employee_w4' | 'independent_contractor_1099';

export type RequirementKind = 'document' | 'choice';

export interface Requirement {
  id: string;
  label: string;
  kind: RequirementKind;
  required: boolean;
  /** Said to the person, because "upload a W-9" with no reason reads as a demand. */
  why: string;
  /** For a `choice` only. */
  options?: { value: string; label: string }[];
  status: 'pending';
}

export interface RequirementContext {
  taxClassification?: { requestedPath?: unknown } | null;
}

const str = (v: unknown): string => String(v ?? '').trim();

/** Is this a portal we know? Unknown types get nothing rather than a guess. */
export function isPortalType(v: unknown): v is PortalType {
  return (PORTAL_TYPES as readonly string[]).includes(str(v));
}

/**
 * Which portal an APPLICATION becomes when it is approved.
 *
 * MOVED HERE FROM `index.tsx` ON 2026-12-06, FOR THE SAME REASON `intakeTasks`
 * WAS: a `.tsx` file cannot be loaded by the node test runner, so this rule —
 * which decides which portal a real person is let into — had no test and a bug
 * nobody could see.
 *
 * THE BUG IT HAD
 *
 * One line matched 'property', 'landlord' and 'condo' and returned
 * `property_manager` for all three. So a landlord who signed up got a property
 * manager's portal. `SignUpOptionsModal` already sends
 * `applicationType: "landlord"` on purpose, with a comment explaining that
 * without it they would fall through to a customer portal and lose "the one
 * thing a landlord portal is for" — and then this function took it away again.
 *
 * What they lost: tracking rent, renewals and leases, and inviting their own
 * tenants. What they gained: "Take your turn on the on-call rota", which is a
 * contractor's duty. Both portals exist with their own capability lists, and
 * production holds real `landlord` grants from the invite path, so the two were
 * never meant to be the same thing.
 *
 * AND A SECOND ONE, FOUND WHILE MOVING IT: there was no `investor` branch at
 * all. `InvestorApplication.tsx` sends `applicationType: "investor"`, is routed
 * at 'investor-application', and fell through every test to the final
 * `return 'customer'` — so an approved investor got a customer portal, which
 * is the one kind of account with accreditation and real legal weight behind
 * it. `condo_association` was missing for the same reason. Both are added
 * here, deliberately and with tests, rather than left because the landlord was
 * the bug being chased.
 *
 * ORDER IS THE WHOLE IMPLEMENTATION, so it is spelled out rather than clever:
 * 'landlord' before 'property' because a landlord is not a property manager,
 * and 'condo_association' before 'condo' because the association is not its
 * manager. Spellings arrive normalised — spaces and hyphens become
 * underscores — so 'condo-association' reaches here as 'condo_association'.
 *
 * An unrecognised application becomes a customer, which is the least it can be
 * and the only portal that asks nothing of anybody.
 */
export function portalTypeForApplication(application: unknown): PortalType {
  const a = (application ?? {}) as { applicationType?: unknown; type?: unknown };
  const source = str(a.applicationType || a.type).toLowerCase().replace(/[\s-]+/g, '_');

  if (source.includes('vendor')) return 'vendor';
  if (source.includes('subcontractor') || source.includes('service_provider') || source.includes('contractor')) return 'subcontractor';
  if (source.includes('advertiser')) return 'advertiser';
  if (source.includes('landlord')) return 'landlord';
  if (source.includes('condo_association')) return 'condo_association';
  if (source.includes('condo')) return 'condo_manager';
  if (source.includes('property')) return 'property_manager';
  if (source.includes('territory')) return 'territory_owner';
  if (source.includes('employee') || source.includes('tech')) return 'employee';
  if (source.includes('investor')) return 'investor';
  return 'customer';
}

/**
 * Which path somebody is on, defaulting to W-4.
 *
 * Absent means nobody has chosen yet, and the employee path is the safe
 * default to SHOW — it asks for more, and asking for a document you did not
 * need is recoverable where paying somebody as a contractor who should have
 * been on payroll is not.
 */
export function taxPathOf(context?: RequirementContext | null): TaxPath {
  return str(context?.taxClassification?.requestedPath) === 'independent_contractor_1099'
    ? 'independent_contractor_1099'
    : 'employee_w4';
}

const ID_DOC: Requirement = {
  id: 'identity',
  label: 'Government-issued photo ID',
  kind: 'document',
  required: true,
  why: 'Confirms you are who the invitation was sent to.',
  status: 'pending',
};

const W9: Requirement = {
  id: 'w9_or_tax',
  label: 'W-9 / tax documentation',
  kind: 'document',
  required: true,
  why: 'Needed before we can pay you, and for your 1099 at year end.',
  status: 'pending',
};

const INSURANCE: Requirement = {
  id: 'insurance',
  label: 'Certificate of insurance',
  kind: 'document',
  required: true,
  why: 'We cannot put you on a job site without current cover on file.',
  status: 'pending',
};

/**
 * The choice Eric asked for: an invited employee may elect to be a 1099 sub.
 *
 * A `choice` rather than a document, because it DECIDES which documents are
 * asked for next — and because the public application form already asks
 * exactly this question ("Preferred onboarding path") while an owner invite
 * never did. `reviewStatus: 'pending_review'` on the stored classification is
 * what keeps it a request rather than a self-granted status; the label says so.
 */
const TAX_PATH_CHOICE: Requirement = {
  id: 'tax_path',
  label: 'How you want to be engaged',
  kind: 'choice',
  required: true,
  why: 'W-2 employee or 1099 subcontractor. This decides the rest of your paperwork, and we confirm it before it takes effect.',
  options: [
    { value: 'employee_w4', label: 'Employee — W-4 employment paperwork' },
    { value: 'independent_contractor_1099', label: 'Independent contractor — W-9 / 1099 paperwork' },
  ],
  status: 'pending',
};

/**
 * Everything this person must complete, worst-first is not a concept here —
 * the order is the order to do them in, and the choice comes first because it
 * changes what follows.
 */
export function requirementsFor(
  portalType: unknown,
  context?: RequirementContext | null,
): Requirement[] {
  if (!isPortalType(portalType)) return [];
  const portal = str(portalType) as PortalType;

  if (portal === 'employee') {
    /*
     * An employee who elects 1099 is a subcontractor, so they get the
     * subcontractor's paperwork — W-9 and cover — rather than W-4 and a
     * background authorisation. Same branch `intakeTasks` already had, with
     * the consequences followed through instead of only the tax form swapped.
     */
    if (taxPathOf(context) === 'independent_contractor_1099') {
      return [TAX_PATH_CHOICE, ID_DOC, W9, INSURANCE];
    }
    return [
      TAX_PATH_CHOICE,
      ID_DOC,
      {
        id: 'w9_or_tax',
        label: 'Employment tax forms (W-4)',
        kind: 'document',
        required: true,
        why: 'Sets your withholding so your first pay run is right.',
        status: 'pending',
      },
      {
        id: 'background',
        label: 'Background-check authorisation',
        kind: 'document',
        required: true,
        why: 'We work in customers’ homes, so this is signed before a first shift.',
        status: 'pending',
      },
    ];
  }

  if (portal === 'subcontractor') return [ID_DOC, W9, INSURANCE];
  if (portal === 'vendor') return [ID_DOC, W9, INSURANCE];
  if (portal === 'property_manager') return [ID_DOC, INSURANCE];

  /*
   * NOT YET DECIDED, and deliberately empty rather than guessed. See the note
   * at the top of this file: these lists are now actually delivered to people,
   * so an invented requirement becomes a real demand on a real customer.
   *
   * What each probably needs, for Eric to confirm or change:
   *
   *   landlord          proof of ownership, W-9 if we remit rent to them
   *   tenant            signed lease, ID — and invited by their LANDLORD, not
   *                     by us, so this list belongs to that flow
   *   investor          ID and accreditation; the one with real legal weight
   *   condo_manager     board authorisation, cover
   *   condo_association nothing, or the consent record naming its manager
   *   territory_owner   signed territory agreement, W-9
   *   advertiser        signed advertising terms
   *   customer          nothing. A customer invited to look at a quote should
   *                     not be asked for a driving licence, which is what the
   *                     old base task would have done the moment invites
   *                     started receiving these lists.
   */
  return [];
}

/**
 * GATED PORTALS: the paperwork comes before the door opens.
 *
 * Eric's call, 2026-12-01, asked whether to gate everyone or no one: "Gate
 * only where it matters."
 *
 * It matters where the paperwork is what makes the work lawful or insured. An
 * employee must not be taking shifts before a background authorisation, and a
 * subcontractor must not be on a site before a certificate of insurance. It
 * does not matter for a customer invited to read a quote, a landlord looking
 * at their statements or an investor reading a report — holding those people
 * at a checklist is friction with nothing behind it.
 */
const GATED: readonly PortalType[] = ['employee', 'subcontractor'];

export function portalIsGated(portalType: unknown): boolean {
  return isPortalType(portalType) && GATED.includes(str(portalType) as PortalType);
}

/**
 * What the portal lets them do — the second half of what Eric asked for.
 *
 * TAKEN FROM THE PORTALS THEMSELVES. Every line below corresponds to a tab
 * that exists in that portal's own view component, read on 2026-12-01, rather
 * than to what a portal of that name sounds like it should offer. A welcome
 * list promising something that is not there is worse than no welcome list.
 */
const CAPABILITIES: Record<PortalType, string[]> = {
  customer: [
    'Read and approve your quotes, and pay a deposit or a draw from the quote itself',
    'Follow your projects, with the photographs as work progresses',
    'Ask for new work, including an instant junk and demolition quote',
    'Keep your contracts, invoices and documents in one place',
  ],
  employee: [
    'Clock on and off, and see your hours for the week',
    'See the jobs and work orders assigned to you, and your schedule',
    'Keep your timesheet straight — including hours not yet put to a work order',
    'Read your documents, and track your banked hours',
  ],
  subcontractor: [
    'See the jobs you are on and bid for the ones you are invited to',
    'Keep your insurance and licences current, before they stop you working',
    'Track payments owed to you',
    'Manage your plan and add-ons',
  ],
  vendor: [
    'Receive and accept purchase orders, and watch their status',
    'Keep your product catalogue and pricing up to date',
    'Run promotions on the lines you want moving',
    'See order value and what is awaiting approval',
  ],
  landlord: [
    'Manage your properties and the tenants in them',
    'Track rent, renewals and leases',
    'Invite your own tenants to their portal — that invitation is yours to send, not ours',
    'Review applications and keep your documents',
  ],
  tenant: [
    'Report maintenance and follow the work request',
    'Pay rent and see your payment history',
    'Read your lease and see when it is up for renewal',
    'Use resident deals, offers and referrals',
  ],
  investor: [
    'See your portfolio value, positions and return',
    'Track distributions as they are paid out',
    'Review opportunities open to you',
    'Read your statements and reports',
  ],
  advertiser: [
    'Run campaigns and manage ad placements',
    'See impressions, clicks and click-through rate',
    'Preview your live ads as a visitor sees them',
  ],
  property_manager: [
    'Manage the properties in your care and raise work requests',
    'Take your turn on the on-call rota',
    'Track your plan, add-ons and your own CRM',
  ],
  condo_manager: [
    'Manage the associations, units and owners you look after',
    'Raise and follow work requests',
    'Track your plan and add-ons',
  ],
  condo_association: [
    'See your units, HOA fees and reserve balance',
    'Approve work and follow maintenance',
    'Cover on-call arrangements',
  ],
  territory_owner: [
    'Work your pipeline and your customers',
    'Manage the subcontractors in your territory',
    'See your analytics and subscriptions',
  ],
};

export function capabilitiesFor(portalType: unknown): string[] {
  if (!isPortalType(portalType)) return [];
  return CAPABILITIES[str(portalType) as PortalType] || [];
}

/**
 * Merge a freshly computed list into one already on an intake.
 *
 * WHY THIS EXISTS. `ensureIntake` returns early when an intake is present, so
 * the requirement list froze at the moment the person was created. Adding a
 * requirement — or fixing the empty list those ten people got — never reached
 * anybody who already existed. This is what retrofits them.
 *
 * ANYTHING ALREADY DONE SURVIVES. The status, the timestamps and the review
 * note on an existing item are kept exactly; only items that are new to the
 * list get added, and only ones that are no longer required get dropped. A
 * person who uploaded their W-9 yesterday must not be asked for it again
 * because the label was reworded.
 */
export function reconcileRequirements(existing: any[], fresh: Requirement[]): Requirement[] {
  const have = new Map<string, any>();
  for (const item of Array.isArray(existing) ? existing : []) {
    const id = str(item?.id);
    if (id) have.set(id, item);
  }
  return fresh.map((want) => {
    const already = have.get(want.id);
    if (!already) return want;
    /* The fresh label and reason win — they are the current wording. The
       person's own progress does not get overwritten by a default. */
    return {
      ...already,
      label: want.label,
      kind: want.kind,
      required: want.required,
      why: want.why,
      ...(want.options ? { options: want.options } : {}),
      status: str(already.status) || 'pending',
    };
  });
}

/** Are all the required items done? What the gate and the status line ask. */
export function requirementsComplete(items: any[]): boolean {
  const list = Array.isArray(items) ? items : [];
  const required = list.filter((i) => i?.required !== false);
  if (!required.length) return true;
  return required.every((i) => str(i?.status) === 'complete');
}
