/**
 * The receipt a customer gets when their money actually arrives.
 *
 * Eric, 2026-11-30: "upon payment our app should send a email recipt".
 *
 * WHAT A RECEIPT HAS TO SURVIVE. This is the document somebody digs out
 * eleven months later to prove they paid a deposit on a job that went wrong.
 * So it carries the figures the payment itself recorded — never a total
 * recomputed from a quote that may have been edited since — and it names
 * which scheduled payment it settled, so two $5,000 draws on one contract
 * cannot be confused for each other.
 *
 * THE FEE IS SHOWN SEPARATELY, and so is the total actually charged. The card
 * surcharge is real money leaving their account; a receipt for $5,000 against
 * a $5,145.30 card statement is the kind of mismatch a cardholder disputes,
 * and the dispute is lost by whoever cannot produce the paperwork. The fee is
 * named by `CARD_FEE_LABEL` rather than restated here, so the receipt cannot
 * go on saying 3% after the rate changes — which is exactly what it did.
 *
 * WHAT IS STILL OWED, when anything is. A receipt that says only what was
 * paid invites "so am I square?" by return. Where the schedule says more is
 * due it says so, and names the next payment — without a date it cannot
 * know, because a draw triggered "on completion" has no date yet and an
 * invented one is a promise.
 *
 * THIS IS NOT A TAX INVOICE and does not pretend to be. It says "receipt",
 * it shows what was taken and what for, and tax already sits inside the
 * contract total where the quote put it.
 *
 * Every value is escaped: a project title and a customer name are free text
 * somebody typed, and this is HTML sent to a third party.
 */
import { escapeHtml } from "./escapeHtml.ts";
import { CARD_FEE_LABEL } from "./cardFee.ts";

export interface PaymentReceiptInput {
  companyName: string;
  customerName?: string;
  /** The scheduled payment this settled — "Deposit", "Final payment". */
  paymentLabel?: string;
  quoteNumber?: string;
  invoiceNumber?: string;
  projectTitle?: string;
  /** What the work cost, as the payment recorded it. */
  amount: number;
  /** The card surcharge, when one was taken. */
  cardFee?: number;
  /** Everything that left their account. */
  chargedTotal?: number;
  /** A gratuity, which is the crew's and is not part of the job price. */
  tip?: number;
  /** ISO. Rendered as a date, not a timestamp. */
  paidAt: string;
  method?: string;
  /** Last four of the card, when the processor told us. Never more. */
  last4?: string;
  /** The contract total, so "still owed" means something. */
  contractTotal?: number;
  /** What remains across the whole schedule. */
  balanceRemaining?: number;
  /** The next scheduled payment, when there is one. */
  nextPaymentLabel?: string;
  nextPaymentAmount?: number;
  /** Where they can see the quote and pay the rest. */
  link?: string;
  replyTo?: string;
  /** A reference somebody can quote back at us. */
  reference?: string;
}

