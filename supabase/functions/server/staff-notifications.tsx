/**
 * Staff Notification Engine
 *
 * One place that decides WHO on the team gets emailed when something important
 * happens in the platform, and actually sends it.
 *
 * Three events are supported today:
 *   signup       — someone registers for any portal
 *   payment      — any payment is captured (store, marketplace, invoice)
 *   work_request — a work request comes in
 *
 * Recipients live in the KV store so the owner can add or remove admins and
 * employees from the dashboard without a redeploy. Addresses in the
 * ADMIN_NOTIFICATION_EMAILS secret are always included and cannot be removed
 * from the UI — that is the owner's own safety net, so a misclick can never
 * silence every alert.
 *
 * Storage:
 *   staff_notification_recipients        -> Recipient[]
 *   staff_notification_log:{ts}_{rand}   -> delivery record
 */

import * as kv from './kv_store.tsx';
import { phonesForEvent, smsBody } from './staffSms.ts';
import { sendTextMessage } from './sendSms.ts';

const RECIPIENTS_KEY = 'staff_notification_recipients';
const LOG_PREFIX = 'staff_notification_log:';

export const STAFF_NOTIFICATION_EVENTS = ['signup', 'payment', 'work_request', 'emergency', 'application', 'message', 'estimate'] as const;
export type StaffNotificationEvent = typeof STAFF_NOTIFICATION_EVENTS[number];

export const STAFF_NOTIFICATION_EVENT_LABELS: Record<StaffNotificationEvent, string> = {
  signup: 'New portal sign-ups',
  payment: 'Payments received',
  work_request: 'New work requests',
  emergency: 'Emergency on-call calls',
  application: 'New portal applications',
  message: 'New messages from customers',
  estimate: 'Junk & demo price to confirm',
};

export const STAFF_NOTIFICATION_EVENT_DESCRIPTIONS: Record<StaffNotificationEvent, string> = {
  signup: 'Emailed whenever someone registers for any portal — customer, vendor, contractor, tenant or landlord.',
  payment: 'Emailed whenever a payment is captured, including which Stripe account received it.',
  work_request: 'Emailed whenever a client submits a work or service request.',
  emergency: 'Emailed whenever an urgent request opens an on-call emergency — including when the rota could not be reached.',
  /**
   * An application is not a sign-up. Somebody registering an account and a
   * company asking to be let onto the platform are different events with
   * different urgency, and folding them together would mean whoever wants one
   * has to receive the other.
   */
  /**
   * Only messages from OUTSIDE the company. Emailing the owner about his own
   * replies is how somebody mutes the alerts and then misses the one that
   * mattered.
   */
  message: 'Emailed whenever a customer, vendor or tenant sends a message through the portal.',
  estimate: 'A customer has a junk or demo price from their own photographs and is asking you to confirm it. Producing an estimate alone does not alert anybody — only asking for it to be confirmed does.',
  application: 'Emailed whenever anybody applies to any portal — vendor, subcontractor, investor, advertiser, tenant, territory or property manager.',
};

