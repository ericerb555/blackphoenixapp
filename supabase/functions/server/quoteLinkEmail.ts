/**
 * The email that carries a quote link to the customer.
 *
 * Eric, 2026-11-29: "check if it emails and wire it if not".
 *
 * It did not. `POST /quotes/generate-link` minted the token, filed its hash,
 * returned the URL — and the pipeline copied that URL to the clipboard and
 * called it "sent". The route's own comment says the token "exists for the
 * length of this response and then only in the customer's email", which was
 * the intention and never the behaviour: nothing on that path sent mail. So
 * "Quote sent!" meant "a link is on your clipboard, paste it somewhere".
 *
 * WHY THIS IS ITS OWN FILE
 *
 * The link in it signs a contract. Everything that decides what the customer
 * is told, and which figures are in front of them when they agree, is built
 * here — pure, no `Deno`, no storage, no network — so it can be asserted in
 * `tests/quoteLinkEmail.test.ts` rather than reasoned about. The route does
 * the sending.
 *
 * WHAT IT SAYS, AND WHY EACH PART IS THERE
 *
 * The total, because a quote email that makes you open a link to find the
 * price is the one people leave for later. The deposit, because that is the
 * number that decides whether they act today, and `quoteDepositPrice` has
 * already worked it out from the payment schedule the customer will see. The
 * expiry, because a link that quietly stops working looks like a broken
 * system rather than an expired one.
 *
 * Every value is escaped. A customer name is free text that staff typed, and
 * this is an HTML email addressed to a third party.
 */
import { escapeHtml } from "./escapeHtml.ts";

export interface QuoteLinkEmailInput {
  companyName: string;
  customerName?: string;
  quoteNumber?: string;
  projectTitle?: string;
  /** The contract total, already resolved. */
  total: number;
  /** What the deposit comes to, when there is one. */
  deposit?: number;
  link: string;
  expiresInDays: number;
  /** Reply-to, so a question goes to a person rather than into the void. */
  replyTo?: string;
}

const money = (n: number) =>
  `$${(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function buildQuoteLinkEmail(input: QuoteLinkEmailInput): {
  subject: string; html: string; text: string;
} {
  const company = String(input.companyName || 'Black Phoenix Builds').trim();
  const name = String(input.customerName || '').trim();
  const number = String(input.quoteNumber || '').trim();
  const title = String(input.projectTitle || '').trim();
  const total = Number(input.total) || 0;
  const deposit = Number(input.deposit) || 0;
  const days = Math.max(1, Math.round(Number(input.expiresInDays) || 30));

  /*
   * The subject names the company and the job, not "Your quote is ready".
   * This arrives among a dozen other emails and is the only line most people
   * read before deciding whether to open it.
   */
  const subject = number
    ? `Your quote from ${company} — ${number}${total > 0 ? ` · ${money(total)}` : ''}`
    : `Your quote from ${company}${total > 0 ? ` — ${money(total)}` : ''}`;

  const greeting = name ? `Hi ${escapeHtml(name)},` : 'Hi,';
  const jobLine = title
    ? `<p style="margin:0 0 16px;color:#444;">For: <strong>${escapeHtml(title)}</strong></p>`
    : '';

  const figures = [
    total > 0 ? `<tr><td style="padding:6px 0;color:#555;">Total</td><td style="padding:6px 0;text-align:right;font-weight:700;color:#111;">${money(total)}</td></tr>` : '',
    /*
     * The deposit is shown as "to get started", not as "due now". Nothing is
     * owed until they accept, and a figure labelled due on an unaccepted
     * quote is the kind of thing a customer rings up about.
     */
    deposit > 0 ? `<tr><td style="padding:6px 0;color:#555;">Deposit to get started</td><td style="padding:6px 0;text-align:right;font-weight:700;color:#111;">${money(deposit)}</td></tr>` : '',
  ].filter(Boolean).join('');

  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f5f5f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;padding:28px;">
    <p style="margin:0 0 4px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#ea580c;font-weight:700;">${escapeHtml(company)}</p>
    <h1 style="margin:0 0 18px;font-size:22px;color:#111;">Your quote${number ? ` ${escapeHtml(number)}` : ''}</h1>
    <p style="margin:0 0 16px;color:#444;">${greeting}</p>
    <p style="margin:0 0 16px;color:#444;">Your quote is ready to read. Open it below to see the full breakdown, and approve it when you are happy.</p>
    ${jobLine}
    ${figures ? `<table style="width:100%;border-collapse:collapse;margin:0 0 20px;border-top:1px solid #eee;border-bottom:1px solid #eee;">${figures}</table>` : ''}
    <p style="margin:0 0 24px;">
      <a href="${escapeHtml(input.link)}" style="display:inline-block;background:#ea580c;color:#fff;text-decoration:none;padding:14px 22px;border-radius:8px;font-weight:700;">View and approve your quote</a>
    </p>
    <p style="margin:0 0 8px;font-size:13px;color:#777;">This link is personal to you and works for ${days} days. If it stops working, just reply and we will send a new one.</p>
    ${input.replyTo ? `<p style="margin:0;font-size:13px;color:#777;">Questions? Reply to this email or write to ${escapeHtml(input.replyTo)}.</p>` : ''}
  </div>
</body></html>`;

  /*
   * A text part, because a quote that only renders as HTML is a quote some
   * clients show as a blank message — and the link has to survive that.
   */
  const text = [
    name ? `Hi ${name},` : 'Hi,',
    '',
    `Your quote${number ? ` ${number}` : ''} from ${company} is ready.`,
    title ? `For: ${title}` : '',
    total > 0 ? `Total: ${money(total)}` : '',
    deposit > 0 ? `Deposit to get started: ${money(deposit)}` : '',
    '',
    'View and approve it here:',
    input.link,
    '',
    `This link is personal to you and works for ${days} days.`,
  ].filter((line) => line !== '').join('\n');

  return { subject, html, text };
}

