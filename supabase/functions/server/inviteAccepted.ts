/**
 * An invite being accepted is not somebody signing up.
 *
 * Eric, 2026-12-01: "codey was sent a invite to employee and he signed in so
 * why did i get notified and his name on my employee list" — then, asked which
 * half he meant: "it should say accepted and it should pop up on the unified
 * dash."
 *
 * WHAT HE ACTUALLY GOT
 *
 * `staff_notification_log:1796068564140_8lh7ng`, 2026-11-30 19:56:05Z:
 *
 *     event    signup
 *     subject  Portal activated: codey.parsons@yahoo.com
 *     heading  👤 Portal account activated
 *
 * The code that sent it carried the comment "same thing the team wants to hear
 * about as a self-serve sign-up". It is not the same thing, and the difference
 * is the whole message. A stranger signing up is news. An invite Eric sent
 * himself coming back accepted is the completion of something he started — and
 * it has a next step attached, which a sign-up does not: the person now needs
 * putting on the roster.
 *
 * So the same event is reworded when the application id says an owner sent it,
 * and left EXACTLY as it was otherwise. The self-serve path is somebody else's
 * working notification and this is not the change that should alter it.
 *
 * THE EVENT NAME DOES NOT CHANGE, deliberately.
 *
 * `STAFF_NOTIFICATION_EVENTS` is a closed set that staff subscribe to
 * individually (`staff-notifications.tsx:30`). A new member of it is a member
 * nobody has opted into, so the first "invite accepted" would have gone to an
 * empty recipient list and looked exactly like the silence being fixed. The
 * wording is what was wrong; the delivery was working.
 */

/** The rows a staff notification renders, as that payload wants them. */
export type NoticeRow = [string, string];

export interface StaffNotice {
  subject: string;
  heading: string;
  rows: NoticeRow[];
  ctaLabel: string;
  ctaPath: string;
  dedupeKey: string;
}

export interface InviteContext {
  email: string;
  /** 'employee', 'customer', 'vendor'… — whatever the invite was for. */
  portalType?: unknown;
  /** `OWNER-INVITE-…` when an owner sent it, `OWNER-SELF-…` for their own. */
  applicationId?: unknown;
  /** Who sent it, when the provisioning record says. Never from a request. */
  invitedBy?: unknown;
  /** Their name, when we know it. */
  name?: unknown;
  at?: Date;
}

const str = (v: unknown): string => String(v ?? '').trim();

/**
 * Did an owner send this invite?
 *
 * MEASURED, not assumed. Every `portal_access:` record in production on
 * 2026-12-01 carries one of three shapes:
 *
 *   OWNER-INVITE-<uuid>   somebody was invited          15 records
 *   OWNER-SELF-<portal>   Eric's own portal accounts    11 records
 *   <uuid>                an older self-serve flow       1 record
 *
 * The prefix is what separates "I sent this" from "this arrived", and it is
 * why Eric's eleven own accounts cannot be mistaken for invitations he is
 * waiting on. A bare uuid is NOT an owner invite — that is the vendor who
 * applied through the public form.
 */
export function isOwnerInvite(applicationId: unknown): boolean {
  return /^OWNER-INVITE-/i.test(str(applicationId));
}

/** 'condo_manager' → 'Condo manager'. Unknown types still read as words. */
export function portalLabel(portalType: unknown): string {
  const raw = str(portalType).replace(/[_-]+/g, ' ').toLowerCase();
  if (!raw) return '—';
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/**
 * What to tell the office when somebody activates a portal login.
 *
 * Two shapes, one function, because the branch is the point: a reader of the
 * call site should be able to see that an invite and a sign-up say different
 * things, rather than find out by reading an email.
 *
 * The CTA differs too. A sign-up goes to User Management, which is where you
 * look at an account. An accepted invite goes to the team page, because the
 * thing to DO is put them on the roster — the step that did not happen for
 * Codey and the reason his name was not where Eric looked for it.
 */
export function activationNotice(ctx: InviteContext): StaffNotice {
  const email = str(ctx.email).toLowerCase();
  const at = ctx.at instanceof Date ? ctx.at : new Date();
  const when = at.toLocaleString('en-US');
  const portal = portalLabel(ctx.portalType);
  const applicationId = str(ctx.applicationId) || '—';

  if (!isOwnerInvite(ctx.applicationId)) {
    /*
     * UNCHANGED, to the character. This is what the route sent before, and a
     * real self-serve sign-up must read exactly as it always has.
     */
    return {
      subject: `Portal activated: ${email}`,
      heading: '\u{1F464} Portal account activated',
      rows: [
        ['Email', email],
        ['Portal', str(ctx.portalType) || '—'],
        ['Application ID', applicationId],
        ['Activated', when],
      ],
      ctaLabel: 'View in User Management',
      ctaPath: '/user-management',
      dedupeKey: `signup_activation:${email}`,
    };
  }

  const name = str(ctx.name);
  /* The name when we have it, because "Codey Parsons accepted" is a sentence
     and "codey.parsons@yahoo.com accepted" is a lookup. */
  const who = name || email;
  const invitedBy = str(ctx.invitedBy);

  return {
    subject: `Invite accepted: ${who} — ${portal.toLowerCase()} portal`,
    heading: '✅ Invite accepted',
    rows: [
      ['Who', name ? `${name} (${email})` : email],
      ['Portal', portal],
      ...(invitedBy ? [['Invited by', invitedBy] as NoticeRow] : []),
      ['Accepted', when],
      /*
       * Said out loud, because it is the step that gets missed. Accepting an
       * invite grants a login and writes a CRM contact; it does not put
       * anybody on the employee roster, which is what Eric went looking for
       * and did not find.
       */
      ...(str(ctx.portalType).toLowerCase() === 'employee'
        ? [['Next', 'Add them to the employee roster — pay rate, trade and start date'] as NoticeRow]
        : []),
      ['Application ID', applicationId],
    ],
    ctaLabel: str(ctx.portalType).toLowerCase() === 'employee'
      ? 'Add to the team'
      : 'View in User Management',
    ctaPath: str(ctx.portalType).toLowerCase() === 'employee'
      ? '/hr-employee-hub'
      : '/user-management',
    /*
     * Keyed the same way as before, so an acceptance that somehow fires twice
     * is still one email. The prefix stays `signup_activation:` rather than
     * becoming `invite_accepted:` — Codey's dedupe record already exists under
     * the old key, and changing it would let his notification send a second
     * time the next time anything touches that account.
     */
    dedupeKey: `signup_activation:${email}`,
  };
}