export interface StaffRecipient {
  id: string;
  email: string;
  /** For texts. Empty for most people; see staffSms.ts for why it is opt-in. */
  phone?: string;
  /** Which events TEXT this person. Separate from email on purpose. */
  smsEvents?: StaffNotificationEvent[];
  name: string;
  role: 'owner' | 'admin' | 'employee';
  events: StaffNotificationEvent[];
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * The company name, trimmed.
 *
 * The secret had a leading space, and this read it raw — so every
 * notification the platform sent went out with "[ Black Phoenix Builds]" in
 * the subject line. `resolveCompanyName` in index.tsx already trimmed, which
 * is why the same secret looked correct in one place and wrong in another.
 *
 * A blank or whitespace-only value falls back rather than producing an empty
 * bracket at the front of every subject.
 */
function companyName() {
  return (Deno.env.get('COMPANY_NAME') || '').trim() || 'The Black Phoenix Company';
}

function fromEmail() {
  return Deno.env.get('NOTIFICATION_FROM_EMAIL') || 'onboarding@resend.dev';
}

function replyToEmail() {
  return Deno.env.get('REPLY_TO_EMAIL') || 'blackphoenixbuilds@proton.me';
}

function appUrl() {
  return (Deno.env.get('APP_URL') || 'https://www.theblackphoenixcompany.com').replace(/\/$/, '');
}

/** Addresses from the secret. Always notified about everything. */
export function ownerEmailsFromEnv(): string[] {
  const raw = Deno.env.get('ADMIN_NOTIFICATION_EMAILS') || '';
  return raw.split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
}

export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

export async function loadStaffRecipients(): Promise<StaffRecipient[]> {
  const rows = await kv.get(RECIPIENTS_KEY);
  return Array.isArray(rows) ? rows : [];
}

export async function saveStaffRecipients(rows: StaffRecipient[]): Promise<void> {
  await kv.set(RECIPIENTS_KEY, rows);
}

/**
 * Everyone who should receive this event: the env owner addresses plus every
 * enabled recipient subscribed to it. De-duplicated, lowercased.
 */
export async function recipientsForEvent(event: StaffNotificationEvent): Promise<string[]> {
  const configured = await loadStaffRecipients();
  const subscribed = configured
    .filter(r => r?.enabled !== false && Array.isArray(r?.events) && r.events.includes(event))
    .map(r => String(r.email || '').toLowerCase().trim())
    .filter(isValidEmail);

  return [...new Set([...ownerEmailsFromEnv(), ...subscribed])];
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface StaffNotificationPayload {
  /** Short line shown as the email subject, without the company prefix. */
  subject: string;
  /** Big heading inside the email. */
  heading: string;
  /** Label/value pairs rendered as a table. */
  rows: Array<[string, unknown]>;
  /** Optional deep link button. */
  ctaLabel?: string;
  ctaPath?: string;
  /** Which row labels are worth a TEXT. Others stay in the email only. */
  smsRows?: string[];
  /** Optional note under the table. */
  note?: string;
  /**
   * Stable key for this real-world occurrence (e.g. `work_request:wr_123`).
   * Several code paths can observe the same event — the intake form posts to
   * both /work-requests and /notifications/work-request — and without this the
   * team would get the same alert twice. A repeat within the dedupe window is
   * recorded and skipped.
   */
  dedupeKey?: string;
}

const DEDUPE_PREFIX = 'staff_notify_dedupe:';
const DEDUPE_WINDOW_MS = 10 * 60 * 1000;

async function alreadyNotified(dedupeKey: string): Promise<boolean> {
  try {
    const seen = await kv.get(`${DEDUPE_PREFIX}${dedupeKey}`) as any;
    if (!seen?.at) return false;
    return Date.now() - new Date(seen.at).getTime() < DEDUPE_WINDOW_MS;
  } catch {
    // If the dedupe lookup fails, prefer sending over staying silent.
    return false;
  }
}

function renderEmail(payload: StaffNotificationPayload): { html: string; text: string } {
  const rowsHtml = payload.rows
    .filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '')
    .map(([label, value]) => `
      <tr>
        <td style="padding:8px 12px;color:#777;font-size:13px;border-bottom:1px solid #eee;white-space:nowrap">${escapeHtml(label)}</td>
        <td style="padding:8px 12px;color:#111;font-size:14px;font-weight:600;border-bottom:1px solid #eee">${escapeHtml(value)}</td>
      </tr>`)
    .join('');

  const cta = payload.ctaPath
    // The label was escaped and the href was not — the easy half to miss,
    // because a path looks like a machine value. It is still a string a
    // caller supplies, and a quote in it ends the attribute and starts
    // whatever follows. Everything inside a tag gets escaped too.
    ? `<a href="${escapeHtml(appUrl())}${escapeHtml(payload.ctaPath)}" style="display:inline-block;margin-top:20px;padding:12px 24px;background:#ea580c;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold;font-size:14px">${escapeHtml(payload.ctaLabel || 'Open the dashboard')} →</a>`
    : '';

  const note = payload.note
    ? `<p style="margin-top:16px;color:#777;font-size:12px;line-height:1.5">${escapeHtml(payload.note)}</p>`
    : '';

  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#fff">
  <h2 style="color:#ea580c;margin:0 0 4px">${escapeHtml(payload.heading)}</h2>
  <p style="margin:0 0 20px;color:#777;font-size:13px">${escapeHtml(companyName())}</p>
  <table style="width:100%;border-collapse:collapse;border:1px solid #eee;border-radius:8px;overflow:hidden">${rowsHtml}</table>
  ${cta}
  ${note}
  <p style="margin-top:28px;padding-top:16px;border-top:1px solid #eee;color:#999;font-size:11px">
    You are receiving this because your address is on the staff notification list.
    An owner can change who gets these in the Owner Dashboard → Notification Recipients.
  </p>
</div>`;

  const text = [
    payload.heading,
    '',
    ...payload.rows
      .filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '')
      .map(([label, value]) => `${label}: ${value}`),
    payload.ctaPath ? `\n${appUrl()}${payload.ctaPath}` : '',
    payload.note ? `\n${payload.note}` : '',
  ].join('\n');

  return { html, text };
}

export interface StaffNotificationResult {
  sent: boolean;
  recipients: string[];
  error?: string;
}

/**
 * Send an event email to everyone subscribed. Never throws — a notification
 * failure must not roll back the signup, payment or work request that
 * triggered it. Every attempt is logged so the owner can audit delivery.
 */
/**
 * The in-app half of a staff notification.
 *
 * WHY IT IS ITS OWN FUNCTION. It has to run before the recipient lookup and
 * outside every early return in `notifyStaff`, and inlining it four times is
 * how one of those paths quietly loses it.
 *
 * PRIORITY FROM THE EVENT, not from the caller. A payment landing and a
 * marketing digest are not the same urgency, and leaving it to each call site
 * means thirty call sites each guessing. Money and anything needing a
 * decision are high; the rest is medium.
 *
 * THE ROWS ARE CAPPED. `admin_alerts` keeps 200 the way the rest of this
 * codebase treats it, and an inbox keeps 100 — an unbounded list in the key
 * store is a record that eventually fails to write at all.
 */
const HIGH_PRIORITY_EVENTS: StaffNotificationEvent[] = [
  'payment', 'work_request', 'emergency', 'estimate',
];

async function recordInAppAlert(
  event: StaffNotificationEvent,
  payload: StaffNotificationPayload,
): Promise<void> {
  const now = new Date().toISOString();

  /* The rows the payload carries, flattened into one readable line — the
     panel shows a message, not a table. */
  const detail = (payload.rows || [])
    .filter((row) => Array.isArray(row) && row.length >= 2 && String(row[1] ?? '').trim() && String(row[1]) !== '—')
    .map((row) => `${row[0]}: ${row[1]}`)
    .join(' · ');

  const alert = {
    id: `alert_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    type: event,
    title: payload.heading || payload.subject,
    message: detail || payload.note || payload.subject,
    priority: HIGH_PRIORITY_EVENTS.includes(event) ? 'high' : 'medium',
    status: 'unread',
    actionRequired: Boolean(payload.ctaPath),
    ...(payload.ctaPath ? { route: payload.ctaPath, actionLabel: payload.ctaLabel || 'Open' } : {}),
    timestamp: now,
    source: 'server',
  };