/**
 * THE SAME THING AS A TEXT.
 *
 * Eric, 2026-11-29: "is the sms hooked up?" … "yes add sms leg and verify".
 *
 * A quote link went out by email only. Half this company's customers answer a
 * text in two minutes and an email in two days, and the link is the whole
 * point of sending the quote — it is where they approve it and pay the
 * deposit. So it goes both ways, and the email is still the one that carries
 * the detail.
 *
 * WHAT A TEXT MUST NOT DO is restate the email. 480 characters is about three
 * segments; a customer reading this on a lock screen needs who it is from,
 * what it is for, what it costs, and the link. The terms, the schedule and
 * the deposit breakdown are in the email and on the page the link opens.
 *
 * NO NAME IN IT, deliberately. A text addressed "Hi Denise" from an unknown
 * number reads like a scam, and a quote link is exactly the kind of message
 * that must not. The company name first and the quote number second are what
 * make it legible as real.
 *
 * REPLY STOP is appended because this is an application-to-person message to
 * a customer's mobile. `smsConsent.ts` honours STOP on the way back in; this
 * is the half that tells them it works. It is the last thing in the message
 * so the link stays above it on a small screen.
 */
export function buildQuoteLinkSms(input: {
  companyName: string;
  quoteNumber?: string;
  projectTitle?: string;
  total: number;
  deposit?: number;
  link: string;
}): string {
  const company = String(input.companyName || 'Black Phoenix Builds').trim();
  const number = String(input.quoteNumber || '').trim();
  const title = String(input.projectTitle || '').trim();
  const total = Number(input.total) || 0;
  const deposit = Number(input.deposit) || 0;

  const parts: string[] = [`${company}:`];
  parts.push(number ? `your quote ${number} is ready` : 'your quote is ready');
  if (title) parts.push(`for ${title}`);
  /* A total of zero is a quote still being priced, and a figure of $0.00 in a
     text reads as a mistake rather than as an absence. */
  if (total > 0) parts.push(`— ${money(total)}`);
  if (deposit > 0) parts.push(`(${money(deposit)} deposit to start)`);
  parts.push(`Review, approve and pay here: ${input.link}`);
  parts.push('Reply STOP to opt out.');

  let msg = parts.join(' ').replace(/\s+/g, ' ').trim();
  /* ~3 segments. The LINK is the one thing that must survive a trim, so a
     message that would be cut is shortened in its description instead — never
     at the end, which is where the URL lives. */
  const MAX = 480;
  if (msg.length > MAX) {
    const tail = ` Review, approve and pay here: ${input.link} Reply STOP to opt out.`;
    const head = `${company}: your quote${number ? ` ${number}` : ''} is ready${total > 0 ? ` — ${money(total)}` : ''}.`;
    msg = (head + tail).replace(/\s+/g, ' ').trim();
  }
  return msg;
}

