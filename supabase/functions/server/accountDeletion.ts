/**
 * DELETING YOUR OWN ACCOUNT — the rules, with no store behind them.
 *
 * Apple guideline 5.1.1(v): an app that lets somebody create an account must
 * let them delete it from inside the app. Not an email request — a control.
 * The junk app has sign-up, so without this it is a rejection.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THIS IS THE MOST DESTRUCTIVE THING IN THE SERVER. WHY IT IS STILL SAFE
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * CLAUDE.md §12 is blunt about live customer data, and rightly: this app serves
 * one real business with real customers in it. Four things keep this inside
 * that rule.
 *
 *   It is never bulk. One caller, their own account, established from their own
 *   token. There is no parameter for whose account to delete, so there is no
 *   way to ask for somebody else's — not a check that could be got wrong, an
 *   argument that does not exist.
 *
 *   It refuses staff. An owner or administrator deleting themselves from a
 *   phone would lock the business out of its own platform, so those accounts
 *   are refused here and have to be removed by a person who can see what else
 *   depends on them.
 *
 *   It is previewable. The caller is told exactly what will go and what will
 *   stay BEFORE anything happens, and the confirmation word has to come back.
 *
 *   It does not delete the business's records. Work we carried out and money
 *   that changed hands are kept — tax law requires it and they are the record
 *   of an agreement — but stripped of the contact details that made them
 *   personal. That is what `anonymised` is for, and it is the half that stops
 *   "delete my account" from meaning "delete the invoice I owe you".
 *
 * Pure, so it is tested without a database: `kv_store.tsx` cannot be imported
 * by the node test runner. The route in `auth.tsx` is the only thing that
 * writes.
 */

/** Typed by the person, exactly, before anything is removed. */
export const CONFIRMATION_WORD = "DELETE";

export interface DeletionRefusal {
  allowed: false;
  reason: string;
}
export interface DeletionAllowed {
  allowed: true;
}
export type DeletionVerdict = DeletionRefusal | DeletionAllowed;

/**
 * Whether this account may delete itself.
 *
 * `trusted` is whatever `trustedRole()` returned — authority from
 * `app_metadata` and nowhere else. A customer is anything that is not that.
 */
export function mayDeleteOwnAccount(trusted: string | null | undefined): DeletionVerdict {
  if (trusted) {
    return {
      allowed: false,
      /*
       * Said in a way that does not sound like a fault. Somebody on staff who
       * presses this has not done anything wrong; they have found the one case
       * it does not cover.
       */
      reason:
        "This is a Black Phoenix staff account, so it cannot be removed from the app — "
        + "other people's work may depend on it. Contact us and we will take care of it.",
    };
  }
  return { allowed: true };
}

export function confirmationIsRight(given: unknown): boolean {
  return String(given ?? "").trim().toUpperCase() === CONFIRMATION_WORD;
}

export type Disposition = "delete" | "retain";

export interface EstimateFate {
  id: string;
  disposition: Disposition;
  /** Said in words a customer reads, not a field name. */
  why: string;
}

/**
 * What happens to one estimate.
 *
 * AN ESTIMATE THAT BECAME WORK IS NO LONGER JUST AN ESTIMATE. Once a deposit
 * is paid, an invoice raised or a job scheduled against it, it is part of the
 * record of a transaction between two parties, and deleting it on one party's
 * say-so would destroy the other's copy of an agreement. Those are kept and
 * stripped of personal detail instead.
 *
 * Everything else — a price somebody asked for and never acted on — is theirs,
 * and it goes.
 */
export function estimateFate(record: any): EstimateFate {
  const id = String(record?.id ?? "");

  const paid = Number(record?.depositPaidCents ?? record?.depositPaid ?? 0) > 0
    || Boolean(record?.paidAt)
    || Boolean(record?.stripePaymentIntentId);
  if (paid) {
    return { id, disposition: "retain", why: "money was paid against it" };
  }

  if (record?.invoiceId || record?.invoiceNumber) {
    return { id, disposition: "retain", why: "it was invoiced" };
  }

  if (record?.jobId || record?.scheduledFor || record?.bookedAt) {
    return { id, disposition: "retain", why: "work was scheduled from it" };
  }

  if (record?.signedAt || record?.agreementSignedAt) {
    return { id, disposition: "retain", why: "it was signed" };
  }

  return { id, disposition: "delete", why: "it was only ever a price" };
}

/**
 * A retained record with the person taken out of it.
 *
 * The figures, the dates and the evidence of how the price was reached stay —
 * that is the point of keeping it. The name, the address, the contact details
 * and the link to a sign-in go.
 *
 * `mediaRefs` goes too, and that is a real decision rather than an oversight:
 * photographs of the inside of somebody's home are the most personal thing
 * here, and the line items and the reader's observations already carry why the
 * price was what it was. The bucket objects are removed separately — a
 * dangling reference to a deleted file is worse than no reference.
 */
export function anonymised(record: any, nowIso: string): any {
  const {
    customerEmail, customerName, customerPhone, signedName,
    address, zip, notes, scope, contact, mediaRefs, userId,
    ...rest
  } = record ?? {};

  return {
    ...rest,
    userId: null,
    anonymisedAt: nowIso,
    /* Kept so a person reading it later knows it is not corrupt, just emptied. */
    anonymisedBecause: "the account was deleted by its owner",
  };
}

export interface DeletionPlan {
  deleting: EstimateFate[];
  retaining: EstimateFate[];
  /** Storage prefix holding this account's uploads. */
  photoPrefix: string;
}

export function planFor(userId: string, estimates: any[]): DeletionPlan {
  const fates = (estimates || []).map(estimateFate).filter((f) => f.id);
  return {
    deleting: fates.filter((f) => f.disposition === "delete"),
    retaining: fates.filter((f) => f.disposition === "retain"),
    photoPrefix: photoPrefixFor(userId),
  };
}

/**
 * Where this account's uploads live.
 *
 * `keepFramesServerSide` writes `${owner}/trash-estimate/...` into the private
 * `project-photos` bucket, where `owner` is the account id. The trailing slash
 * matters: without it `abc` would also match `abcdef`, and one customer's
 * deletion would take another's photographs with it.
 */
export function photoPrefixFor(userId: string): string {
  const id = String(userId || "").trim();
  if (!id) throw new Error("photoPrefixFor needs an account id");
  return `${id}/`;
}

/** What the person is told before they confirm. */
export function planInWords(plan: DeletionPlan): string[] {
  const lines: string[] = [];
  lines.push("Your sign-in and your contact details will be removed.");

  if (plan.deleting.length) {
    lines.push(
      `${plan.deleting.length} estimate${plan.deleting.length === 1 ? "" : "s"} `
      + "and the photographs that went with them will be deleted.",
    );
  } else {
    lines.push("There are no estimates to delete.");
  }

  if (plan.retaining.length) {
    const reasons = [...new Set(plan.retaining.map((f) => f.why))].join(", ");
    lines.push(
      `${plan.retaining.length} record${plan.retaining.length === 1 ? "" : "s"} `
      + `will be kept because ${reasons}. `
      + "Tax and accounting law requires us to keep those, and they are the record "
      + "of an agreement between us. Your name and contact details are removed from them.",
    );
  }

  lines.push("This cannot be undone.");
  return lines;
}