const money = (n: unknown) =>
  `$${(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A readable date, or nothing. Never "Invalid Date". */
function readableDate(iso: unknown): string {
  const t = Date.parse(String(iso ?? ''));
  if (!Number.isFinite(t)) return '';
  return new Date(t).toLocaleDateString('en-US', {
    year: 'numeric', month: 'long', day: 'numeric',
  });
}

function methodLabel(method: unknown, last4?: unknown): string {
  const m = String(method ?? '').trim().toLowerCase();
  const tail = String(last4 ?? '').replace(/\D/g, '').slice(-4);
  const base = m === 'us_bank_account' || m === 'ach' || m === 'bank_transfer' ? 'Bank transfer'
    : m === 'cash' ? 'Cash'
    : m === 'check' || m === 'cheque' ? 'Check'
    : 'Card';
  return tail ? `${base} ending ${tail}` : base;
}

export function buildPaymentReceiptEmail(input: PaymentReceiptInput): {
  subject: string; html: string; text: string;
} {
  const company = String(input.companyName || 'Black Phoenix Builds').trim();
  const name = String(input.customerName || '').trim();
  const label = String(input.paymentLabel || '').trim();
  const title = String(input.projectTitle || '').trim();
  const ref = String(input.reference || '').trim();
  const number = String(input.quoteNumber || input.invoiceNumber || '').trim();

  const amount = Number(input.amount) || 0;
  const fee = Number(input.cardFee) || 0;
  const tip = Number(input.tip) || 0;
  /* The recorded charge, or the parts added up — never one of the two
     silently standing in for the other. */
  const charged = Number(input.chargedTotal) > 0
    ? Number(input.chargedTotal)
    : Math.round((amount + fee + tip) * 100) / 100;

  /* Named from the shared constant, so a rate change reaches the receipt
     without anybody remembering this file exists. */
  const feeLabel = CARD_FEE_LABEL;
  const when = readableDate(input.paidAt);
  const how = methodLabel(input.method, input.last4);
  const owed = Number(input.balanceRemaining) || 0;
  const nextLabel = String(input.nextPaymentLabel || '').trim();
  const nextAmount = Number(input.nextPaymentAmount) || 0;

  /* The subject is what they search for in eleven months' time, so it leads
     with the word "Receipt" and carries the figure and the reference. */
  const subject = [
    `Receipt — ${money(charged)}`,
    label ? `for ${label}` : '',
    number ? `· ${number}` : '',
    `· ${company}`,
  ].filter(Boolean).join(' ');

  const e = escapeHtml;
  const row = (k: string, v: string, strong = false) => `
    <tr>
      <td style="padding:8px 0;color:#555;font-size:14px">${e(k)}</td>
      <td style="padding:8px 0;text-align:right;font-size:14px;${strong ? 'font-weight:700;color:#111' : 'color:#111'}">${e(v)}</td>
    </tr>`;

  const lines: string[] = [];
  lines.push(row(label || 'Payment', money(amount)));
  if (tip > 0) lines.push(row('Gratuity for the crew', money(tip)));
  if (fee > 0) lines.push(row(feeLabel, money(fee)));
  lines.push(`<tr><td colspan="2" style="border-top:1px solid #e6e6e6;padding:0"></td></tr>`);
  lines.push(row('Total charged', money(charged), true));

  const html = `
<div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#222;line-height:1.5">
  <p style="margin:0 0 4px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#ea580c;font-weight:700">Receipt</p>
  <h1 style="margin:0 0 18px;font-size:24px;color:#111">${e(company)}</h1>

  <p style="margin:0 0 18px">Hi${name ? ` ${e(name)}` : ''},</p>
  <p style="margin:0 0 22px">
    Thank you — we have received your payment${label ? ` for the <strong>${e(label.toLowerCase())}</strong>` : ''}${title ? ` on ${e(title)}` : ''}.
  </p>

  <table style="width:100%;border-collapse:collapse;margin:0 0 22px">
    ${lines.join('')}
  </table>

  <table style="width:100%;border-collapse:collapse;margin:0 0 22px;font-size:14px;color:#555">
    ${when ? row('Paid on', when) : ''}
    ${row('Method', how)}
    ${number ? row(input.invoiceNumber ? 'Invoice' : 'Quote', number) : ''}
    ${ref ? row('Reference', ref) : ''}
  </table>

  ${owed > 0 ? `
  <div style="border:1px solid #e6e6e6;border-radius:10px;padding:16px;margin:0 0 22px;background:#fafafa">
    <p style="margin:0 0 6px;font-weight:600;color:#111">Still to come</p>
    <p style="margin:0;font-size:14px;color:#555">
      ${e(money(owed))} remains on this project${nextLabel && nextAmount > 0
        ? `, the next being <strong>${e(nextLabel)}</strong> at ${e(money(nextAmount))}`
        : ''}.
      We will let you know when it is due — nothing is needed from you today.
    </p>
    ${input.link ? `<p style="margin:12px 0 0"><a href="${e(input.link)}" style="color:#ea580c;font-weight:600">View your project and payments →</a></p>` : ''}
  </div>` : `
  <p style="margin:0 0 22px;font-size:14px;color:#555">
    This settles everything scheduled on this project. Thank you for your business.
  </p>`}

  <p style="margin:0;font-size:12px;color:#888">
    Keep this email as your record of payment.${input.replyTo ? ` Questions? Reply to this message or write to ${e(input.replyTo)}.` : ' Questions? Just reply to this message.'}
  </p>
