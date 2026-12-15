/**
 * WHAT THE CUSTOMER IS TOLD IN THEIR OWN PORTAL.
 *
 * Eric, 2026-12-15: *"when i request a payment can you please add a
 * notification in the customer portal as well with a link to pay?"*
 *
 * THE SURFACE WAS ALREADY THERE AND NOTHING FILLED IT. `CustomerPortalView`
 * has notices — six styles, a dismiss handler, a slot on the dashboard — fed
 * by a module constant holding one row: *"Welcome! Submit a work request to
 * get started."* Dismissing was local state, so it came back on the next load.
 *
 * KEYED BY THE CUSTOMER'S OWN EMAIL, lowercased, because that is what the
 * portal signs in as and what `ownsFinancialRecord` already matches on. The
 * routes read the address off the TOKEN and never off a parameter — a route
 * that accepts whose notices to fetch is a route that hands one customer
 * another's.
 */

const str = (v: unknown): string => String(v ?? '').trim();
const money = (n: unknown): number => (Number.isFinite(Number(n)) ? Number(n) : 0);

export const NOTICE_PREFIX = 'customer_notice:';

/** The styles `CustomerPortalView.getNoticeStyle` already knows. */
export type NoticeType = 'info' | 'warning' | 'success' | 'alert' | 'maintenance' | 'announcement';

export interface CustomerNotice {
  id: string;
  /** Lowercased email of the customer this belongs to. Part of the key too. */
  owner: string;
  type: NoticeType;
  title: string;
  message: string;
  /** Where the button goes. Absent for a notice that is only telling you something. */
  link?: string;
  linkLabel?: string;
  amount?: number;
  quoteId?: string;
  createdAt: string;
  dismissedAt?: string | null;
  dismissible: boolean;
}

/** `customer_notice:<email>:<id>` — the owner is in the key AND in the row. */
export function noticeKey(owner: string, id: string): string {
  return `${NOTICE_PREFIX}${str(owner).toLowerCase()}:${str(id)}`;
}

/** Every notice belonging to this address, whatever its id. */
export function noticePrefixFor(owner: string): string {
  return `${NOTICE_PREFIX}${str(owner).toLowerCase()}:`;
}

const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

/**
 * The notice for a payment Eric has just asked for.
 *
 * THE AMOUNT IS IN THE TITLE. "A payment is due" without a figure makes
 * somebody open a link to find out what they owe, which is the opposite of
 * telling them. The draw's own label — "Deposit", "On completion" — says which
 * payment it is.
 */
export function paymentRequestNotice(input: {
  owner: string;
  quoteId: string;
  quoteNumber?: string;
  drawLabel: string;
  amount: number;
  link: string;
  now: string;
}): CustomerNotice | null {
  const owner = str(input.owner).toLowerCase();
  const link = str(input.link);
  if (!owner.includes('@') || !link) return null;

  const amount = money(input.amount);
  const label = str(input.drawLabel) || 'Payment';
  const number = str(input.quoteNumber);

  return {
    /* One notice per draw, not per press. Asking twice should update the
       notice rather than stack a second one under the first. */
    id: `payment-${str(input.quoteId)}-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    owner,
    type: 'warning',
    title: `${label} due — ${usd(amount)}`,
    message: number
      ? `We have requested the ${label.toLowerCase()} on quote ${number}. You can pay online, or reply to the email if you would rather talk it through first.`
      : `We have requested the ${label.toLowerCase()} on your quote. You can pay online, or reply to the email if you would rather talk it through first.`,
    link,
    linkLabel: 'Pay now',
    amount,
    quoteId: str(input.quoteId),
    createdAt: str(input.now) || new Date().toISOString(),
    dismissedAt: null,
    dismissible: true,
  };
}

/**
 * What the portal should draw: undismissed, newest first.
 *
 * Capped, because a portal that has collected a year of notices should show
 * the recent ones rather than a wall — and because the dashboard draws them
 * all at once with no scroll of their own.
 */
export function visibleNotices(rows: any[], limit = 12): CustomerNotice[] {
  return (rows || [])
    .filter((n) => n && typeof n === 'object' && !n.dismissedAt)
    .sort((a, b) => str(b.createdAt).localeCompare(str(a.createdAt)))
    .slice(0, limit);
}

/**
 * Is this notice this person's?
 *
 * Belt and braces: the key already scopes it, and the row says so too. A
 * mismatch means something built a key by hand, and the answer to that is to
 * refuse rather than to trust the key.
 */
export function noticeBelongsTo(notice: any, owner: string): boolean {
  const who = str(owner).toLowerCase();
  if (!who) return false;
  return str(notice?.owner).toLowerCase() === who;
}
