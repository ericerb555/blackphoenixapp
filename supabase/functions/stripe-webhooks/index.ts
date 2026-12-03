/**
 * Stripe webhook receiver — a separate edge function, deliberately.
 *
 * The main API function runs with verify_jwt = true, so every request needs a
 * Supabase JWT. Stripe cannot send one: webhooks carry no Authorization header,
 * and the ?apikey= query form does not satisfy the gateway either. A webhook
 * route inside that function is therefore unreachable by Stripe — it answers
 * correctly when called by hand and never fires in production, which is the
 * worst kind of broken because nothing errors.
 *
 * This function runs with verify_jwt = false and authenticates the only way a
 * webhook can: by verifying Stripe's own signature. An unsigned or wrongly
 * signed request is rejected before anything is read.
 *
 * Two businesses settle into two Stripe accounts, so there are two signing
 * secrets and either may verify a delivery:
 *   STRIPE_WEBHOOK_SECRET_SERVICES  — Black Phoenix Builds (plans, invoices)
 *   STRIPE_WEBHOOK_SECRET_STORE     — TBPCO (dropshipping, digital products)
 *   STRIPE_WEBHOOK_SECRET           — legacy single-account fallback
 */
import { createClient } from 'npm:@supabase/supabase-js@2.39.7';
import Stripe from 'npm:stripe@17';
import {
  type CheckoutExpectation,
  type GateResult,
  type PurchaseKind,
  expectationKey,
  heldPaymentKey,
  verifyRenewalPrices,
  verifySessionPayment,
} from '../server/checkoutExpectation.ts';
/* The one definition of what marks a checkout as a junk booking deposit.
   Imported rather than retyped: this file and the route it forwards to have to
   agree on the key, and two string literals in two functions is how they stop
   agreeing. */
import { JUNK_DEPOSIT_METADATA_KEY } from '../server/junkDeposit.ts';

const KV_TABLE = 'kv_store_57095a78';

const db = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);

async function kvGet(key: string): Promise<any> {
  const { data } = await db.from(KV_TABLE).select('value').eq('key', key).maybeSingle();
  if (!data?.value) return null;
  return typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
}

async function kvSet(key: string, value: any) {
  await db.from(KV_TABLE).upsert({ key, value }, { onConflict: 'key' });
}

/**
 * May this paid session provision what it says it bought?
 *
 * The decision is in `_shared/checkoutExpectation.ts` and tested there. This
 * reads the expectation the server wrote when it opened the session, and on a
 * refusal parks the payment where a person can find it.
 *
 * THE REFUSAL IS RECORDED, NOT ONLY LOGGED.
 *
 * A refused payment is money that arrived for something we did not hand over.
 * Edge function logs roll off; a kv record does not, and it is what a refund or
 * a manual grant will be decided from.
 */
