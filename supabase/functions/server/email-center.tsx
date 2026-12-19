// Email Center API Routes
// Powers the "Emails" section of the User Management Hub:
//  - Editable, reusable email templates (subject + HTML body)
//  - A log of every email that has actually been sent out
//  - A send endpoint that delivers via Resend and records the send in the log
//
// Storage (KV, no schema changes required):
//   email_template:{key}   -> { key, name, subject, html, updatedAt }
//   email_log:{timestamp}  -> { id, to, subject, html, templateKey, status, provider, error, sentAt }
import { Hono } from 'npm:hono@4.13.19';
import * as kv from './kv_store.tsx';
import { verifiedActor } from './requireStaff.ts';
import { REPLY_TO_EMAIL } from './emailIdentity.ts';
import { readDomainStatus } from './emailDomainStatus.ts';

export const emailCenterRouter = new Hono();

const TEMPLATE_PREFIX = 'email_template:';
const LOG_PREFIX = 'email_log:';

const FROM_EMAIL =
  Deno.env.get('NOTIFICATION_FROM_EMAIL') || 'noreply@theblackphoenixcompany.com';
const COMPANY_NAME = Deno.env.get('COMPANY_NAME') || 'The Black Phoenix Company';
// REPLY_TO_EMAIL is imported from `emailIdentity.ts` at the top of this file.
// It was declared here, in `index.tsx` and in `fulfillment.tsx`, three times,
// with the same fallback written out three times.
//
// NOTE the sender above does NOT yet come from there. This file falls back to
// `noreply@theblackphoenixcompany.com` where the other two fall back to
// `onboarding@resend.dev`, so they have already drifted. Unifying them changes
// which address mail comes from when the secret is unset, which is a decision
// about deliverability rather than a tidy-up, so it is left alone and written
// down instead.

// ── Default templates (seeded on first read if none exist) ─────────────────
const DEFAULT_TEMPLATES = [
  {
    key: 'welcome',
    name: 'Welcome Email',
    subject: `Welcome to ${COMPANY_NAME}!`,
    html: `<div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px">
  <h1 style="color:#ea580c">Welcome{{name}}!</h1>
  <p>Thanks for joining ${COMPANY_NAME}. We're excited to have you on board.</p>
  <p>If you have any questions, just reply to this email.</p>
  <a href="https://www.theblackphoenixcompany.com" style="display:inline-block;margin-top:16px;padding:12px 24px;background:#ea580c;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold">Visit Your Account →</a>
</div>`,
  },
  {
    key: 'portal-invite',
    name: 'Portal Invitation',
    subject: `You're invited to your ${COMPANY_NAME} portal`,
    html: `<div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px">
  <h1 style="color:#ea580c">You've been invited</h1>
  <p>Hi{{name}}, you now have access to your ${COMPANY_NAME} portal.</p>
  <p>Click below to set your password and sign in.</p>
  <a href="{{link}}" style="display:inline-block;margin-top:16px;padding:12px 24px;background:#ea580c;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold">Accept Invitation →</a>
</div>`,
  },
  {
    key: 'work-request-ack',
    name: 'Work Request Received',
    subject: `We received your request — ${COMPANY_NAME}`,
    html: `<div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px">
  <h1 style="color:#ea580c">Thanks{{name}}!</h1>
  <p>We received your service request and a member of our team will reach out shortly.</p>
  <p>{{details}}</p>
</div>`,
  },
];

async function ensureSeeded() {
  const existing = (await kv.getByPrefix(TEMPLATE_PREFIX)) || [];
  if (existing.length > 0) return existing;
  const now = new Date().toISOString();
  const seeded = DEFAULT_TEMPLATES.map((t) => ({ ...t, updatedAt: now }));
  await kv.mset(seeded.map((t) => ({ key: `${TEMPLATE_PREFIX}${t.key}`, value: t })));
  return seeded;
}