</div>`.trim();

  const textLines = [
    `${company} — RECEIPT`,
    '',
    `Hi${name ? ` ${name}` : ''},`,
    '',
    `Thank you — we have received your payment${label ? ` for the ${label.toLowerCase()}` : ''}${title ? ` on ${title}` : ''}.`,
    '',
    `${label || 'Payment'}: ${money(amount)}`,
    ...(tip > 0 ? [`Gratuity for the crew: ${money(tip)}`] : []),
    ...(fee > 0 ? [`${feeLabel}: ${money(fee)}`] : []),
    `TOTAL CHARGED: ${money(charged)}`,
    '',
    ...(when ? [`Paid on: ${when}`] : []),
    `Method: ${how}`,
    ...(number ? [`${input.invoiceNumber ? 'Invoice' : 'Quote'}: ${number}`] : []),
    ...(ref ? [`Reference: ${ref}`] : []),
    '',
    ...(owed > 0
      ? [
          `Still to come: ${money(owed)} remains on this project${
            nextLabel && nextAmount > 0 ? `, the next being ${nextLabel} at ${money(nextAmount)}` : ''
          }. We will let you know when it is due — nothing is needed from you today.`,
          ...(input.link ? ['', `View your project and payments: ${input.link}`] : []),
        ]
      : ['This settles everything scheduled on this project. Thank you for your business.']),
    '',
    'Keep this email as your record of payment.',
  ];

  return { subject, html, text: textLines.join('\n') };
}

/**
 * THE SAME RECEIPT AS A TEXT.
 *
 * Eric, 2026-11-30: "the customer should recieve a txt and a emial when a
 * payment is made as well".
 *
 * A payment confirmation is the one message where arriving late is nearly as
 * bad as not arriving: the money has left their account and until something
 * says so, the customer does not know whether it worked. A text lands in
 * seconds and an email can sit for an hour, so both go, and the email carries
 * the detail.
 *
 * WHAT IT SAYS IS THE FIGURE THAT LEFT THEIR ACCOUNT, not the job price. A
 * text reading "$5.00 received" against a $5.45 card statement is the
 * mismatch that generates the phone call — and the one the email exists to
 * break down.
 *
 * NO LINK AND NO BALANCE PROMPT. This is a confirmation, not a request; a
 * payment link in a payment confirmation reads like being asked twice.
 */
export function buildPaymentReceiptSms(input: {
  companyName: string;
  paymentLabel?: string;
  chargedTotal: number;
  quoteNumber?: string;
  balanceRemaining?: number;
}): string {
  const company = String(input.companyName || 'Black Phoenix Builds').trim();
  const label = String(input.paymentLabel || '').trim();
  const number = String(input.quoteNumber || '').trim();
  const charged = Number(input.chargedTotal) || 0;
  const owed = Number(input.balanceRemaining) || 0;

  const parts: string[] = [`${company}: payment received, thank you.`];
  parts.push(`${money(charged)}${label ? ` for the ${label.toLowerCase()}` : ''}${number ? ` on ${number}` : ''}.`);
  /* Named only when something really is left, and never with a date this
     cannot know — a draw triggered "on completion" has no date yet. */
  if (owed > 0) parts.push(`${money(owed)} remains; nothing is due today.`);
  else parts.push('Nothing further is owed.');
  parts.push('A receipt is in your email. Reply STOP to opt out.');

  let msg = parts.join(' ').replace(/\s+/g, ' ').trim();
  const MAX = 320;
  if (msg.length > MAX) msg = `${company}: payment received — ${money(charged)}. A receipt is in your email. Reply STOP to opt out.`;
  return msg;
}
