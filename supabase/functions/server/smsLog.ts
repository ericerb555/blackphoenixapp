/**
 * WHAT WE TEXTED, AND WHAT WE DID NOT.
 *
 * `tasks/found-not-fixed.md`, found 2026-12-01: **there is no `sms_log`.** Email
 * has one — `email_log:` — and the standing rule in this codebase is to read it
 * before trusting a "sent". A text either returned `{ ok: true, id }` to
 * whatever called it, or wrote one `console.log` line that ages out of the edge
 * logs within days. So nothing could answer "did Michael get the text about his
 * draw?", and on the day A2P 10DLC clears, nothing would show that sends had
 * STARTED working — the only way to find out would be to send one and watch a
 * phone.
 *
 * THE RECORD IS WRITTEN AT THE ONE DOOR. `sendTextMessage` is the only way a
 * text leaves this platform (`sendSms.ts` exists for exactly that reason), so
 * one write there covers every caller. Nothing else should write one of these.
 *
 * A REFUSAL IS A RECORD TOO, and it is the one that answers a complaint: "we
 * did not text them because they asked us not to" is only provable if it was
 * written down. `blocked` is therefore a status beside `sent` and `failed`,
 * not an absence.
 *
 * WHAT IS KEPT, AND WHY THE NUMBER IS NOT MASKED
 *
 * The whole number and the whole message. Masking the recipient would make the
 * log unable to answer the only question anybody asks of it — did THIS person
 * get it — and the message is our own outbound text, not something a customer
 * told us in confidence. That makes these rows customer records, so the route
 * that reads them is administrator-only, the same bar as every other surface
 * carrying a customer's contact details.
 *
 * This module is PURE so it can be argued about in a test: `sendSms.ts` is the
 * glue that owns the key-value store, exactly as `smsConsent.ts` holds the
 * rules that `smsConsentStore.ts` executes.
 */

/** Every text this platform has tried to send, newest sorted last by key. */
export const SMS_LOG_PREFIX = "sms_log:";

export type SmsLogStatus = "sent" | "failed" | "blocked";

export interface SmsLogRecord {
  id: string;
  /** The number as it was dialled, in full — see the note above. */
  to: string;
  /** The message as it went out, or would have. */
  text: string;
  /** `transactional`, `authentication`, `marketing`… — what `maySendTo` judged. */
  category: string;
  status: SmsLogStatus;
  /** Bird's own message id, when it accepted one. */
  providerId: string | null;
  /** Why it failed, or why it was refused. */
  error: string | null;
  /** Which part of the platform asked. Free text, for finding things later. */
  source: string | null;
  sentAt: string;
}

export interface SmsLogInput {
  to: unknown;
  text: unknown;
  category: unknown;
  status: SmsLogStatus;
  providerId?: unknown;
  error?: unknown;
  source?: unknown;
  /** Injectable so a test is not at the mercy of the clock. */
  now?: Date;
}

const text = (v: unknown, max: number): string =>
  v == null ? "" : String(v).trim().slice(0, max);

/**
 * One row, shaped.
 *
 * A message is capped at 2,000 characters — four times the longest text this
 * platform sends — because a log is not a place to discover that something
 * tried to send a novel, and an unbounded write is how one row becomes the
 * reason a store read times out.
 */
export function buildSmsLogRecord(input: SmsLogInput): SmsLogRecord {
  const at = input.now ?? new Date();
  const sentAt = at.toISOString();
  return {
    id: `${at.getTime()}_${Math.random().toString(36).slice(2, 8)}`,
    to: text(input.to, 32),
    text: text(input.text, 2000),
    category: text(input.category, 40) || "transactional",
    status: input.status,
    providerId: text(input.providerId, 120) || null,
    error: text(input.error, 400) || null,
    source: text(input.source, 80) || null,
    sentAt,
  };
}

/**
 * The key, which sorts chronologically.
 *
 * Same shape as `email_log:{timestamp}_{id}`, for the same reason: a prefix
 * read comes back in order and the newest rows are the tail, so a reader does
 * not have to load the lot to find today's.
 */
export function smsLogKey(record: Pick<SmsLogRecord, "sentAt" | "id">): string {
  return `${SMS_LOG_PREFIX}${record.sentAt}_${record.id}`;
}