// Shared helper so other routers can record sends in the same log.
export async function logSentEmail(entry: {
  to: string | string[];
  subject: string;
  html?: string;
  templateKey?: string;
  status?: 'sent' | 'failed';
  provider?: string;
  error?: string;
  /** The staff account that asked for it. Null for mail the platform sends itself. */
  sentBy?: string;
  /**
   * Resend's raw response body, which is where the message id is.
   *
   * The delivery webhook matches an event to a send BY that id — `recordMatches`
   * in `resendDelivery.ts` reads exactly this field — so a row without it can
   * never be told apart from one that bounced. The invite path learned this on
   * 2026-12-02 after three invitations to one person produced three rows saying
   * `sent` and no way to tell whether any arrived; this is the same fix in the
   * other sender.
   */
  providerResponse?: string;
}) {
  const sentAt = new Date().toISOString();
  const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const record = {
    id,
    to: Array.isArray(entry.to) ? entry.to.join(', ') : entry.to,
    subject: entry.subject,
    html: entry.html || '',
    templateKey: entry.templateKey || null,
    status: entry.status || 'sent',
    provider: entry.provider || 'resend',
    error: entry.error || null,
    /* Trimmed to the same 500 as `staff_notification_log`, which is plenty for
       `{"id":"..."}` and keeps one enormous provider error from being the
       reason a prefix scan times out. */
    providerResponse: entry.providerResponse ? String(entry.providerResponse).slice(0, 500) : null,
    /*
     * WHO ASKED. The log recorded the recipient and nothing about the sender,
     * so a message sent through the open /send route left no trace of who
     * sent it. Now that the route is staff-only this is the audit half of the
     * same fix: a company email can be traced to a person.
     */
    sentBy: entry.sentBy || null,
    sentAt,
  };
  // Key sorts chronologically; newest read/sorted client-side.
  await kv.set(`${LOG_PREFIX}${sentAt}_${id}`, record);
  return record;
}

// ── Templates ──────────────────────────────────────────────────────────────
emailCenterRouter.get('/templates', async (c) => {
  try {
    const templates = await ensureSeeded();
    templates.sort((a: any, b: any) => (a.name || '').localeCompare(b.name || ''));
    return c.json({ templates });
  } catch (error) {
    console.error('[EmailCenter] Failed to list templates:', error);
    return c.json({ error: `Failed to list templates: ${error}` }, 500);
  }
});

emailCenterRouter.put('/templates/:key', async (c) => {
  try {
    /*
     * Staff only, and this is the worst of the write routes to have left open.
     * These templates are the subject and raw HTML of mail the platform then
     * sends to customers under its own name and from its own domain — so an
     * open write here is a way to make us send whatever somebody wants, to
     * our own list, with our reputation behind it.
     */
    const who = await verifiedActor(c);
    if (!who?.staff) {
      return c.json({ error: 'Company access is required for this.' }, 403);
    }

    const key = c.req.param('key');
    const body = await c.req.json();
    const { name, subject, html } = body || {};
    if (!subject || !html) {
      return c.json({ error: 'subject and html are required' }, 400);
    }
    const record = {
      key,
      name: name || key,
      subject,
      html,
      updatedAt: new Date().toISOString(),
    };
    await kv.set(`${TEMPLATE_PREFIX}${key}`, record);
    return c.json({ template: record });
  } catch (error) {
    console.error('[EmailCenter] Failed to save template:', error);
    return c.json({ error: `Failed to save template: ${error}` }, 500);
  }
});

emailCenterRouter.delete('/templates/:key', async (c) => {
  try {
    /*
     * Staff only. Deleting a transactional template does not fail loudly — the
     * mail that depended on it simply stops going out.
     */
    const who = await verifiedActor(c);
    if (!who?.staff) {
      return c.json({ error: 'Company access is required for this.' }, 403);
    }

    const key = c.req.param('key');
    await kv.del(`${TEMPLATE_PREFIX}${key}`);
    return c.json({ success: true });
  } catch (error) {
    console.error('[EmailCenter] Failed to delete template:', error);
    return c.json({ error: `Failed to delete template: ${error}` }, 500);
  }
});

// ── Sent log ─────────────────────────────────────────────────────────────
emailCenterRouter.get('/log', async (c) => {
  try {
    const logs = (await kv.getByPrefix(LOG_PREFIX)) || [];
    logs.sort((a: any, b: any) => (b.sentAt || '').localeCompare(a.sentAt || ''));
    return c.json({ emails: logs.slice(0, 200) });
  } catch (error) {
    console.error('[EmailCenter] Failed to list sent log:', error);
    return c.json({ error: `Failed to list sent emails: ${error}` }, 500);
  }
});

/**
 * GET /email-center/domain-status — can this platform send email at all?
 *
 * Eric, 2026-11-29: "yes add the check".
 *
 * Email stopped working on 25 November and was found on 29 November, in a
 * log. Resend had stopped treating `send.theblackphoenixcompany.com` as
 * verified and answered 403 to every send; the DNS it asks for was live and
 * correct the whole time. Five attempts to email one customer his estimate
 * all failed, and nothing in this application would have said why.
 *
 * So this asks the provider directly and reports it where a person can see
 * it. `readDomainStatus` holds the reading of the answer and is tested; this
 * route is the part that needs the key and the network.
 *
 * STAFF ONLY. It names the sending domain and the provider's view of it —
 * not a secret, but not a stranger's business either, and a probe that
 * reported our mail was down would be useful to somebody forging it.
 *
 * CACHED FOR A MINUTE. The quote editor asks on every open, and Resend's
 * rate limit is not something to spend on a status line. A minute is short
 * enough that re-running Verify in the dashboard shows up while you are still
 * looking at the screen.
 *
 * A FAILURE TO CHECK IS `unknown`, NEVER `verified` AND NEVER `broken` — see
 * the note in `emailDomainStatus.ts`. A check that cries wolf on a blip is
 * one people learn to ignore, which is how a four-day outage happens twice.
 */