/**
 * ASKING FOR ONE SCHEDULED PAYMENT, by name.
 *
 * Eric, 2026-11-30: "how can i request the final payment there must be step
 * to trigger the next payments".
 *
 * There was no such step. The quote link was issued once, when the quote went
 * out, and it carried the deposit. Every later draw existed on the schedule
 * and nothing could ask for it — so the progress payment on a job halfway
 * through, and the final payment on a finished one, had to be chased by
 * phone or turned into an invoice.
 *
 * NOT THE QUOTE EMAIL AGAIN. That one introduces a quote and offers a deposit
 * to get started. This one is addressed to somebody who has already agreed,
 * already paid something, and is being asked for a specific named amount.
 * Sending the quote email a second time to ask for a final payment reads as a
 * company that has lost track of its own job.
 *
 * IT NAMES THE DRAW AND WHAT IS LEFT. "Final payment, $5,000, and that
 * settles the contract" is a sentence somebody can act on; "a payment is due"
 * is one they have to ring up about.
 *
 * THE FEE IS DISCLOSED HERE TOO, because this is where they decide. The card
 * surcharge is named with the figure it comes to, and the fee-free
 * alternative is named with it — the same promise the quote made.
 */
export function buildPaymentRequestEmail(input: {
  companyName: string;
  customerName?: string;
  quoteNumber?: string;
  projectTitle?: string;
  /** The draw being asked for. */
  drawLabel: string;
  drawAmount: number;
  /** The surcharge if they pay by card, and the resulting total. */
  cardFee?: number;
  cardFeeLabel?: string;
  /** What remains after this one, so "final" can be said truthfully. */
  remainingAfter?: number;
  link: string;
  expiresInDays: number;
  replyTo?: string;
}): { subject: string; html: string; text: string } {
  const e = escapeHtml;
  const company = String(input.companyName || 'Black Phoenix Builds').trim();
  const name = String(input.customerName || '').trim();
  const number = String(input.quoteNumber || '').trim();
  const title = String(input.projectTitle || '').trim();
  const label = String(input.drawLabel || 'Payment').trim();
  const amount = Number(input.drawAmount) || 0;
  const fee = Number(input.cardFee) || 0;
  const feeLabel = String(input.cardFeeLabel || '').trim();
  const withFee = Math.round((amount + fee) * 100) / 100;
  const after = Number(input.remainingAfter) || 0;
  const days = Number(input.expiresInDays) > 0 ? Math.round(Number(input.expiresInDays)) : 30;

  const subject = [
    `${label} due — ${money(amount)}`,
    number ? `· ${number}` : '',
    `· ${company}`,
  ].filter(Boolean).join(' ');

  const settles = after <= 0;

  const html = `
<div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#222;line-height:1.5">
  <p style="margin:0 0 4px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#ea580c;font-weight:700">Payment request</p>
  <h1 style="margin:0 0 18px;font-size:24px;color:#111">${e(company)}</h1>

  <p style="margin:0 0 18px">Hi${name ? ` ${e(name)}` : ''},</p>
  <p style="margin:0 0 22px">
    The <strong>${e(label.toLowerCase())}</strong> on${title ? ` ${e(title)}` : ' your project'} is now due.
    ${settles ? 'This is the last one — it settles the contract in full.' : ''}
  </p>

  <table style="width:100%;border-collapse:collapse;margin:0 0 8px">
    <tr>
      <td style="padding:8px 0;color:#555;font-size:14px">${e(label)}</td>
      <td style="padding:8px 0;text-align:right;font-size:18px;font-weight:700;color:#111">${e(money(amount))}</td>
    </tr>
    ${fee > 0 ? `<tr>
      <td style="padding:8px 0;color:#555;font-size:14px">Card processing fee${feeLabel ? ` (${e(feeLabel)})` : ''}</td>
      <td style="padding:8px 0;text-align:right;font-size:14px;color:#111">${e(money(fee))}</td>
    </tr>
    <tr>
      <td style="border-top:1px solid #e6e6e6;padding:8px 0;font-size:14px;font-weight:700;color:#111">Total if paying by card</td>
      <td style="border-top:1px solid #e6e6e6;padding:8px 0;text-align:right;font-size:14px;font-weight:700;color:#111">${e(money(withFee))}</td>
    </tr>` : ''}
  </table>

  ${fee > 0 ? `<p style="margin:0 0 22px;font-size:13px;color:#777">
    Cash or check carries no fee — just let us know if you would rather pay that way.
  </p>` : ''}

  <p style="margin:0 0 22px">
    <a href="${e(input.link)}" style="display:inline-block;background:#ea580c;color:#fff;text-decoration:none;font-weight:700;padding:14px 22px;border-radius:10px">
      Pay ${e(label.toLowerCase())} →
    </a>
  </p>

  ${!settles && after > 0 ? `<p style="margin:0 0 22px;font-size:14px;color:#555">
    After this one, ${e(money(after))} remains on the project.
  </p>` : ''}

  <p style="margin:0;font-size:12px;color:#888">
    This link works for ${days} days and shows the exact total before you pay.${input.replyTo ? ` Questions? Reply to this message or write to ${e(input.replyTo)}.` : ' Questions? Just reply to this message.'}
  </p>
</div>`.trim();

  const text = [
    `${company} — PAYMENT REQUEST`,
    '',
    `Hi${name ? ` ${name}` : ''},`,
    '',
    `The ${label.toLowerCase()} on${title ? ` ${title}` : ' your project'} is now due.`,
    ...(settles ? ['This is the last one — it settles the contract in full.'] : []),
    '',
    `${label}: ${money(amount)}`,
    ...(fee > 0 ? [
      `Card processing fee${feeLabel ? ` (${feeLabel})` : ''}: ${money(fee)}`,
      `Total if paying by card: ${money(withFee)}`,
      'Cash or check carries no fee — just let us know if you would rather pay that way.',
    ] : []),
    '',
    `Pay here: ${input.link}`,
    ...(!settles && after > 0 ? ['', `After this one, ${money(after)} remains on the project.`] : []),
    '',
    `This link works for ${days} days and shows the exact total before you pay.`,
  ].join('\n');

  return { subject, html, text };
}

/** The same request, as a text. Short, with the figure and the link. */
export function buildPaymentRequestSms(input: {
  companyName: string;
  drawLabel: string;
  drawAmount: number;
  quoteNumber?: string;
  link: string;
}): string {
  const company = String(input.companyName || 'Black Phoenix Builds').trim();
  const label = String(input.drawLabel || 'Payment').trim();
  const number = String(input.quoteNumber || '').trim();
  const amount = Number(input.drawAmount) || 0;

  const parts = [`${company}:`];
  parts.push(`your ${label.toLowerCase()} of ${money(amount)}${number ? ` on ${number}` : ''} is due.`);
  parts.push(`Pay here: ${input.link}`);
  parts.push('Reply STOP to opt out.');

  let msg = parts.join(' ').replace(/\s+/g, ' ').trim();
  const MAX = 320;
  if (msg.length > MAX) {
    msg = `${company}: ${money(amount)} due. Pay here: ${input.link} Reply STOP to opt out.`;
  }
  return msg;
}
