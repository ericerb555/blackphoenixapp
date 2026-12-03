/**
 * ONE ANSWER TO "WHO IS SUBSCRIBED", BUILT FROM BOTH STORES.
 *
 * D2 of `tasks/subscriptions-audit-2026-11-30.md` — *"two stores disagree about
 * who is subscribed… every screen can be right and still disagree"*:
 *
 *   - `/plan-checkout` → the webhook writes **`feature_grant:{email}`** with
 *     `tierId`, `portalType`, `stripeSubscriptionId`, `status`.
 *   - `/subscriptions/checkout` → writes **`subscription:{id}`**.
 *
 * `GET /subscriptions` read the second. Entitlements, limits, the portal freeze
 * and `holdsOnCallFeature` all read the first. So the subscriptions screen
 * showed two closed demo rows with no Stripe anything behind them, and the one
 * real subscriber on the platform — Eric, since September — appeared nowhere on
 * it. Checked against the live store on 2026-12-01: eleven `feature_grant:`
 * rows (ten of them trial grants with no Stripe, one a real subscription) and
 * two `subscription:` rows, both demo.
 *
 * WHICH ONE IS THE TRUTH
 *
 * `feature_grant:` is, because Stripe drives it and because it is what decides
 * access. This module makes the other one a kind of row rather than a rival
 * answer: every row carries a `source`, and a reader can tell a monthly Stripe
 * subscription from a trial somebody granted from a single payment that covers
 * one period and stops.
 *
 * WHY A PROJECTION AND NOT A MIGRATION
 *
 * Moving the one-off records into `feature_grant:` would make them look like
 * subscriptions, which is the mistake D1 just undid. Deleting them would lose
 * sales. So they stay where they are, and the view says what each one is.
 *
 * Pure: records in, rows out. The reading of KV stays in the route.
 */

export type SubscriptionSource = 'stripe' | 'trial' | 'granted' | 'one-off';

export interface SubscriptionRow {
  id: string;
  type: string;
  stakeholderName: string;
  stakeholderEmail: string;
  plan: string;
  status: string;
  billingCycle: string;
  /** Null when nothing on the record says what it costs — never 0, which reads as free. */
  amount: number | null;
  startDate: string;
  /** When this ends or renews. Empty when genuinely unknown. */
  renewalDate: string;
  autoRenew: boolean;
  paymentMethod: string;
  /** Where this row came from, and what it therefore means. */
  source: SubscriptionSource;
  sourceNote: string;
  /** Present only on the Stripe-backed rows. */
  stripeSubscriptionId?: string;
  cancelAtPeriodEnd?: boolean;
  hoursIncluded?: number;
  hoursUsed?: number;
  hoursRollover?: number;
  hoursGifted?: number;
}

const str = (v: any): string => String(v ?? '').trim();
const nameFromEmail = (email: string): string => {
  const at = email.indexOf('@');
  return at > 0 ? email.slice(0, at) : email;
};

/** A grant Stripe is actually billing. */
export function isStripeBacked(grant: any): boolean {
  return Boolean(str(grant?.stripeSubscriptionId));
}

/**
 * A grant placed by hand with a trial window, which is most of them.
 *
 * These are real access and worth seeing on the subscriptions screen — a trial
 * ending is the most important thing on it — but they are not revenue and must
 * never be counted as any.
 */
export function isTrialGrant(grant: any): boolean {
  return !isStripeBacked(grant) && Boolean(str(grant?.trialEnd) || str(grant?.trialStart) || Number(grant?.trialMonths));
}

/**
 * The monthly figure a tier charges, in dollars.
 *
 * Null rather than zero when the tier cannot be found: a subscription of
 * unknown price is not a free one, and a screen adding these up should be
 * short rather than wrong.
 */
export function tierAmount(tier: any): number | null {
  const cents = Number(tier?.priceCents);
  return Number.isFinite(cents) && cents > 0 ? Math.round(cents) / 100 : null;
}