async function gateSession(
  object: any,
  want: { kind: PurchaseKind; subject?: string },
): Promise<GateResult> {
  const sessionId = String(object?.id || '');
  const expectation = sessionId
    ? ((await kvGet(expectationKey(sessionId))) as CheckoutExpectation | null)
    : null;
  const verdict = verifySessionPayment(object, expectation, want);

  if (!verdict.ok) {
    console.log(
      `[stripe-webhooks/gate] REFUSED ${want.kind}${want.subject ? ' ' + want.subject : ''} on `
      + `session ${sessionId || '(none)'}: ${verdict.code} — ${verdict.reason}`,
    );
    if (sessionId) {
      const existing = await kvGet(heldPaymentKey(sessionId));
      await kvSet(heldPaymentKey(sessionId), {
        ...(existing || {}),
        sessionId,
        kind: want.kind,
        subject: want.subject || null,
        code: verdict.code,
        reason: verdict.reason,
        checked: verdict.checked,
        paidCents: verdict.paidCents ?? null,
        expectedCents: verdict.expectedCents ?? null,
        // What Stripe said, so the review does not need the dashboard open.
        stripe: {
          paymentStatus: String(object?.payment_status || ''),
          amountSubtotal: object?.amount_subtotal ?? null,
          amountTotal: object?.amount_total ?? null,
          currency: String(object?.currency || ''),
          customerEmail: object?.customer_email || object?.customer_details?.email || null,
          paymentIntent: object?.payment_intent || null,
          subscription: object?.subscription || null,
          livemode: object?.livemode !== false,
        },
        resolved: existing?.resolved ?? false,
        firstSeenAt: existing?.firstSeenAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
  }

  return verdict;
}

async function kvByPrefix(prefix: string): Promise<any[]> {
  const { data } = await db.from(KV_TABLE).select('value').like('key', `${prefix}%`);
  return (data || []).map((r: any) => (typeof r.value === 'string' ? JSON.parse(r.value) : r.value));
}

/**
 * Verify with STRIPE'S OWN VERIFIER, and take the event back from the thing
 * that verified it.
 *
 * WHAT THIS REPLACED, AND THE BUG THAT MADE IT WORTH REPLACING
 *
 * There was a hand-rolled HMAC check here. It was careful — raw bytes, a
 * five-minute window, a constant-time compare — and it had one flaw that only
 * bites at the worst possible moment:
 *
 *     const parts = Object.fromEntries(header.split(',').map(...))
 *
 * The `stripe-signature` header may carry MORE THAN ONE `v1=` signature.
 * Stripe sends several while a signing secret is being rotated, so that both
 * the old and the new secret verify during the changeover. `Object.fromEntries`
 * keeps only the LAST value for a repeated key — so if the signature matching
 * our secret was not the last in the header, verification failed and a
 * legitimate event was rejected with a 400. Stripe would retry, fail again and
 * eventually give up, and the outage would land in the middle of a secret
 * rotation, which is exactly when nobody wants to be debugging this.
 *
 * Measured on 2026-11-15 against the real SDK: a header carrying our signature
 * first and another account's last verifies correctly through
 * `constructEventAsync`, and the old parser kept the other account's.
 *
 * IT ALSO PARSES, WHICH CLOSES A SMALLER GAP
 *
 * The old flow verified the raw string and then separately ran `JSON.parse` on
 * it. Two passes over the same bytes is one chance for them to diverge. The
 * event now comes back FROM the verifier, so what gets processed is exactly
 * what was validated, and an unparseable body fails verification rather than
 * passing it and failing later.
 *
 * WHY THE API KEY HERE IS A PLACEHOLDER
 *
 * Verification is local HMAC and makes no API call, so no key is needed for
 * it. A real one would be actively misleading: two separate Stripe accounts
 * deliver to this endpoint, so no single secret key belongs to all of it. One
 * instance verifies both because the signing secret is passed per call.
 */

const stripeVerifier = new Stripe('sk_signature_verification_only', {
  apiVersion: '2024-12-18.acacia',
  httpClient: Stripe.createFetchHttpClient(),
});

/**
 * Deno has no synchronous HMAC, so the async verifier and the SubtleCrypto
 * provider are both required. The sync `constructEvent` throws here.
 */
const cryptoProvider = Stripe.createSubtleCryptoProvider();

/** The same five minutes the hand-rolled check allowed, and Stripe's default. */
const TOLERANCE_SECONDS = 300;

/**
 * The verified event, or the reason this secret was not the one.
 *
 * Returns rather than throws because the caller tries each configured secret in
 * turn — a mismatch is the expected answer for the wrong account, not an error.
 * A genuinely malformed or forged delivery fails every secret and is rejected.
 */
async function verifiedEvent(
  raw: string,
  header: string,
  secret: string,
): Promise<{ event: any } | { error: string }> {
  try {
    const event = await stripeVerifier.webhooks.constructEventAsync(
      raw,
      header,
      secret,
      TOLERANCE_SECONDS,
      cryptoProvider,
    );
    return { event };
  } catch (err: any) {
    return { error: String(err?.message || err).slice(0, 200) };
  }
}

/**
 * Where the request says it came from, and how much of that to believe.
 *
 * MEASURED BEFORE BEING TRUSTED, WHICH IS THE WHOLE POINT OF THIS HELPER
 *
 * An IP allowlist is only as good as the IP it reads. This function sits behind
 * Supabase's infrastructure, so there is no socket address to read — the
 * client address arrives in a forwarded header, and a forwarded header is a
 * claim made by whoever sent it unless the platform ahead of us rewrites it.
 *
 * `x-forwarded-for` is a chain, appended to left-to-right: the ORIGINAL client
 * is first and each proxy adds itself. So the FIRST entry is the one an
 * attacker controls — they simply send the header themselves — and the LAST
 * entry is the hop nearest us, which we may be able to trust. Reading the
 * first entry is the classic way an IP allowlist becomes decorative.
 *
 * This returns the whole chain rather than a guess, so the allowlist below can
 * be built on something measured and the log can show what was actually seen
 * when a delivery is wrongly rejected.
 */
function forwardingChain(req: Request): string[] {
  const xff = req.headers.get('x-forwarded-for') || '';
  return xff.split(',').map((p) => p.trim()).filter(Boolean);
}

/** Every header that claims to carry a client address, for diagnosis. */
function addressHeaders(req: Request): Record<string, string> {
  const names = [
    'x-forwarded-for',
    'x-real-ip',
    'cf-connecting-ip',
    'true-client-ip',
    'x-client-info',
    'fly-client-ip',
  ];
  const out: Record<string, string> = {};
  for (const name of names) {
    const value = req.headers.get(name);
    if (value) out[name] = value;
  }
  return out;
}

/**
 * Stripe's own published webhook addresses, and whether this delivery came
 * from one.
 *
 * WHICH HEADER, AND WHY THAT ONE — MEASURED, NOT ASSUMED
 *
 * Probed from a known address on 2026-11-15:
 *
 *   x-forwarded-for   "70.109.187.2,70.109.187.2, 13.248.108.72"
 *   cf-connecting-ip  "70.109.187.2"          <- exactly the real caller
 *
 * A request that tried to SET `x-forwarded-for` was logged without the forged
 * value — the platform overwrites what the client claims. And a request that
 * tried to set `cf-connecting-ip` never reached the function at all: the edge
 * answered 403 on its own. So `cf-connecting-ip` is written by Cloudflare,
 * cannot be overridden by the caller, and is the address to trust. The first
 * entry of `x-forwarded-for` is the same value and is used only as a fallback.
 *
 * Had the probe come back the other way — the forged value arriving intact —
 * this whole control would have been decorative, and the honest thing would
 * have been to say so rather than ship it.
 *
 * THE LIST IS FETCHED, CACHED, AND NEVER THE ONLY GUARD
 *
 * Stripe publishes the addresses and says plainly that they change, which is
 * why they are fetched rather than pasted into this file, cached for a day so
 * a request never waits on stripe.com, and why the signature remains the
 * authoritative check. Pasting fifteen addresses into source is signing up to
 * an outage on the day Stripe adds a sixteenth.
 *
 * FAILS OPEN WHEN THE LIST IS UNAVAILABLE, AND THAT IS DELIBERATE
 *
 * If the list cannot be fetched and nothing is cached, the delivery is allowed
 * through and the fact is logged loudly. The signature still has to verify, so
 * nothing unsigned gets in either way — and the alternative is dropping real
 * payment events because stripe.com was briefly unreachable. An IP allowlist
 * is a second lock on the door, not the door.
 *
 * OPT-IN, for the same reason the path secret is: switching it on by default
 * could silently drop live events. Set STRIPE_WEBHOOK_IP_ALLOWLIST=on.
 */
const STRIPE_IPS_URL = 'https://stripe.com/files/ips/ips_webhooks.json';
const IP_CACHE_KEY = 'stripe_webhook_ips';
const IP_CACHE_MS = 24 * 60 * 60 * 1000;

/** The caller's address, from the header that cannot be forged. */
function callerIp(req: Request): string {
  const cf = (req.headers.get('cf-connecting-ip') || '').trim();
  if (cf) return cf;
  // Fallback only. Measured to hold the same value, and the platform rewrites
  // whatever the caller put there.
  return forwardingChain(req)[0] || '';
}

async function stripeWebhookIps(): Promise<{ ips: string[]; source: 'fresh' | 'cached' | 'none' }> {
  const cached = await kvGet(IP_CACHE_KEY).catch(() => null);
  const fresh = cached?.fetchedAt
    && Date.now() - Date.parse(cached.fetchedAt) < IP_CACHE_MS
    && Array.isArray(cached.ips)
    && cached.ips.length > 0;
  if (fresh) return { ips: cached.ips, source: 'cached' };

  try {
    const res = await fetch(STRIPE_IPS_URL, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`stripe.com answered ${res.status}`);
    const body = await res.json();
    const ips = Array.isArray(body?.WEBHOOKS) ? body.WEBHOOKS.map(String) : [];
    if (!ips.length) throw new Error('the published list was empty');
    await kvSet(IP_CACHE_KEY, { ips, fetchedAt: new Date().toISOString() });
    return { ips, source: 'fresh' };
  } catch (err: any) {
    console.log(`[stripe-webhooks] could not refresh Stripe's IP list: ${err?.message || err}`);
    // A stale cache is far better than no list. Only a cold cache gives up.
    if (Array.isArray(cached?.ips) && cached.ips.length) {
      return { ips: cached.ips, source: 'cached' };
    }
    return { ips: [], source: 'none' };
  }
}

/**
 * Processing each event once, and only once.
 *
 * WHY A VERIFIED SIGNATURE IS NOT ENOUGH ON ITS OWN
 *
 * Stripe delivers at least once, not exactly once. The same event legitimately
 * arrives twice when a delivery times out, when a handler returns 500 and the
 * retry succeeds, or when somebody clicks resend in the dashboard. And a
 * captured delivery can be replayed verbatim inside the five-minute tolerance
 * window — the signature is still perfectly valid, because it IS Stripe's
 * signature. Verification proves the event came from Stripe; it says nothing
 * about whether we already acted on it.
 *
 * Acting twice is not harmless here. These handlers mark invoices paid, grant
 * plan access, create store orders and file chargebacks.
 *
 * THE CLAIM IS AN INSERT, NOT A READ-THEN-WRITE
 *
 * `key` is unique, so an INSERT either succeeds — we are the first and only
 * processor of this event — or fails with a unique violation, which is a
 * definite "somebody already has this". A check-then-set would leave a window
 * between the two in which a concurrent redelivery passes the same check, and
 * two deliveries arriving together is exactly the case this exists for.
 *
 * A FAILED HANDLER RELEASES ITS CLAIM
 *
 * This is the part that matters most. If handling throws, the claim is
 * deleted before the 500 goes back, so Stripe's retry is processed rather than
 * dismissed as a duplicate. Without that, one transient database blip would
 * turn a real payment into an event that is permanently "already handled" and
 * silently never applied — strictly worse than the double-processing this
 * guards against.
 */
/**
 * WHY A REJECTED DELIVERY HAS TO LEAVE A TRACE
 *
 * Eric, 2026-11-30, after a $17,000 deposit was taken and recorded nowhere:
 * *"i have the webhook set and the endpoints"*.
 *
 * He did. Something still refused 21 hours of deliveries, and from inside this
 * system that was INDISTINGUISHABLE FROM NOBODY PAYING. `stripe_event:` is only
 * written once a signature verifies, so a wrong secret, a wrong URL and a thin
 * event destination all leave the same evidence: none. The only record was a
 * `console.log` in a function nobody can read from a phone.
 *
 * So each refusal now writes one bounded row, and the next failed delivery
 * answers the question from our own data:
 *
 *   'path'       Stripe is posting to a URL that does not carry the path
 *                secret. `hadTrailingSegment` separates "wrong value" from
 *                "bare URL, secret added afterwards".
 *   'signature'  it reached the verifier and no configured secret matched.
 *                `unverifiedType` is the tell: `checkout.session.completed`
 *                here means the endpoint's secret is not the one in
 *                STRIPE_WEBHOOK_SECRET_SERVICES, while a `v1.*` type means a
 *                THIN event destination, which this function does not speak —
 *                every type it handles is a snapshot event.
 *   'ip'         the allowlist refused the address.
 *
 * WHAT IT DELIBERATELY DOES NOT STORE: no secret, no signature, and not the
 * path segment that was supplied — a near-miss of a secret is still a secret.
 * The body is parsed for an id and a type only, bounded, and labelled
 * unverified, because at this point nothing about the request has been proved.
 *
 * ONLY FOR REQUESTS CARRYING A STRIPE SIGNATURE HEADER. This runs before any
 * authentication, so whatever it writes is writable by a stranger who knows the
 * URL. Stripe always sends that header; somebody poking at the endpoint does
 * not, and a probe that cannot write cannot fill the row.
 */
const REJECT_KEY = 'stripe_webhook_rejects';
const REJECTS_KEPT = 25;

async function recordWebhookRejection(
  req: Request,
  raw: string,
  reason: 'path' | 'signature' | 'ip',
  detail: Record<string, unknown> = {},
): Promise<void> {
  try {
    if (!req.headers.get('stripe-signature')) return;

    let unverifiedId: string | null = null;
    let unverifiedType: string | null = null;
    try {
      const parsed = JSON.parse(raw || '{}');
      unverifiedId = String(parsed?.id || '').slice(0, 64) || null;
      unverifiedType = String(parsed?.type || '').slice(0, 64) || null;
    } catch {
      /* Not JSON at all, which is itself worth seeing. Both stay null. */
    }

    const signature = String(req.headers.get('stripe-signature') || '');
    const row = {
      at: new Date().toISOString(),
      reason,
      unverifiedId,
      unverifiedType,
      /* The t= from the signature header: a timestamp, not a secret. */
      signedAt: (signature.match(/t=(\d+)/) || [])[1] || null,
      seenFrom: addressHeaders(req),
      ...detail,
    };

    const existing = (await kvGet(REJECT_KEY).catch(() => null)) as any;
    const rows = Array.isArray(existing?.rows) ? existing.rows : [];
    await kvSet(REJECT_KEY, { rows: [row, ...rows].slice(0, REJECTS_KEPT), updatedAt: row.at });
  } catch (err) {
    /* A diagnostic that fails must not change the answer to the delivery. */
    console.log(`[stripe-webhooks] could not record the rejection: ${err}`);
  }
}

const EVENT_KEY = (id: string) => `stripe_event:${id}`;

type ClaimResult = 'claimed' | 'duplicate' | 'unavailable';

async function claimEvent(event: any, verifiedBy: string | null): Promise<ClaimResult> {
  const id = String(event?.id || '').trim();
  // No id means we cannot dedupe it. Stripe always sends one; a body without
  // one did not come from Stripe, and it has already failed verification.
  if (!id) return 'unavailable';

  const { error } = await db.from(KV_TABLE).insert({
    key: EVENT_KEY(id),
    value: {
      id,
      type: String(event?.type || ''),
      livemode: event?.livemode === true,
      verifiedBy,
      receivedAt: new Date().toISOString(),
    },
  });

  if (!error) return 'claimed';
  // 23505 is Postgres' unique violation: the row was already there.
  if (String((error as any)?.code) === '23505') return 'duplicate';
  console.log(`[stripe-webhooks] could not record event ${id}: ${error.message}`);
  return 'unavailable';
}

/** Give the claim back so a retry is not mistaken for a duplicate. */
async function releaseEvent(event: any): Promise<void> {
  const id = String(event?.id || '').trim();
  if (!id) return;
  try {
    await db.from(KV_TABLE).delete().eq('key', EVENT_KEY(id));
  } catch (err: any) {
    // Loud, because the consequence is a real event that can never be retried.
    console.log(`[stripe-webhooks] FAILED to release claim on ${id}: ${err?.message || err}`);
  }
}

/**
 * Store orders are fulfilled by the main API function, which already knows how
 * to reconcile a checkout, re-verify the session against Stripe, and create the
 * order. That logic is not copied here — a second implementation of order
 * fulfilment would drift from the first, and the failure mode is charging
 * someone and not shipping.
 *
 * Instead this forwards the verified event to the existing route, using the
 * service-role key as the Supabase JWT that Stripe itself cannot supply. The
 * signature has already been checked at this point, and the downstream route
 * re-verifies the session with Stripe regardless, so the forward adds a hop
 * rather than a weaker check.
 */
/**
 * Forward the original bytes to a route on the main API function.
 *
 * Generalised from `forwardToStore` when tenant screening needed the same
 * thing. The path is a parameter rather than a second copy of this function,
 * because the retry-on-failure behaviour below is the part that must not
 * diverge: a forwarding helper that swallowed an error would silently drop a
 * real payment.
 */
async function forwardTo(path: string, raw: string): Promise<Record<string, unknown>> {
  const base = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!base || !serviceKey) return { forwarded: false, error: 'Server keys unavailable.' };

  const res = await fetch(`${base}/functions/v1/make-server-3eae23a6/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${serviceKey}`,
      apikey: serviceKey,
    },
    // Forward the original bytes. The downstream route reads the event as
    // Stripe sent it.
    body: raw,
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Surface as a failure so the outer handler returns 500 and Stripe retries.
    throw new Error(`${path} returned ${res.status}: ${JSON.stringify(payload).slice(0, 200)}`);
  }
  return { forwarded: true, response: payload };
}

/**
 * Settle one of our own payments, through the route that already knows how.
 *
 * NOT a copy of that logic. `payments/confirm` re-verifies the session with
 * Stripe, marks the payment paid, settles the quote's schedule, stamps the
 * acceptance and sends the receipt — and every one of those steps has to
 * happen the same way whether the customer's browser came back or only this
 * webhook did. A second implementation here would be a second set of rules
 * for the same money.
 *
 * THE SECRET, NOT THE SERVICE KEY. That route is gated on
 * `PAYMENT_CONFIRMATION_SECRET` rather than on a session, which is exactly
 * right for a server-to-server caller: edge functions share the project's
 * secrets, so this endpoint can hold it, and a browser never can.
 *
 * A FAILURE THROWS, deliberately. The outer handler turns that into a 500 and
 * Stripe retries — which is the behaviour we want for money, and the
 * behaviour whose absence let a paid deposit go unrecorded. Answering 200 on
 * a failed settlement would throw away the only other chance to record it.
 */
/**
 * A checkout that ENDED WITHOUT MONEY: expired, or a delayed payment refused.
 *
 * Eric subscribed this endpoint to all four `checkout.session.*` events on
 * 2026-11-30. Two of them settle a payment and are handled below. These two
 * end one, and without this they fell through to `handlePlanEvent`, found no
 * `plan_id`, and were answered 200 as "ignored" — so the payment record sat at
 * `pending_confirmation` for ever.
 *
 * THAT IS NOT HARMLESS. An unresolved payment is indistinguishable from one
 * whose webhook simply has not arrived yet, which is the state that hid a real
 * payment earlier the same day. It shows on the quote editor as "started and
 * never confirmed", it is what `payments/reconcile-pending` has to go and ask
 * Stripe about, and three such records had been sitting in production since
 * August. A checkout nobody completed should say so.
 *
 * IT NEVER TOUCHES MONEY, and the guard is the point: a record already `paid`
 * is left exactly alone. Stripe can deliver `completed` and `expired` for one
 * session, and the order is not guaranteed — so this may only ever close a
 * payment that is still waiting, never reopen or downgrade one that landed.
 *
 * The draw on the quote is deliberately NOT touched either. A draw is marked
 * paid by settlement and freed by a recall; an abandoned checkout leaves it
 * exactly where it was, which is owed.
 */
async function closePlatformPayment(
  paymentId: string, outcome: "expired" | "failed", eventType: string,
): Promise<Record<string, unknown>> {
  const key = `payment:${paymentId}`;
  const payment = await kvGet(key);
  if (!payment?.id) return { closedPayment: paymentId, skipped: "no such payment" };

  const status = String(payment.status || "").trim().toLowerCase();
  /*
   * Money that arrived outranks any later word about the session, and so does
   * a DELIBERATE classification.
   *
   * `demo` is set by hand, by the owner, on a payment he has decided is a
   * demonstration rather than a job — four of them on 2026-11-30, two of which
   * were real Stripe charges on his own card. It carries a `demoNote` saying
   * so. A late `expired` event for one of those sessions would otherwise
   * overwrite that judgement with a guess, and the note with nothing.
   */
  if (["paid", "completed", "succeeded", "refunded", "demo"].includes(status)) {
    return { closedPayment: paymentId, skipped: `already ${status}` };
  }
  if (status === outcome) return { closedPayment: paymentId, duplicate: true };

  const now = new Date().toISOString();
  await kvSet(key, {
    ...payment,
    status: outcome,
    closedAt: now,
    closedBy: eventType,
    updatedAt: now,
  });
  console.log(`[stripe-webhooks] closed payment ${paymentId} as ${outcome} (${eventType})`);
  return { closedPayment: paymentId, outcome };
}

async function settlePlatformPayment(paymentId: string, sessionId: string): Promise<Record<string, unknown>> {
  const base = Deno.env.get('SUPABASE_URL');
  const secret = Deno.env.get('PAYMENT_CONFIRMATION_SECRET');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!base || !secret || !serviceKey) {
    throw new Error('Cannot settle payment: PAYMENT_CONFIRMATION_SECRET or server keys unavailable.');
  }

  const res = await fetch(`${base}/functions/v1/make-server-3eae23a6/payments/confirm`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${serviceKey}`,
      apikey: serviceKey,
      'X-Payment-Confirmation-Secret': secret,
    },
    body: JSON.stringify({ paymentId, sessionId }),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`payments/confirm returned ${res.status}: ${JSON.stringify(payload).slice(0, 200)}`);
  }
  console.log(
    `[stripe-webhooks] settled platform payment ${paymentId}`
    + `${(payload as any)?.duplicate ? ' (already recorded)' : ''}`,
  );
  return { settledPayment: paymentId, duplicate: Boolean((payload as any)?.duplicate) };
}

/**
 * The store's own forward, now sharing the helper above.
 *
 * It keeps reporting its result under `store` rather than the generic
 * `response`, so the shape the store path has always returned is unchanged.
 * Renaming it would have been a gratuitous edit to a working payment path.
 */
async function forwardToStore(raw: string): Promise<Record<string, unknown>> {
  const { forwarded, response, error } = await forwardTo('store/webhook', raw);
  return error ? { forwarded, error } : { forwarded, store: response };
}

// ─── AI Property Intelligence subscriptions ─────────────────────────────────
//
// These used to be handled by a second webhook route inside the main server
// function, at /make-server-3eae23a6/investments/stripe-webhook. No Stripe
// endpoint was ever registered against that URL — confirmed on 2026-09-20 by
// listing the account's endpoints — so it had never received an event and
// could not. Meanwhile the events themselves arrived HERE, at the one endpoint
// that is registered, and were dropped because nothing in this file knew what
// `kind: 'property_ai'` meant.
//
// The visible half still worked: the confirm route activates a subscriber when
// they return from Stripe. What was lost is everything that happens when nobody
// is watching — a cancellation or a failed renewal never reached the
// entitlement, so somebody could stop paying and keep access.
//
// Eric's choice of the two fixes: one endpoint serving both billing concerns,
// rather than registering a second one.

const AI_SUB = (email: string) => `property_ai_subscription:${email.toLowerCase()}`;

/**
 * Find the AI subscription a Stripe object belongs to.
 *
 * Subscription id first, customer id only as a fallback. A customer can hold a
 * maintenance plan AND an AI subscription, and matching on customer alone would
 * let a plan's invoice deactivate the wrong thing — the subscription id is the
 * precise identifier and is present on everything that matters.
 */
async function findAiSub(opts: { customer?: string | null; subscription?: string | null }): Promise<any | null> {
  const all = await kvByPrefix('property_ai_subscription:');
  if (opts.subscription) {
    const bySubscription = all.find((s: any) => s?.stripe_subscription === opts.subscription);
    if (bySubscription) return bySubscription;
  }
  if (opts.customer) {
    const byCustomer = all.find((s: any) => s?.stripe_customer === opts.customer);
    if (byCustomer) return byCustomer;
  }
  return null;
}

async function setAiActive(record: any, active: boolean, note: string): Promise<void> {
  if (!record?.email) return;
  await kvSet(AI_SUB(record.email), {
    ...record,
    active,
    status_note: note,
    updated_at: new Date().toISOString(),
  });
  console.log(`[stripe-webhooks/ai-sub] ${record.email} -> active=${active} (${note})`);
}

/**
 * Handle an event if it belongs to an AI subscription, otherwise say so.
 *
 * Returns null when the event is not ours, so the caller can fall through to
 * the store and maintenance-plan handlers exactly as before. Nothing here
 * claims an event it cannot identify.
 */
async function handlePropertyAiEvent(event: any): Promise<Record<string, unknown> | null> {
  const object = event?.data?.object || {};

  switch (event?.type) {
    case 'checkout.session.completed': {
      if (String(object?.metadata?.kind || '') !== 'property_ai') return null;
      const email = String(object?.metadata?.email || object?.customer_email || '').toLowerCase();
      if (!email) return null;

      /*
       * PAID, AND PAID WHAT WE ASKED, BEFORE THE SUBSCRIPTION IS SWITCHED ON.
       *
       * The tier is the subject, so a session opened for the cheaper tier
       * cannot activate the dearer one even though both carry
       * `kind: property_ai`.
       */
      const aiTier = String(object?.metadata?.tier || '');
      const aiGate = await gateSession(object, { kind: 'property_ai', subject: aiTier });
      if (!aiGate.ok) {
        return {
          aiSubscription: email,
          activated: false,
          held: true,
          reason: aiGate.reason,
          code: aiGate.code,
        };
      }

      const existing = await kvGet(AI_SUB(email));
      const now = new Date().toISOString();
      await kvSet(AI_SUB(email), {
        ...(existing || {}),
        email,
        active: true,
        tier: object?.metadata?.tier || existing?.tier || 'professional',
        audience: object?.metadata?.audience || existing?.audience || 'landlord',
        stripe_customer: object?.customer || existing?.stripe_customer || null,
        stripe_subscription: object?.subscription || existing?.stripe_subscription || null,
        stripe_session: object?.id,
        updated_at: now,
        started_at: existing?.started_at || now,
      });
      console.log(`[stripe-webhooks/ai-sub] activated via checkout.session.completed for ${email}`);
      return { aiSubscriptionActivated: email };
    }

    // On a subscription event the object IS the subscription, so its id is the
    // one to match. On an invoice the subscription is a field.
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      const record = await findAiSub({ customer: object?.customer, subscription: object?.id });
      if (!record) return null;
      const active = event.type === 'customer.subscription.updated'
        && (object?.status === 'active' || object?.status === 'trialing');
      await setAiActive(record, active, `${event.type}:${object?.status || 'deleted'}`);
      return { aiSubscription: record.email, active };
    }

    case 'invoice.payment_failed': {
      const record = await findAiSub({ customer: object?.customer, subscription: object?.subscription });
      if (!record) return null;
      await setAiActive(record, false, 'invoice.payment_failed');
      return { aiSubscription: record.email, active: false };
    }

    case 'invoice.payment_succeeded': {
      const record = await findAiSub({ customer: object?.customer, subscription: object?.subscription });
      if (!record) return null;
      if (!record.active) await setAiActive(record, true, 'invoice.payment_succeeded');
      return { aiSubscription: record.email, active: true };
    }

    default:
      return null;
  }
}

/**
 * Portal plan subscriptions — the half that actually grants access.
 *
 * The provisioning route writes `feature_grant:{email}` with a trial window and
 * its own comment says "then requires a plan". This is what turns a paid Stripe
 * subscription into that grant, and what takes it away again when the
 * subscription stops.
 *
 * FIRST REFUSAL, LIKE THE HANDLER ABOVE IT
 *
 * Returns null for anything it cannot positively identify as its own, so a
 * store order, a maintenance plan or a Property AI subscription falls through
 * untouched. Ours are identified by `bp_tier_id` in metadata, which the
 * checkout sets on BOTH the session and the subscription — Stripe does not copy
 * session metadata onto the subscription, and without it on the subscription
 * the renewal and cancellation events arrive unidentifiable.
 *
 * WHAT IT WRITES, AND WHAT IT DELIBERATELY DOES NOT
 *
 * It sets `tierId` and `stripeSubscriptionId` on the grant, which is what
 * `resolveEntitlement` looks for to report a paying subscription. It leaves
 * `trialStart` and `trialEnd` exactly as they were: the trial is a historical
 * fact about the account and overwriting it would lose the record of whether
 * somebody ever had one, which decides whether they may have another.
 *
 * On cancellation it clears the subscription fields and nothing else. It does
 * NOT delete the grant or set the level to free by hand — `resolveEntitlement`
 * already resolves a grant with no subscription and a spent trial to free, and
 * two places deciding what "no longer paying" means is how they come to
 * disagree.
 */
async function handlePortalPlanEvent(event: any): Promise<Record<string, unknown> | null> {
  const object = event?.data?.object || {};
  const meta = object?.metadata || {};
  const tierId = String(meta.bp_tier_id || '').trim();
  if (!tierId) return null;

  const email = String(meta.bp_email || object?.customer_email || '').trim().toLowerCase();
  if (!email) {
    console.log('[stripe-webhooks/plan] tier metadata with no email — cannot place the grant');
    return { portalPlan: 'no email on the event' };
  }

  const audience = String(meta.bp_audience || '').trim();
  /**
   * The extras this subscription carries, as the checkout recorded them.
   *
   * Read from metadata rather than from the session line items, because the
   * renewal and cancellation events carry no line items at all — only the
   * subscription and its metadata. Reading them one way and one way only is
   * what stops a renewal quietly dropping somebody's on-call.
   */
  const addOnIds = String(meta.bp_add_ons || '')
    .split(',').map((a: string) => a.trim()).filter(Boolean);
  const now = new Date().toISOString();
  const key = `feature_grant:${email}`;
  const grant = (await kvGet(key)) || {};

  switch (event?.type) {
    case 'checkout.session.completed': {
      // `mode` guards against a one-off payment carrying the same metadata.
      if (object?.mode && object.mode !== 'subscription') return null;
      const subscriptionId = String(object?.subscription || '').trim();
      if (!subscriptionId) {
        console.log(`[stripe-webhooks/plan] ${email} completed checkout with no subscription id`);
        return { portalPlan: email, granted: false, reason: 'no subscription on the session' };
      }

      /*
       * THE GRANT IS THE ACCESS, so this is the check that matters most in the
       * whole function.
       *
       * `feature_grant:{email}` is what every limit, every portal section and
       * `holdsOnCallFeature` read. Writing it on an unverified event is handing
       * out the product. The expectation names the tier, so a session opened
       * for the starter tier cannot grant the top one, and the recorded
       * subtotal covers the extras as well — they were line items on the same
       * session, so their price is inside the figure being checked.
       */
      const gate = await gateSession(object, { kind: 'portal_plan', subject: tierId });
      if (!gate.ok) {
        return {
          portalPlan: email,
          tierId,
          granted: false,
          held: true,
          reason: gate.reason,
          code: gate.code,
        };
      }
      await kvSet(key, {
        ...grant,
        email,
        // Keep whichever portal the grant already belonged to. The audience
        // only fills it in when provisioning never did.
        portalType: grant.portalType || audience || undefined,
        status: 'active',
        tierId,
        addOnIds,
        stripeSubscriptionId: subscriptionId,
        stripeCustomerId: object?.customer || grant.stripeCustomerId || null,
        subscribedAt: grant.subscribedAt || now,
        updatedAt: now,
      });
      console.log(`[stripe-webhooks/plan] ${email} subscribed to ${audience || '?'}/${tierId}`);
      return { portalPlan: email, tierId, granted: true };
    }

    case 'customer.subscription.updated': {
      const status = String(object?.status || '');
      const live = status === 'active' || status === 'trialing';

      /**
       * ARREARS ARE NOT CANCELLATION, AND THE GRACE PERIOD HAS TO MEAN
       * SOMETHING.
       *
       * This used to clear `tierId` the moment Stripe said `past_due`, which
       * dropped the account to the free floor instantly: limits fell to the
       * backstop of 300 model calls and 10 renders, and — because
       * `holdsOnCallFeature` needs a live subscription — ON-CALL STOPPED THE
       * SAME SECOND. The fifteen-day grace period still let them log in, so
       * what it actually granted was a door with nothing behind it.
       *
       * That contradicted the freeze policy, which exists precisely so that a
       * failed card does not cut somebody off mid-emergency. The code already
       * makes this argument about trials: somebody would "find out it had
       * lapsed at the worst imaginable moment — the burst pipe, the call that
       * does not connect." A bounced card did exactly that.
       *
       * So a subscription in arrears KEEPS its tier and its extras. The
       * freeze is what ends access, on day fifteen, and it is enforced by
       * default. Revenue is unaffected: `membershipFromGrant` reads
       * `lastSubscriptionStatus` and resolves an owing account to `past_due`
       * — a member of its cohort, never counted as money.
       *
       * Eric's decision, 29 Sep: keep everything until day 15.
       */
      const inGrace = status === 'past_due' || status === 'unpaid';

      /**
       * Terminal states still clear. `incomplete_expired` means the very
       * first payment never completed, so there is no subscription to be in
       * arrears ON — that is not a grace period, it is a sale that never
       * happened.
       */
      const keepEntitlement = live || inGrace;

      /**
       * When the arrears started, stamped once.
       *
       * The portal freeze measures its grace period from this date. Restamping
       * it on every subsequent event would keep pushing the deadline back and
       * the freeze would never arrive; clearing it the moment the subscription
       * is live again is what lets the account out.
       */
      const pastDueSince = live ? undefined : (grant.pastDueSince || (inGrace ? now : undefined));

      await kvSet(key, {
        ...grant,
        email,
        status: 'active',
        pastDueSince,
        tierId: keepEntitlement ? tierId : undefined,
        // Kept alongside the tier through the grace period. An extra that
        // outlives the subscription paying for it is access nobody is billed
        // for — but arrears are not the end of the subscription, and on-call
        // is the last thing to withdraw from somebody whose card just failed.
        addOnIds: keepEntitlement ? addOnIds : undefined,
        stripeSubscriptionId: keepEntitlement ? String(object?.id || '') : undefined,
        lastSubscriptionStatus: status,
        updatedAt: now,
      });
      console.log(`[stripe-webhooks/plan] ${email} subscription ${status} — access ${live ? 'kept' : inGrace ? 'kept (in grace)' : 'dropped'}`);
      return { portalPlan: email, tierId: keepEntitlement ? tierId : undefined, active: live, inGrace, status };
    }

    case 'customer.subscription.deleted': {
      /**
       * Record WHAT was cancelled before clearing it.
       *
       * Clearing `tierId` is right — `resolveEntitlement` must not see a tier
       * the account no longer pays for. But clearing it was also the only
       * record of which rung they had been on, so the moment a subscription
       * ended the platform lost the ability to answer "what did they leave?"
       * There was no churn figure for any rung, and no way to build one later,
       * because the fact had been overwritten rather than aged out.
       *
       * Two places, deliberately. `cancelledTierId` on the grant answers it for
       * this account, which is what somebody looking at one customer wants. The
       * separate dated record is the history: a grant holds one state and is
       * overwritten on the next subscription, so counting cancellations per
       * rung per month needs rows that are never rewritten.
       *
       * This is the signal the price watcher's churn rule was written for and
       * had to be left unset — see `priceWatchJob.ts`.
       */
      const leftTierId = String(grant.tierId || '');
      if (leftTierId) {
        await kvSet(`subscription_cancellation:${now}:${email}`, {
          email,
          audience: grant.portalType || null,
          tierId: leftTierId,
          addOnIds: Array.isArray(grant.addOnIds) ? grant.addOnIds : [],
          stripeSubscriptionId: String(object?.id || '') || null,
          subscribedAt: grant.subscribedAt || null,
          cancelledAt: now,
        });
      }

      await kvSet(key, {
        ...grant,
        email,
        status: 'active',
        /** Which rung they left, kept so the grant can still answer it. */
        cancelledTierId: leftTierId || null,
        // Cleared, not overwritten with a level. resolveEntitlement decides
        // what no-subscription means, and it is the only thing that decides it.
        tierId: undefined,
        // The extras go with it. `holdsAddOn` already refuses anything once the
        // entitlement stops resolving to a subscription, so this is belt and
        // braces — but a cancelled account left holding on-call in its record
        // is the kind of thing somebody later reads as still owed a service.
        addOnIds: undefined,
        stripeSubscriptionId: undefined,
        lastSubscriptionStatus: 'deleted',
        cancelledAt: now,
        updatedAt: now,
      });
      console.log(`[stripe-webhooks/plan] ${email} subscription cancelled — back to their trial or the free floor`);
      return { portalPlan: email, active: false, cancelled: true };
    }

    default:
      return null;
  }
}


/**
 * A MAINTENANCE PLAN'S ARREARS HAVE TO REACH THE ACCOUNT.
 *
 * D6 of tasks/subscriptions-audit-2026-11-30.md was written as "an orphan
 * webhook route, delete it". Reading the two side by side before deleting
 * anything turned it into something worse than a trap: the dead route
 * `POST /maintenance-plans/webhook` carried TWO BEHAVIOURS THIS LIVE HANDLER
 * DOES NOT HAVE.
 *
 * The portal freeze (`accountStanding.ts`) measures its fifteen-day grace from
 * `feature_grant:{email}.pastDueSince`, read by exact key on every request —
 * it cannot scan every plan looking for one belonging to the caller, so the
 * plan has to tell the grant. `handlePortalPlanEvent` does this for portal
 * tier subscriptions, but it only claims events carrying `bp_tier_id`, and a
 * maintenance subscription carries `plan_id`. So maintenance events land here,
 * and here never touched the grant.
 *
 * What that meant in production: a maintenance customer whose card failed had
 * their plan marked `past_due` and their portal never frozen, and a customer
 * who paid their way out of arrears was never let back out of the freeze.
 *
 * ONLY AN EXISTING GRANT IS UPDATED. A maintenance customer may hold no portal
 * entitlement at all, and inventing a grant record for them — even one
 * carrying nothing but a debt — would put a row in the ledger that every
 * limit and cohort query reads.
 *
 * STAMPED ONCE, CLEARED ON PAYMENT. Restamping on each retry would push the
 * deadline back for ever and the freeze would never arrive; the same reasoning,
 * and the same field, as the subscription branch above.
 */
async function mirrorPlanArrears(plan: any, state: "past_due" | "active", now: string): Promise<string> {
  const owner = String(plan?.ownerEmail || plan?.owner_email || "").trim().toLowerCase();
  if (!owner) return "";
  const key = `feature_grant:${owner}`;
  const grant = await kvGet(key);
  if (!grant) return "";

  if (state === "past_due") {
    await kvSet(key, {
      ...grant,
      lastSubscriptionStatus: "past_due",
      pastDueSince: grant.pastDueSince || now,
      updatedAt: now,
    });
    return owner;
  }

  /* Paying clears the arrears, and with them the freeze. */
  if (grant.pastDueSince || grant.lastSubscriptionStatus === "past_due") {
    await kvSet(key, {
      ...grant,
      pastDueSince: undefined,
      lastSubscriptionStatus: "active",
      updatedAt: now,
    });
    return owner;
  }
  return "";
}

async function handlePlanEvent(event: any): Promise<Record<string, unknown>> {
  const object = event?.data?.object || {};
  const planId = String(object?.metadata?.plan_id || '');
  if (!planId) return { ignored: 'no plan_id metadata' };

  const plan = await kvGet(`plan:${planId}`);
  if (!plan?.maintenance) return { ignored: 'plan not found' };

  const now = new Date().toISOString();
  const kind = String(object?.metadata?.kind || '');

  switch (event?.type) {
    case 'checkout.session.completed': {
      if (kind === 'maintenance_invoice') {
        const invoices = await kvByPrefix(`plan_invoice:${planId}:`);
        const match = invoices.find((i: any) => i.checkoutSessionId === object.id);
        if (match && match.status !== 'paid') {
          /*
           * An invoice is marked paid only for what it asked for. The amount
           * here is per-invoice rather than from a catalogue, which is exactly
           * why the expectation is recorded at creation: there is no price
           * object to look up afterwards, only what we charged at the time.
           */
          const invoiceGate = await gateSession(object, {
            kind: 'maintenance_invoice',
            subject: String(match.id),
          });
          if (!invoiceGate.ok) {
            return {
              invoicePaid: false,
              invoiceId: match.id,
              held: true,
              reason: invoiceGate.reason,
              code: invoiceGate.code,
            };
          }
          await kvSet(`plan_invoice:${planId}:${match.id}`, { ...match, status: 'paid', paidAt: now });
          return { invoicePaid: match.id };
        }
        return { ignored: 'invoice already settled or not found' };
      }

      /*
       * A maintenance plan going active is access too — hours, priority
       * response and the entitlement ledger all key off `billing.status`.
       */
      const planGate = await gateSession(object, {
        kind: 'maintenance_plan',
        subject: planId,
      });
      if (!planGate.ok) {
        return { planActivated: false, planId, held: true, reason: planGate.reason, code: planGate.code };
      }
      plan.billing = {
        ...(plan.billing || {}),
        status: 'active',
        subscriptionId: object.subscription || plan.billing?.subscriptionId || null,
        customerId: object.customer || plan.billing?.customerId || null,
        activatedAt: plan.billing?.activatedAt || now,
        updatedAt: now,
      };
      await kvSet(`plan:${planId}`, plan);
      return { planActivated: planId };
    }
    case 'invoice.payment_succeeded': {
      /*
       * A RENEWAL IS CHECKED BY PRICE, AND A MISMATCH FLAGS RATHER THAN CUTS
       * OFF.
       *
       * There is no session behind a renewal — Stripe bills the subscription
       * on its own schedule — so there is no expectation to hold it against.
       * What an invoice does carry is the price it billed, and the plan now
       * stores the prices it was sold with, so the two can be compared.
       *
       * A stranger price means somebody changed the subscription in the Stripe
       * dashboard rather than through this app. That is worth knowing about,
       * but it is not grounds to stop the plan: the money did arrive, and
       * cancelling service on a customer who paid is the worse error. So it
       * renews and records the discrepancy.
       */
      const sold = Object.values((plan?.stripePrices || {}) as Record<string, any>)
        .map((v: any) => String(v?.id || ''))
        .filter(Boolean);
      const renewal = verifyRenewalPrices(object, sold);
      if (!renewal.ok) {
        console.log(`[stripe-webhooks/plan] ${planId} renewal price mismatch: ${renewal.reason}`);
        await kvSet(heldPaymentKey(String(object?.id || `inv-${planId}-${now}`)), {
          sessionId: String(object?.id || ''),
          kind: 'maintenance_plan',
          subject: planId,
          code: renewal.code,
          reason: renewal.reason,
          checked: renewal.checked,
          // Renewed anyway, deliberately. This record says it needs a look,
          // not that the customer was cut off.
          appliedAnyway: true,
          resolved: false,
          firstSeenAt: now,
          updatedAt: now,
        });
      }
      const periodEnd = object?.lines?.data?.[0]?.period?.end;
      plan.billing = {
        ...(plan.billing || {}),
        status: 'active',
        lastPaymentAt: now,
        currentPeriodEnd: periodEnd
          ? new Date(periodEnd * 1000).toISOString()
          : plan.billing?.currentPeriodEnd || null,
        updatedAt: now,
      };
      await kvSet(`plan:${planId}`, plan);
      const letOut = await mirrorPlanArrears(plan, "active", now);
      return { renewed: planId, arrearsCleared: letOut || undefined };
    }
    case 'invoice.payment_failed': {
      // Stripe retries a failed payment over several days. Cancelling on the
      // first miss loses customers whose card simply expired, so this only
      // flags the plan for a person to look at.
      plan.billing = { ...(plan.billing || {}), status: 'past_due', lastFailureAt: now, updatedAt: now };
      await kvSet(`plan:${planId}`, plan);
      /* The freeze clock starts on the account, not only on the plan. */
      const owing = await mirrorPlanArrears(plan, "past_due", now);
      return { pastDue: planId, accountFlagged: owing || undefined };
    }
    case 'customer.subscription.deleted': {
      plan.billing = { ...(plan.billing || {}), status: 'cancelled', cancelledAt: now, updatedAt: now };
      await kvSet(`plan:${planId}`, plan);
      return { cancelled: planId };
    }
    default:
      return { ignored: event?.type || 'unknown' };
  }
}

Deno.serve(async (req) => {
  /*
   * A GET says what this is, rather than only that it is not allowed.
   *
   * Stripe POSTs here, so GET is correctly refused — but the first thing
   * anybody does with a webhook URL is paste it into a browser to check it,
   * and a bare "Method not allowed" reads as a broken endpoint. That happened
   * on 2026-10-17: the URL was reported as not working when it was in fact
   * answering exactly as designed, and the real outstanding step — registering
   * the endpoint in Stripe — went looking for a fault instead.
   *
   * Still 405, because the semantics are right and a 200 would make a browser
   * check look like a successful delivery. Only the body changes, and it
   * carries nothing a visitor should not see: no secret, no configuration, no
   * statement of which secrets exist.
   */
  if (req.method === 'GET') {
    return new Response(
      'This is the Stripe webhook endpoint for this project, and it is working.\n\n'
      + 'It accepts POST from Stripe only, with a stripe-signature header, so a\n'
      + 'browser visit is refused by design — this message is what a healthy\n'
      + 'endpoint looks like from a browser.\n\n'
      + 'To use it: add this URL as a webhook endpoint in the Stripe dashboard\n'
      + '(test and live are separate lists), subscribe it to\n'
      + 'checkout.session.completed, and store its signing secret as\n'
      + 'STRIPE_WEBHOOK_SECRET_TEST or STRIPE_WEBHOOK_SECRET_SERVICES.\n',
      { status: 405, headers: { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'POST' } },
    );
  }

  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } });
  }

  /**
   * A NON-GUESSABLE URL, WHEN ONE IS CONFIGURED.
   *
   * The function's own address is derivable from its name, so anybody who
   * guesses "stripe-webhooks" has found the door. The signature is what keeps
   * them out, and it does — but there is no reason to let a stranger reach the
   * verifier at all, and a path they cannot guess costs nothing.
   *
   * Set STRIPE_WEBHOOK_PATH_SECRET and register the endpoint in Stripe as
   *
   *     .../functions/v1/stripe-webhooks/<that value>
   *
   * UNSET MEANS OFF, DELIBERATELY. Turning this on by default would silently
   * reject every delivery the moment it shipped, because the endpoint
   * registered in Stripe would no longer match. So it stays inert until
   * somebody sets the secret AND updates the endpoint — in that order.
   *
   * Compared in constant time. A length check first would leak the length,
   * which is why the comparison runs over a fixed span.
   */
  /*
   * READ BEFORE THE GATES, so a refusal can say what was being delivered.
   *
   * It used to be read after them, which was tidy and cost us the diagnosis:
   * a 404 on the path or the address left no idea whether Stripe had been
   * trying to deliver a $17,000 deposit or nothing at all. The body is needed a
   * few lines down for verification regardless, and reading it here changes no
   * response and no order of checks — only when the bytes arrive.
   */
  const raw = await req.text();

  const pathSecret = (Deno.env.get('STRIPE_WEBHOOK_PATH_SECRET') || '').trim();
  if (pathSecret) {
    const supplied = new URL(req.url).pathname.split('/').filter(Boolean).pop() || '';
    const a = new TextEncoder().encode(supplied.padEnd(64, '\0').slice(0, 64));
    const b = new TextEncoder().encode(pathSecret.padEnd(64, '\0').slice(0, 64));
    let diff = supplied.length === pathSecret.length ? 0 : 1;
    for (let i = 0; i < 64; i++) diff |= a[i] ^ b[i];
    if (diff !== 0) {
      /*
       * 404, not 403. A wrong path should look like nothing is there, because
       * "forbidden" confirms that something is — and the whole purpose of a
       * secret path is to not confirm that.
       */
      /*
       * The segment that was tried is logged, and it is the difference
       * between a five-minute fix and an afternoon.
       *
       * Several Stripe endpoints point at this function — two live accounts
       * and test mode — and they are updated by hand, one at a time. The
       * predictable mistake is updating some and missing one, and the symptom
       * is identical either way: 404s. This line tells the two cases apart.
       *
       *   tried="stripe-webhooks"   an endpoint somebody forgot to update.
       *                             Go and change that URL.
       *   tried=<anything else>     a stranger guessing, or a stale link.
       *                             Nothing to do.
       *
       * Safe to log because it is only ever written on a MISMATCH, so our own
       * secret never reaches the log.
       */
      console.log(
        `[stripe-webhooks] rejected: path secret did not match. tried="${supplied.slice(0, 40)}"`,
      );
      /* The VALUE is never stored — only whether one was sent at all, which is
         what separates a stale URL from a rotated secret. */
      await recordWebhookRejection(req, raw, 'path', {
        /*
         * `bareUrl` is the field that answers it, and the first version of this
         * got it wrong: it recorded `hadTrailingSegment`, which is TRUE for a
         * bare URL too, because the last segment of
         * /functions/v1/stripe-webhooks is the function's own name. Proved by
         * probing the deployed route and reading the row back — it said
         * "true, length 15", and 15 is "stripe-webhooks".
         *
         * So: bare means the endpoint in Stripe was never updated after the
         * path secret was set, and not-bare means it carries a segment that is
         * no longer the right one. Two different fixes, and this is the line
         * that tells them apart. The value itself is still never stored.
         */
        bareUrl: supplied === 'stripe-webhooks',
        suppliedLength: supplied.length,
      });
      return new Response('Not found', { status: 404 });
    }
  }

  /**
   * THE IP ALLOWLIST, when switched on.
   *
   * Before the body is read, because there is no reason to read a megabyte
   * from somebody who is not Stripe. After the path check, because a wrong
   * path should look like nothing exists rather than like something guarded.
   */
  const allowlistMode = (Deno.env.get('STRIPE_WEBHOOK_IP_ALLOWLIST') || '').trim().toLowerCase();

  /*
   * THREE MODES, AND `log` IS THE ONE TO USE FIRST.
   *
   *   unset / off   no check at all. The default.
   *   log           compare and report, never reject. Turn this on, wait for a
   *                 real delivery, read the line it writes.
   *   on            reject anything not on Stripe's published list.
   *
   * The middle mode exists because enforcing an allowlist you have never seen
   * genuine traffic through is how a payment event gets silently 404'd. The
   * header to trust was measured, but what Stripe's own deliveries look like
   * ARRIVING HERE has not been — nobody has sent one yet. `log` answers that
   * from one real event, and then `on` is a safe flip rather than a gamble.
   */
  if (allowlistMode === 'log' || allowlistMode === 'on') {
    const ip = callerIp(req);
    const { ips, source } = await stripeWebhookIps();
    const known = Boolean(ip) && ips.includes(ip);

    if (allowlistMode === 'log') {
      console.log(
        `[stripe-webhooks] IP CHECK (observe only): caller=${ip || 'unknown'} `
        + `onStripeList=${known} list=${ips.length} (${source}). Nothing rejected.`,
      );
    } else if (source === 'none') {
      // Fail open, loudly. The signature still has to verify.
      console.log(
        `[stripe-webhooks] IP allowlist ON but no list available; allowing ${ip} `
        + 'on the signature alone.',
      );
    } else if (!ip) {
      console.log('[stripe-webhooks] IP allowlist ON but no caller address seen; allowing on the signature alone.');
    } else if (!known) {
      /*
       * 404 rather than 403, matching the path secret above: a stranger
       * learns that there is nothing here, not that there is something they
       * are not allowed to touch.
       */
      console.log(`[stripe-webhooks] REJECTED: ${ip} is not one of Stripe's ${ips.length} published addresses (${source}).`);
      await recordWebhookRejection(req, raw, 'ip', { address: ip, listSize: ips.length, listSource: source });
      return new Response('Not found', { status: 404 });
    }
  }

  const header = req.headers.get('stripe-signature') || '';

  // Named, because the name is what attributes a dispute to a company. See the
  // verification loop below.
  const secrets = [
    'STRIPE_WEBHOOK_SECRET_SERVICES',
    'STRIPE_WEBHOOK_SECRET_STORE',
    'STRIPE_WEBHOOK_SECRET',
    // Test mode. Registering a test-mode endpoint against this same URL and
    // storing its signing secret here means billing can be exercised without
    // touching live — see the livemode guard below, which is what makes that
    // safe rather than merely possible.
    'STRIPE_WEBHOOK_SECRET_TEST',
  ]
    .map((name) => ({ name, secret: Deno.env.get(name) || '' }))
    .filter((s) => s.secret.trim().length > 0);

  if (!secrets.length) {
    // Refuse rather than trust an unverified body. Accepting unsigned events
    // would let anyone who finds this URL mark any plan as paid.
    console.log('[stripe-webhooks] no signing secret configured; rejecting.');
    return new Response(
      JSON.stringify({ received: false, error: 'Webhook signing secret is not configured.' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  }

  /**
   * WHICH secret verified it, not merely that one did.
   *
   * This loop used to throw that away, and it is the only thing in the delivery
   * that identifies the account. Each company here is its own standalone Stripe
   * account with its own signing secret — see the note at the top of
   * `stripe-connect.tsx` — so the secret that verified a chargeback IS the
   * answer to "whose chargeback is this". Guessing instead would file one
   * business's dispute, and one business's evidence, against another's money.
   */
  let event: any = null;
  let verifiedBy: string | null = null;
  /*
   * Kept for the log only, and it is the LAST failure that is worth printing.
   * Every secret is tried, so earlier failures mean "not this account" and say
   * nothing useful. What somebody debugging a rejected delivery needs is
   * Stripe's own description — "No signatures found matching the expected
   * signature" versus "Timestamp outside the tolerance zone" are different
   * problems with different fixes.
   */
  let lastError = 'no signing secret matched';

  for (const { name, secret } of secrets) {
    const result = await verifiedEvent(raw, header, secret);
    if ('event' in result) { event = result.event; verifiedBy = name; break; }
    lastError = result.error;
  }

  /*
   * REJECTED IMMEDIATELY, BEFORE ANYTHING IS READ OR ACTED ON.
   *
   * Nothing below this line runs for an unsigned, wrongly signed, replayed or
   * unparseable delivery. That is the entire purpose of this function: it is
   * the one route on the platform running with verify_jwt = false, so the
   * signature is the ONLY thing between a stranger who finds this URL and an
   * event that marks an invoice paid or a subscription active.
   *
   * 400 rather than 500, deliberately. Stripe retries a 5xx with backoff,
   * which is right for "we broke" and wrong for "that was not from you" — a
   * forged delivery should not be queued for redelivery.
   */
  if (!event) {
    /*
     * The forwarding chain is logged on rejection, not on success.
     *
     * It is the only way to answer "why was a real delivery refused" without
     * guessing, and it is also how the IP allowlist below was calibrated —
     * what this platform actually puts in `x-forwarded-for` had to be measured
     * rather than assumed before anything was allowed to depend on it.
     */
    console.log(
      `[stripe-webhooks] REJECTED: signature did not verify (${lastError}). `
      + `Seen from: ${JSON.stringify(addressHeaders(req))}`,
    );
    /*
     * The row that answers "the webhook is set, so why is nothing arriving".
     * `secretsTried` is NAMES only, and `unverifiedType` tells a secret
     * mismatch apart from a thin event destination.
     */
    await recordWebhookRejection(req, raw, 'signature', {
      error: lastError,
      secretsTried: secrets.map((s) => s.name),
      livemodeClaimed: (() => {
        try { return Boolean(JSON.parse(raw || '{}')?.livemode); } catch { return null; }
      })(),
    });
    return new Response(JSON.stringify({ received: false, error: 'Invalid signature.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  /*
   * Claimed before anything is acted on, and after the signature is proven.
   *
   * In that order for a reason: claiming first would let an unsigned stranger
   * fill the table with whatever ids they liked, and — far worse — poison it,
   * so that the real Stripe delivery of that id later arrived and was dismissed
   * as a duplicate. A forged event must not be able to suppress a genuine one.
   */
  const claim = await claimEvent(event, verifiedBy);

  if (claim === 'duplicate') {
    /*
     * 200, and nothing done.
     *
     * A duplicate is not an error — it is Stripe's at-least-once delivery
     * behaving exactly as documented, or a replay that this check exists to
     * absorb. Returning non-2xx would make Stripe retry something we have
     * already handled, forever.
     */
    console.log(`[stripe-webhooks] duplicate ${event.type} (${event.id}); already handled, ignoring.`);
    return new Response(JSON.stringify({
      received: true,
      duplicate: true,
      id: event.id,
      type: event.type,
      applied: false,
      note: 'This event was already processed. Nothing was done again.',
    }), { headers: { 'Content-Type': 'application/json' } });
  }

  if (claim === 'unavailable') {
    /*
     * We could not record the event, so we will not process it.
     *
     * Failing CLOSED on purpose. Processing without being able to dedupe risks
     * applying the same payment twice; refusing returns 500, Stripe retries
     * with backoff, and the event is applied once when the store recovers.
     * A delay is recoverable. A double-applied payment is somebody's money.
     */
    console.log(`[stripe-webhooks] cannot record ${event.id}; refusing so Stripe retries.`);
    return new Response(JSON.stringify({
      received: false,
      error: 'Could not record the event for idempotency; retry expected.',
    }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }

  /**
   * A verified TEST-mode event is acknowledged and then goes no further.
   *
   * This is the whole point of accepting a test signing secret. Stripe stamps
   * every event with `livemode`, and a test event carries fabricated data —
   * invented subscription ids, payments that never happened. Letting one
   * through the handlers below would let a dashboard click mark a real plan
   * paid or revoke a real subscriber's access. "Testing" that can corrupt live
   * records is not testing.
   *
   * Returning 200 matters: Stripe treats a non-2xx as a failed delivery and
   * retries with backoff, so refusing would leave the dashboard showing errors
   * against an endpoint that is behaving exactly as intended. The response says
   * plainly what happened, so a test delivery still confirms the two things
   * worth confirming — that the endpoint is reachable and that the signature
   * verified.
   *
   * Exercising the handlers themselves against test data belongs in a separate
   * environment with its own database, not in the one serving customers.
   */
  if (event?.livemode === false) {
    /**
     * ONE NARROW EXCEPTION, AND IT IS AN ALLOWLIST OF ONE.
     *
     * The guard above exists because fabricated data must not touch real
     * records. That reasoning does not change — but it leaves the single most
     * important link in the subscription flow, "paid event grants access",
     * impossible to exercise on a server holding a live key. The correct answer
     * is a separate environment; until there is one, this is the contained
     * version of it.
     *
     * Three conditions, all required:
     *   · STRIPE_TEST_ACCOUNT_EMAIL is set — unset means nobody, so the path
     *     does not exist until somebody is deliberately named;
     *   · the event carries `bp_tier_id`, so only the portal plan flow is
     *     reachable and the store, maintenance plans and Property AI stay
     *     untouchable by test data;
     *   · the event's own `bp_email` matches the nominated address.
     *
     * So a fabricated event can only ever write to one named account's grant.
     * It cannot mark a real plan paid, and it cannot revoke a real subscriber.
     * Whoever is named must be an account nobody relies on, because a payment
     * that never happened can give them a paid plan — which is the point.
     */
    const testAccount = (Deno.env.get('STRIPE_TEST_ACCOUNT_EMAIL') || '').trim().toLowerCase();
    const meta = event?.data?.object?.metadata || {};
    const eventEmail = String(meta.bp_email || '').trim().toLowerCase();
    const isRehearsal = Boolean(testAccount)
      && Boolean(String(meta.bp_tier_id || '').trim())
      && eventEmail === testAccount;

    if (!isRehearsal) {
      console.log(`[stripe-webhooks] test-mode ${event?.type} received and verified; not applied to live data.`);
      return new Response(JSON.stringify({
        received: true,
        testMode: true,
        type: event?.type,
        applied: false,
        note: 'Test-mode event verified but deliberately not applied to live records.',
      }), { headers: { 'Content-Type': 'application/json' } });
    }

    // Loud on purpose. A test event changing a grant is a thing somebody should
    // be able to find in the logs later and understand immediately.
    console.log(
      `[stripe-webhooks] REHEARSAL: applying test-mode ${event?.type} for the nominated `
      + `test account ${eventEmail}. No other account can be reached this way.`,
    );
    const rehearsed = await handlePortalPlanEvent(event);
    return new Response(JSON.stringify({
      received: true,
      testMode: true,
      rehearsal: true,
      type: event?.type,
      applied: Boolean(rehearsed),
      ...(rehearsed || {}),
    }), { headers: { 'Content-Type': 'application/json' } });
  }

  try {
    /**
     * A CHARGEBACK, FIRST, BECAUSE IT IS THE ONE WITH A CLOCK.
     *
     * Handled before the metadata routing below for a plain reason: a dispute
     * object carries none of that metadata. It has no `store_checkout_id`, no
     * `bp_tier_id`, no `screening_order_id` — it is a card network challenging
     * a charge, not a checkout we stamped. Left to fall through, it would reach
     * `handlePlanEvent`, match nothing, and be acknowledged as handled.
     *
     * Which is exactly what happened until now: the whole of
     * `charge.dispute.*` was unhandled, so Stripe emailed somebody, a response
     * window started, and this application never found out. A dispute not
     * answered inside its window is lost by default however good the evidence
     * was — the one failure where having everything and never being asked costs
     * as much as having nothing.
     *
     * THIS HANDLER IS DELIBERATELY DUMB
     *
     * It verifies, attributes and stores. It does not interpret, score, draft
     * or decide. Interpretation lives in `server/disputes.ts` where it is
     * tested and can be changed without redeploying the endpoint a card network
     * delivers to, and the job here is the one thing that cannot be done later:
     * never lose the event.
     */
    if (String(event?.type || '').startsWith('charge.dispute.')) {
      const dispute = event?.data?.object || {};
      const id = String(dispute?.id || '').trim();
      if (!id) {
        // Nothing to key on. Acknowledged so Stripe stops retrying something
        // no retry will fix, and logged loudly because it should not happen.
        console.log('[stripe-webhooks] charge.dispute.* with no dispute id; nothing stored.');
        return new Response(JSON.stringify({ received: true, type: event.type, stored: false }), {
          headers: { 'Content-Type': 'application/json' },
        });
      }

      /**
       * Whose dispute this is, from the secret that verified the delivery.
       *
       * `dispute_company_for_secret` maps a signing-secret env name to a
       * company id. Absent or unmapped means UNATTRIBUTED, which is a real
       * state and not a default — a person decides. A default would put one
       * business's documents against another's chargeback.
       */
      const map = (await kvGet('dispute_company_for_secret')) || {};
      const companyId = verifiedBy ? (map?.[verifiedBy] ?? null) : null;

      const now = new Date().toISOString();
      const existing = await kvGet(`dispute:${id}`);

      // Stripe sends seconds. Read as milliseconds this would date every
      // deadline to 1970 and report every dispute overdue.
      const dueRaw = Number(dispute?.evidence_details?.due_by);
      const evidenceDueBy = Number.isFinite(dueRaw) && dueRaw > 0
        ? new Date(dueRaw * 1000).toISOString()
        : null;

      const record = {
        ...(existing || {}),
        id,
        companyId: existing?.companyId ?? companyId,
        verifiedBy: existing?.verifiedBy ?? verifiedBy,
        chargeId: String(dispute?.charge || ''),
        paymentIntentId: String(dispute?.payment_intent || '') || null,
        amountMinor: Number(dispute?.amount) || 0,
        currency: String(dispute?.currency || 'usd').toLowerCase(),
        reason: String(dispute?.reason || 'general'),
        stripeStatus: String(dispute?.status || 'needs_response'),
        evidenceDueBy,
        liveMode: dispute?.livemode !== false,
        // OUR handling state is never overwritten by a later Stripe update.
        // Stripe says what the network thinks; this says what we have done, and
        // an `updated` event must not reset a draft back to `received`.
        state: existing?.state ?? (companyId ? 'received' : 'unattributed'),
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        lastEventType: String(event?.type || ''),
      };

      await kvSet(`dispute:${id}`, record);

      // An index, so the queue does not have to scan every key to find the
      // open ones. Newest first, capped — the record itself is the truth.
      const index: string[] = (await kvGet('dispute_index')) || [];
      if (!index.includes(id)) {
        await kvSet('dispute_index', [id, ...index].slice(0, 2000));
      }

      console.log(
        `[stripe-webhooks] ${event.type} ${id} company=${record.companyId ?? 'UNATTRIBUTED'} `
        + `reason=${record.reason} due=${evidenceDueBy ?? 'none'} amount=${record.amountMinor}`,
      );

      return new Response(JSON.stringify({
        received: true,
        type: event.type,
        stored: true,
        disputeId: id,
        companyId: record.companyId,
        attributed: Boolean(record.companyId),
        evidenceDueBy,
      }), { headers: { 'Content-Type': 'application/json' } });
    }

    // Route on the metadata each flow stamps onto its own checkout, rather than
    // on event type — a checkout.session.completed can belong to either
    // business, and guessing from the type alone would send store orders into
    // the plan handler.
    const object = event?.data?.object || {};
    const isStore = !!object?.metadata?.store_checkout_id;

    // AI subscriptions get first refusal, and refuse politely: the handler
    // returns null for anything it cannot positively identify as its own, so a
    // store order or a maintenance plan falls through untouched.
    const aiResult = await handlePropertyAiEvent(event);
    if (aiResult) {
      return new Response(JSON.stringify({ received: true, type: event?.type, ...aiResult }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Portal plan tiers get their turn next, same contract: null unless the
    // event carries our bp_tier_id metadata.
    const planTierResult = await handlePortalPlanEvent(event);
    if (planTierResult) {
      return new Response(JSON.stringify({ received: true, type: event?.type, ...planTierResult }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Tenant screening, same contract as the two above: it claims an event only
    // when the checkout carried its own id, and forwards the original bytes so
    // the downstream route can re-verify the session with Stripe itself.
    if (object?.metadata?.screening_order_id) {
      const screening = await forwardTo('screening/webhook', raw);
      return new Response(JSON.stringify({ received: true, type: event?.type, ...screening }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    /*
     * The $20 junk booking deposit, on the same contract as the three above:
     * it claims an event only when the checkout carried the estimate id we
     * stamped on it, and forwards the ORIGINAL BYTES so the downstream route
     * can re-verify the session with Stripe itself rather than trusting this
     * one's reading of it.
     *
     * CLAIMED BEFORE THE PLATFORM-PAYMENT BRANCH BELOW, and that order is
     * load-bearing. A junk deposit stamps `payment_id` as well — every
     * checkout this server opens does — so the more general claim would take
     * it first and settle it through `payments/confirm`, which knows about
     * quotes, invoices and tips. It would mark the payment paid and never
     * stamp the estimate: the deposit taken, the job still unbookable, and a
     * 200 saying everything was fine. Which is precisely the failure the note
     * below this was written about, one flow along.
     *
     * And ahead of the plan handler at the end of the chain for the same kind
     * of reason: `handlePlanEvent` would take a junk deposit for a maintenance
     * plan with no plan_id and log it as ignored.
     *
     * The most specific stamp wins, which is what the comment at the top of
     * this block already asks for.
     */
    if (object?.metadata?.[JUNK_DEPOSIT_METADATA_KEY]) {
      const junk = await forwardTo('junk-deposit/webhook', raw);
      return new Response(JSON.stringify({ received: true, type: event?.type, ...junk }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    /**
     * A PLATFORM PAYMENT — a quote deposit, a scheduled draw, an invoice, a tip.
     *
     * MEASURED 2026-11-30, and it is the reason this exists. Denise Erb paid a
     * $5.15 deposit from a quote link. Stripe took the money and delivered
     * `checkout.session.completed` to this endpoint, which answered 200 —
     * and nothing was recorded. The payment sat at `pending_confirmation`
     * with no `paidAt`, the quote's schedule still said the deposit was owed,
     * and no receipt went out.
     *
     * Because the services branch below is `handlePlanEvent`, which is about
     * MAINTENANCE PLANS: it reads `metadata.plan_id`, finds none, and reports
     * `ignored: no plan_id metadata` — a 200 for an event nobody acted on. So
     * the only thing that settled a quote payment was the customer's browser
     * returning to the confirm page, and a customer who closes the tab on
     * Stripe's success screen is a customer whose money we have taken and not
     * recorded.
     *
     * A webhook is the right place for this precisely because it does not
     * depend on anybody's browser. `payments/confirm` already does the whole
     * job — it re-verifies the session with Stripe itself, marks the payment,
     * settles the quote's schedule, stamps acceptance and sends the receipt —
     * and it is idempotent, answering `duplicate: true` for a payment already
     * paid, which is what makes a Stripe retry safe.
     *
     * CLAIMED BY `payment_id`, the metadata our own checkout stamps, so this
     * cannot swallow a store order or a plan renewal.
     */
    const platformPaymentId = String(object?.metadata?.payment_id || '').trim();
    const settlesAPayment = platformPaymentId
      && !isStore
      && ['checkout.session.completed', 'checkout.session.async_payment_succeeded']
        .includes(String(event?.type || ''));
    if (settlesAPayment) {
      const settled = await settlePlatformPayment(platformPaymentId, String(object?.id || ''));
      return new Response(JSON.stringify({ received: true, type: event?.type, ...settled }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    /*
     * The same claim, for a checkout that ended with no money. See
     * `closePlatformPayment` — these two events used to be answered 200 and
     * ignored, leaving the payment pending for ever.
     */
    const CLOSES: Record<string, "expired" | "failed"> = {
      'checkout.session.expired': "expired",
      'checkout.session.async_payment_failed': "failed",
    };
    const closesAPayment = platformPaymentId && !isStore && CLOSES[String(event?.type || '')];
    if (closesAPayment) {
      const closed = await closePlatformPayment(
        platformPaymentId, closesAPayment, String(event?.type || ''),
      );
      return new Response(JSON.stringify({ received: true, type: event?.type, ...closed }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const result = isStore ? await forwardToStore(raw) : await handlePlanEvent(event);
    return new Response(JSON.stringify({ received: true, type: event?.type, ...result }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error: any) {
    /*
     * Give the claim back BEFORE answering, or the retry is dismissed.
     *
     * Stripe retries a 500, and that retry must be processed rather than met
     * with "already handled". Holding the claim through a failure would turn
     * one transient error into a payment event that is permanently recorded as
     * done and never actually applied — quieter than the error, and much worse.
     */
    await releaseEvent(event);

    // Return 500 so Stripe retries — swallowing the error would silently drop
    // a real payment event.
    console.log('[stripe-webhooks] handler error:', error?.message || error);
    return new Response(JSON.stringify({ received: false, error: 'Handler failed.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});
