/**
 * The address a customer may actually write to.
 *
 * WHY THIS FILE EXISTS
 *
 * Eric, 2026-12-02: *"does the team.theblackphoenixcompany.com go to my
 * blackphoenixbuilds@proton.me email?"* — it does not, and four screens were
 * telling customers to write to addresses that receive nothing.
 *
 * MEASURED, NOT ASSUMED. The DNS on 2026-12-02:
 *
 *   send.theblackphoenixcompany.com   MX 10 feedback-smtp.us-east-1.amazonses.com
 *   theblackphoenixcompany.com        no MX record at all (SOA only)
 *
 * The first is Resend's bounce-and-complaint collector, which exists so that
 * *Resend* can be told about delivery failures. It is not a mailbox and
 * nothing forwards out of it. The second means `hello@`, `info@` and `team@`
 * on the apex domain have nothing listening either — mail to them fails.
 *
 * So the only address on this business that receives a customer's email is the
 * reply-to. `emailIdentity.ts` on the server already says this in its own
 * words — *"The verified `send.` subdomain is send-only and is not a real
 * mailbox, so every outbound email has to name a reply-to that is"* — and was
 * right all along. The front end was the half that had not caught up: it
 * printed `hello@` on an invoice, offered `info@` as a mailto on a landing
 * page, and had the store's assistant promise *"we reply fast"* about an
 * address that cannot be read.
 *
 * A dead contact address is worse than none. "No reply" reads as "they
 * ignored me", and the customer has no way to discover the mail never arrived.
 *
 * WHEN THE BRANDED ADDRESS BECOMES REAL
 *
 * Add an MX record for `theblackphoenixcompany.com` pointing at whoever is to
 * receive the mail, prove the domain with them, and then change ONE line here.
 * Nothing else needs touching, which is the whole point of the file.
 */

/**
 * Where a customer is invited to write.
 *
 * The reply-to, because today it is the only address that arrives anywhere. It
 * is not a new disclosure: every email this company sends already carries it
 * as `Reply-To`, so anybody who has ever replied has used it.
 */
export const CONTACT_EMAIL = 'blackphoenixbuilds@proton.me';

/**
 * The address outbound email is sent FROM, for screens that state it.
 *
 * A different fact from the one above and not interchangeable with it. Two
 * admin screens claimed mail went out from `hello@theblackphoenixcompany.com`;
 * it goes out from the verified `send.` sender, which is what the recipient
 * sees in their From line. Keep this in step with `NOTIFICATION_FROM_EMAIL`
 * on the server — it is the same address, named here only so the UI can say
 * so without a round trip.
 */
export const SENDS_FROM = 'team@send.theblackphoenixcompany.com';