/**
 * Exported so other screens can READ the verdict without re-checking it.
 *
 * `GET /attention` on the unified dashboard does exactly that. Re-reading the
 * environment to answer the same question is the trap the note in the route
 * below describes: a check that resolves a different sender from the one
 * `sendCompanyEmail` actually uses is a check that lies, and worse than none.
 */
export const DOMAIN_STATUS_KEY = 'email_domain_status:cache';
const DOMAIN_STATUS_TTL_MS = 60_000;

emailCenterRouter.get('/domain-status', async (c) => {
  try {
    const who = await verifiedActor(c);
    if (!who?.staff) {
      return c.json({ error: 'Company access is required for this.' }, 403);
    }

    /*
     * THE MODULE'S OWN SENDER, not a fresh read of the environment.
     *
     * `FROM_EMAIL` above resolves `NOTIFICATION_FROM_EMAIL` with its own
     * fallback, and the note beside it records that this file and the other
     * two senders have already drifted on that fallback. A check that read
     * the environment again could therefore report on a different domain than
     * `sendCompanyEmail` actually sends from — which is a check that lies, and
     * worse than none. Same constant, same answer.
     */
    const from = FROM_EMAIL;
    const fresh = String(c.req.query('fresh') || '') === '1';

    if (!fresh) {
      const cached = await kv.get(DOMAIN_STATUS_KEY) as any;
      if (cached?.at && Date.now() - Date.parse(cached.at) < DOMAIN_STATUS_TTL_MS && cached.verdict) {
        return c.json({ success: true, ...cached.verdict, checkedAt: cached.at, cached: true });
      }
    }

    const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') || '';
    if (!RESEND_API_KEY) {
      const verdict = readDomainStatus(null, from, 'RESEND_API_KEY is not configured on the server.');
      return c.json({ success: true, ...verdict, checkedAt: new Date().toISOString() });
    }

    let body: unknown = null;
    let fetchError: string | null = null;
    try {
      const res = await fetch('https://api.resend.com/domains', {
        headers: { Authorization: `Bearer ${RESEND_API_KEY}` },
      });
      if (res.ok) {
        body = await res.json().catch(() => null);
      } else {
        /* The provider's own words, trimmed — and never the key, which is the
           one thing a status line must not echo back. */
        fetchError = `The mail provider answered ${res.status}.`;
      }
    } catch (err: any) {
      fetchError = `Could not reach the mail provider: ${String(err?.message || err).slice(0, 120)}`;
    }

    const verdict = readDomainStatus(body, from, fetchError);
    const at = new Date().toISOString();
    /* Cached even when unknown, so a provider outage does not turn one status
       line into a request per page view. */
    await kv.set(DOMAIN_STATUS_KEY, { at, verdict }).catch(() => {});

    if (!verdict.canSend) {
      console.error(`[EmailCenter] SENDING DOMAIN NOT USABLE: ${verdict.summary}`);
    }
    return c.json({ success: true, ...verdict, checkedAt: at });
  } catch (error) {
    console.error('[EmailCenter] domain status failed:', error);
    return c.json({ error: `Could not check the sending domain: ${error}` }, 500);
  }
});

/**
 * SENDING, AS A FUNCTION RATHER THAN A ROUTE.
 *
 * This was the body of `POST /send` and nothing else could reach it. The
 * assistant now proposes customer emails, and the alternative to exporting
 * this was a second copy of the Resend call — which would also have been a
 * second place to remember the sent log, so half the company's email would
 * have stopped appearing in the one screen that claims to show all of it.
 *
 * It returns rather than throws, because both callers want to RECORD a
 * failure: the route turns it into a 502, the action turns it into a failed
 * row in the approval queue, and in both cases the attempt is already in the
 * log before anybody is told.
 */