  const existing = (await kv.get('admin_alerts') as any[]) || [];
  await kv.set('admin_alerts', [alert, ...existing].slice(0, 200));

  /*
   * And into each subscriber's own inbox, which is what the bell reads.
   *
   * Resolved separately from the email recipients on purpose: somebody can be
   * subscribed to see an event in the app without wanting mail about it, and
   * `recipientsForEvent` is the email list. Falling back to it keeps today's
   * behaviour where no separate preference exists.
   */
  try {
    const inboxFor = await recipientsForEvent(event);
    for (const email of inboxFor) {
      const key = `notif_inbox:${String(email).toLowerCase()}`;
      const inbox = (await kv.get(key) as any[]) || [];
      await kv.set(key, [{
        id: `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        event,
        title: payload.subject,
        body: detail || payload.note || '',
        read: false,
        createdAt: now,
      }, ...inbox].slice(0, 100));
    }
  } catch (err: any) {
    /* The dashboard alert is already written; a failed inbox write must not
       take it down with it. */
    console.error(`[StaffNotify:${event}] inbox write failed:`, err?.message || err);
  }
}

export async function notifyStaff(
  event: StaffNotificationEvent,
  payload: StaffNotificationPayload,
): Promise<StaffNotificationResult> {
  const logId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  let recipients: string[] = [];

  try {
    if (payload.dedupeKey && await alreadyNotified(payload.dedupeKey)) {
      console.log(`[StaffNotify:${event}] Skipped duplicate for ${payload.dedupeKey}.`);
      return { sent: false, recipients: [], error: 'Duplicate notification suppressed.' };
    }

    /**
     * IN THE APP FIRST, AND WHATEVER HAPPENS TO THE EMAIL.
     *
     * Eric, 2026-11-30: "in the command center we dont have enough
     * notifications that we can see in the app once this happens".
     *
     * This function was EMAIL ONLY. It resolved recipients, posted to Resend
     * and wrote a log row — and nothing it did was visible inside the
     * application. So when a quote was accepted and a deposit paid, the one
     * screen Eric runs the company from showed nothing at all, and the two
     * ways he might have found out were both broken at once: no recipient is
     * subscribed to most events, and the sending domain has been unverified
     * since 25 November.
     *
     * So the in-app record is written BEFORE the email is attempted, and
     * outside every early return below. A notification nobody is subscribed
     * to, and a notification the mail provider refuses, must both still show
     * up in the app — those are exactly the cases where the email is no use
     * and the alert matters most.
     *
     * TWO PLACES, because the app reads two. `admin_alerts` is what the Admin
     * Alerts panel on the owner's dashboard lists; `notif_inbox:<email>` is
     * what the bell in each portal reads. Writing one and not the other is
     * how a notification exists and is still not seen.
     *
     * It cannot fail the notification. A failed alert write must not stop the
     * email that might otherwise have got through.
     */
    await recordInAppAlert(event, payload).catch((err) => {
      console.error(`[StaffNotify:${event}] in-app alert failed:`, err?.message || err);
    });

    recipients = await recipientsForEvent(event);

    if (recipients.length === 0) {
      const error = 'No recipients are subscribed to this event, so no email was sent.';
      console.log(`[StaffNotify:${event}] ${error}`);
      await kv.set(`${LOG_PREFIX}${logId}`, {
        id: logId, event, subject: payload.subject, recipients: [], status: 'skipped', error, sentAt: new Date().toISOString(),
      });
      return { sent: false, recipients: [], error };
    }

    const apiKey = Deno.env.get('RESEND_API_KEY') || '';
    if (!apiKey) {
      const error = 'RESEND_API_KEY is not set in the edge function secrets, so no email could be sent.';
      console.log(`[StaffNotify:${event}] ${error}`);
      await kv.set(`${LOG_PREFIX}${logId}`, {
        id: logId, event, subject: payload.subject, recipients, status: 'failed', error, sentAt: new Date().toISOString(),
      });
      return { sent: false, recipients, error };
    }

    const { html, text } = renderEmail(payload);
    const subject = `[${companyName()}] ${payload.subject}`;

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: `${companyName()} <${fromEmail()}>`,
        reply_to: replyToEmail(),
        to: recipients,
        subject,
        html,
        text,
      }),
    });

    const body = await response.text();
    if (!response.ok) {
      const error = `Resend rejected the notification (${response.status}): ${body}`;
      console.log(`[StaffNotify:${event}] ${error}`);
      await kv.set(`${LOG_PREFIX}${logId}`, {
        id: logId, event, subject, recipients, status: 'failed', error, sentAt: new Date().toISOString(),
      });
      return { sent: false, recipients, error };
    }

    if (payload.dedupeKey) {
      await kv.set(`${DEDUPE_PREFIX}${payload.dedupeKey}`, { key: payload.dedupeKey, at: new Date().toISOString() });
    }

    /*
     * And a text, for whoever asked to be texted about this event.
     *
     * After the email and never instead of it: the email is the record and the
     * one that carries everything, while the text is a tap on the shoulder. A
     * failure here is logged and swallowed for the same reason — a carrier
     * problem must not turn a delivered notification into a failed one.
     */
    try {
      const phones = phonesForEvent(event, await loadStaffRecipients());
      if (phones.length) {
        const text = smsBody({
          company: companyName(),
          subject: payload.subject,
          rows: payload.rows,
          keep: payload.smsRows || [],
          url: payload.ctaPath ? `${(Deno.env.get('APP_URL') || '').replace(/\/+$/, '')}${payload.ctaPath}` : undefined,
        });
        for (const phone of phones) {
          const result = await sendTextMessage(phone, text, 'transactional');
          if (!result.ok) console.log(`[StaffNotify:${event}] SMS to ${phone.slice(0, 5)}… not sent: ${result.error}`);
        }
      }
    } catch (smsError: any) {
      console.log(`[StaffNotify:${event}] SMS step failed: ${smsError?.message || smsError}`);
    }

    console.log(`[StaffNotify:${event}] Sent to ${recipients.length} recipient(s).`);
    await kv.set(`${LOG_PREFIX}${logId}`, {
      id: logId, event, subject, recipients, status: 'sent', providerResponse: body.slice(0, 500), sentAt: new Date().toISOString(),
    });
    return { sent: true, recipients };
  } catch (err: any) {
    const error = err?.message || String(err);
    console.log(`[StaffNotify:${event}] Unexpected failure: ${error}`);
    try {
      await kv.set(`${LOG_PREFIX}${logId}`, {
        id: logId, event, subject: payload.subject, recipients, status: 'failed', error, sentAt: new Date().toISOString(),
      });
    } catch { /* logging must never throw either */ }
    return { sent: false, recipients, error };
  }
}

/** Fire-and-forget wrapper for use inside request handlers that must not block. */
export function notifyStaffInBackground(event: StaffNotificationEvent, payload: StaffNotificationPayload): void {
  notifyStaff(event, payload).catch(err =>
    console.log(`[StaffNotify:${event}] Background send failed: ${err?.message || err}`));
}

/**
 * Record a send that was made somewhere else, so the delivery webhook can find it.
 *
 * WHY THIS IS EXPORTED RATHER THAN COPIED
 *
 * The owner-invite route calls Resend with its own `fetch` and, until this
 * existed, recorded nothing a webhook could match. Joshua Parson was invited
 * three times over three days and no row anywhere could say whether one of
 * those emails had arrived — see `tasks/found-not-fixed.md`.
 *
 * The matching is done BY MESSAGE ID, out of `providerResponse`
 * (`recordMatches` in `resendDelivery.ts` parses it, or falls back to a
 * substring test). So the one thing a caller must not do is throw the Resend
 * response away, which is exactly what the invite path was doing: it read the
 * body on failure and ignored it on success.
 *
 * The prefix and the row shape stay in this file because the webhook scans
 * this prefix. A second caller inventing its own shape is how the scan starts
 * missing rows that look fine in the store.
 *
 * `event` is free text here rather than a `StaffNotificationEvent`: this log
 * is a DELIVERY record, and the sends it now carries are not all staff
 * alerts. Nothing reads the field for routing — only the webhook reads these
 * rows at all, and it matches on the id.
 */
export async function recordProviderSend(input: {
  event: string;
  subject: string;
  recipients: string[];
  /** Resend's raw response body. The message id lives in here. */
  providerResponse?: string;
  /** Present instead when the send did not happen. */
  error?: string;
}): Promise<void> {
  const logId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  try {
    await kv.set(`${LOG_PREFIX}${logId}`, {
      id: logId,
      event: input.event,
      subject: input.subject,
      recipients: input.recipients,
      status: input.error ? 'failed' : 'sent',
      ...(input.error ? { error: input.error } : {}),
      ...(input.providerResponse ? { providerResponse: input.providerResponse.slice(0, 500) } : {}),
      sentAt: new Date().toISOString(),
    });
  } catch (err: any) {
    /*
     * Never the reason a send fails. The email has already gone by the time
     * this runs; losing the record of it is worse than nothing but far better
     * than turning a delivered invitation into a 500 for the admin who sent it.
     */
    console.log(`[StaffNotify] could not record a ${input.event} send: ${err?.message || err}`);
  }
}

export async function loadStaffNotificationLog(limit = 50): Promise<any[]> {
  const rows = (await kv.getByPrefix(LOG_PREFIX)) || [];
  return rows
    .filter(Boolean)
    .sort((a: any, b: any) => String(b?.sentAt || '').localeCompare(String(a?.sentAt || '')))
    .slice(0, limit);
}