/** One row for a `feature_grant:` record. */
export function grantRow(grant: any, tier: any = null): SubscriptionRow {
  const email = str(grant?.email).toLowerCase();
  const stripe = isStripeBacked(grant);
  const trial = isTrialGrant(grant);
  const source: SubscriptionSource = stripe ? 'stripe' : trial ? 'trial' : 'granted';
  const status = str(grant?.lastSubscriptionStatus) || str(grant?.status) || 'unknown';

  return {
    /* Keyed by email, because that is how the grant is keyed and there is no
       other id on it. Prefixed so it cannot collide with a SUB- id. */
    id: `GRANT-${email}`,
    type: str(grant?.portalType) || 'customer',
    stakeholderName: str(grant?.name) || nameFromEmail(email),
    stakeholderEmail: email,
    plan: str(tier?.name) || str(grant?.tierId) || str(grant?.level) || 'Granted access',
    /* `past_due` is a member of its cohort and never money — see
       membershipFromGrant. Passed through rather than flattened to active. */
    status: grant?.pastDueSince ? 'past_due' : status,
    billingCycle: str(tier?.interval) === 'annual' ? 'annual' : 'monthly',
    amount: stripe ? tierAmount(tier) : null,
    startDate: str(grant?.subscribedAt) || str(grant?.trialStart) || str(grant?.createdAt),
    renewalDate: trial ? str(grant?.trialEnd) : str(grant?.accessEndsAt),
    /* A Stripe subscription renews unless somebody has asked it to stop. A
       trial or a hand-placed grant renews never. */
    autoRenew: stripe ? grant?.cancelAtPeriodEnd !== true : false,
    paymentMethod: stripe ? 'stripe' : 'granted',
    source,
    sourceNote: stripe
      ? 'Billed by Stripe. This is the record access is decided from.'
      : trial
        ? 'A trial granted by hand. No card, no billing — it simply ends.'
        : 'Access granted by hand. Nothing is billed for it.',
    ...(stripe ? { stripeSubscriptionId: str(grant.stripeSubscriptionId) } : {}),
    ...(grant?.cancelAtPeriodEnd === true ? { cancelAtPeriodEnd: true } : {}),
  };
}

/** One row for a legacy `subscription:` record — a single payment. */
export function oneOffRow(record: any): SubscriptionRow {
  const amount = Number(record?.amount);
  return {
    id: str(record?.id),
    type: str(record?.type) || str(record?.portalType) || 'customer',
    stakeholderName: str(record?.stakeholderName) || str(record?.customerName),
    stakeholderEmail: str(record?.stakeholderEmail || record?.customerEmail).toLowerCase(),
    plan: str(record?.plan) || 'One-off purchase',
    status: str(record?.status) || 'unknown',
    billingCycle: str(record?.billingCycle) || 'monthly',
    amount: Number.isFinite(amount) && amount > 0 ? amount : null,
    startDate: str(record?.startDate) || str(record?.createdAt),
    /*
     * `coversUntil` is what D1 replaced `renewalDate` with. An older record
     * still carries `renewalDate`, and it is shown as the period end rather
     * than as a renewal, because nothing ever renewed it.
     */
    renewalDate: str(record?.coversUntil) || str(record?.renewalDate),
    autoRenew: false,
    paymentMethod: str(record?.paymentMethod) || 'stripe',
    source: 'one-off',
    sourceNote: record?.demoNote
      ? `Demo record, not a sale. ${str(record.demoNote)}`
      : 'A single payment covering one period. Nothing renews it.',
    hoursIncluded: Number(record?.hoursIncluded) || 0,
    hoursUsed: Number(record?.hoursUsed) || 0,
    hoursRollover: Number(record?.hoursRollover) || 0,
    hoursGifted: Number(record?.hoursGifted) || 0,
  };
}

/**
 * Everybody, newest first, with the real subscriptions at the top.
 *
 * Order matters on a screen somebody scans: a paying subscriber outranks a
 * trial, and a trial outranks a record of a payment that happened once and
 * finished.
 */
export function subscriptionRows(
  grants: any[],
  oneOffs: any[],
  tierFor: (grant: any) => any = () => null,
): SubscriptionRow[] {
  const rows = [
    ...(grants || []).filter((g) => g && str(g.email)).map((g) => grantRow(g, tierFor(g))),
    ...(oneOffs || []).filter((r) => r && str(r.id)).map(oneOffRow),
  ];
  const rank: Record<SubscriptionSource, number> = { stripe: 0, trial: 1, granted: 2, 'one-off': 3 };
  return rows.sort((a, b) => (rank[a.source] - rank[b.source])
    || str(b.startDate).localeCompare(str(a.startDate))
    || a.stakeholderEmail.localeCompare(b.stakeholderEmail));
}

/**
 * What the screen can say out loud about its own figures.
 *
 * Only the Stripe rows are revenue, and only the ones that are actually live.
 * Said here rather than left to each caller, because "how many subscribers do
 * we have" was answerable three different ways before this.
 */
export function subscriptionTotals(rows: SubscriptionRow[]) {
  const live = (rows || []).filter((r) => r.source === 'stripe' && ['active', 'trialing'].includes(r.status));
  const monthly = live.reduce((sum, r) => sum + (r.amount || 0), 0);
  return {
    billed: (rows || []).filter((r) => r.source === 'stripe').length,
    live: live.length,
    trials: (rows || []).filter((r) => r.source === 'trial').length,
    granted: (rows || []).filter((r) => r.source === 'granted').length,
    oneOff: (rows || []).filter((r) => r.source === 'one-off').length,
    /** Null when a live subscription's price could not be read, so nobody
        reports a total that is quietly short. */
    monthlyRecurring: live.some((r) => r.amount === null) ? null : Math.round(monthly * 100) / 100,
  };
}