export async function sendCompanyEmail(input: {
  to: string | string[];
  subject: string;
  html: string;
  templateKey?: string;
  attachments?: { filename: string; content: string }[];
  /** The staff account that asked. Absent for mail the platform sends itself. */
  sentBy?: string;
}): Promise<{ ok: boolean; logEntry?: any; error?: string }> {
  const recipients = Array.isArray(input.to) ? input.to : [input.to];
  const { subject, html, templateKey, sentBy } = input;

  /*
   * Resend requires PURE base64 for attachment content. Any
   * "data:...;base64," prefix is stripped defensively, because a delivered
   * PDF with the prefix still on it is one the recipient cannot open.
   */
  const stripDataUri = (content: string): string => {
    const marker = 'base64,';
    const idx = content.indexOf(marker);
    return idx >= 0 ? content.slice(idx + marker.length) : content;
  };
  const normalizedAttachments = Array.isArray(input.attachments)
    ? input.attachments
      .filter((a: any) => a && a.filename && a.content)
      .map((a: any) => ({ filename: String(a.filename), content: stripDataUri(String(a.content)) }))
    : undefined;

  const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') || '';
  if (!RESEND_API_KEY) {
    // No provider configured — still record the attempt so it is visible.
    const rec = await logSentEmail({
      to: recipients, subject, html, templateKey,
      status: 'failed',
      error: 'RESEND_API_KEY is not configured on the server.',
    });
    return { ok: false, logEntry: rec, error: 'Email provider not configured (RESEND_API_KEY missing).' };
  }

  let status: 'sent' | 'failed' = 'sent';
  let errorMsg: string | undefined;
  /* Read on BOTH paths. The success body carries the message id, and reading it
     only on failure is what made these rows unmatchable. */
  let providerBody = '';
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `${COMPANY_NAME} <${FROM_EMAIL}>`,
        reply_to: REPLY_TO_EMAIL,
        to: recipients,
        subject,
        html,
        ...(normalizedAttachments && normalizedAttachments.length
          ? { attachments: normalizedAttachments }
          : {}),
      }),
    });
    providerBody = await res.text().catch(() => '');
    if (!res.ok) {
      status = 'failed';
      errorMsg = `Resend responded ${res.status}: ${providerBody}`;
      console.error('[EmailCenter] Resend error:', errorMsg);
    }
  } catch (e) {
    status = 'failed';
    errorMsg = `Resend request failed: ${e}`;
    console.error('[EmailCenter] Resend exception:', errorMsg);
  }

  const logEntry = await logSentEmail({
    to: recipients, subject, html, templateKey, status, error: errorMsg, sentBy,
    providerResponse: providerBody || undefined,
  });

  return status === 'sent' ? { ok: true, logEntry } : { ok: false, logEntry, error: errorMsg };
}

// ── Send + record ────────────────────────────────────────────────────────
/**
 * STAFF ONLY, AND THIS IS THE ONE THAT ACTUALLY SENDS.
 *
 * The template route above already says why a write here matters: "an open
 * write here is a way to make us send whatever somebody wants, to our own
 * list, with our reputation behind it." That is about STORING subject and
 * HTML. This route stores nothing and sends immediately.
 *
 * It had no authorisation of any kind. The auth wall defaults an unlisted
 * route to "signed in", which every portal customer, vendor, subcontractor and
 * advertiser is — so any of them could post a recipient, a subject, arbitrary
 * HTML and a base64 ATTACHMENT, and this would send it from
 * `Black Phoenix <FROM_EMAIL>` with the company reply-to on it. That is an
 * open relay wearing a verified sending domain: phishing that passes SPF and
 * DKIM because it genuinely is us, and a sending reputation that is gone the
 * first time somebody uses it.
 *
 * Found while fixing why an emailed quote still read as a draft, so it is
 * worth being plain that this is a real hole and not a tidy-up: nothing
 * stopped it, and nothing recorded who sent what beyond the recipient.
 *
 * Every caller is already staff — the quote editor, the invoice preview and
 * the store content studio — so nothing legitimate loses access. A customer
 * who needs mail gets it through a route that decides the recipient itself,
 * which is the rule the rest of this codebase follows: the browser names WHAT
 * to send, never WHO to send it to and never from whom.
 */
emailCenterRouter.post('/send', async (c) => {
  try {
    const who = await verifiedActor(c);
    if (!who?.staff) {
      return c.json({ error: 'Company access is required for this.' }, 403);
    }

    const body = await c.req.json();
    const { to, subject, html, templateKey, attachments } = body || {};
    if (!to || !subject || !html) {
      return c.json({ error: 'to, subject, and html are required' }, 400);
    }

    const result = await sendCompanyEmail({ to, subject, html, templateKey, attachments, sentBy: who.email });
    if (!result.ok) return c.json({ error: result.error, logEntry: result.logEntry }, 502);
    return c.json({ success: true, logEntry: result.logEntry });
  } catch (error) {
    console.error('[EmailCenter] Send failed:', error);
    return c.json({ error: `Failed to send email: ${error}` }, 500);
  }
});
