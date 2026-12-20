/**
 * Authentication Router
 * Handles user signup, login, and role management
 */

import { Hono } from "npm:hono@4.13.19";
import { afterResponse } from "./afterResponse.ts";
import {
  mintVerification, verificationUsable, verifyTokenKey, verifiedKey, verifyUrl,
  verifyEmailHtml, VERIFY_EMAIL_SUBJECT, hashToken,
} from "./emailVerification.ts";
import { sendCompanyEmail } from "./email-center.tsx";
import { createClient } from "npm:@supabase/supabase-js@2.39.7";
import * as kv from "./kv_store.tsx";
import { linkInvoicesByEmail } from "./invoice-linking.tsx";
import { putIntoCrmSafely } from "./crmContacts.ts";
/* The one source of authority — see `trustedRole.ts`. Read here so the role
   this server REPORTS is the role it enforces. */
import { trustedRole } from "./trustedRole.ts";
import {
  mayDeleteOwnAccount, confirmationIsRight, planFor, planInWords,
  anonymised, CONFIRMATION_WORD,
} from "./accountDeletion.ts";
/* Claiming a job writes through the single work-request writer, so the index,
   the legacy array and the table all move together. */
import { persistWorkRequest } from "./workRequests.ts";
import { notifyStaffInBackground } from "./staff-notifications.tsx";

const authRouter = new Hono();

/**
 * User profile + permissions persistence.
 *
 * NOTE: This project only has the KV table `kv_store_3eae23a6` — there are no
 * custom Postgres tables like `user_profiles` / `user_permissions` (querying
 * them causes PGRST205 "Could not find the table"). All profile and role data
 * is stored in the KV store, keyed by user id.
 */
const PROFILE_PREFIX = "auth_profile:";
const PERMS_PREFIX = "user_permissions:";

/**
 * The KV store is backed by Postgres, which under load can throw a transient
 * "canceling statement due to statement timeout". These retries make single-key
 * reads/writes resilient to those blips instead of hard-failing user flows.
 */
function isTransientDbError(e: any): boolean {
  return /timeout|canceling statement|statement timeout|deadlock|connection/i.test(String(e?.message || e));
}

async function kvGetRetry(key: string, attempts = 4): Promise<any> {
  let lastErr: any;
  for (let i = 0; i < attempts; i++) {
    try { return await kv.get(key); }
    catch (e: any) { lastErr = e; if (!isTransientDbError(e)) throw e; await new Promise((r) => setTimeout(r, 200 * (i + 1))); }
  }
  throw lastErr;
}

async function kvSetRetry(key: string, value: any, attempts = 4): Promise<void> {
  let lastErr: any;
  for (let i = 0; i < attempts; i++) {
    try { await kv.set(key, value); return; }
    catch (e: any) { lastErr = e; if (!isTransientDbError(e)) throw e; await new Promise((r) => setTimeout(r, 200 * (i + 1))); }
  }
  throw lastErr;
}

async function getProfile(userId: string): Promise<any | null> {
  if (!userId) return null;
  return (await kvGetRetry(`${PROFILE_PREFIX}${userId}`)) || null;
}

async function setProfile(userId: string, patch: Record<string, any>): Promise<any> {
  const current = (await getProfile(userId)) || {};
  const next = { ...current, ...patch, user_id: userId };
  await kvSetRetry(`${PROFILE_PREFIX}${userId}`, next);
  return next;
}

async function getPermissions(userId: string): Promise<any | null> {
  if (!userId) return null;
  return (await kvGetRetry(`${PERMS_PREFIX}${userId}`)) || null;
}

async function setPermissions(userId: string, patch: Record<string, any>): Promise<any> {
  const current = (await getPermissions(userId)) || {};
  const next = { ...current, ...patch, user_id: userId };
  await kvSetRetry(`${PERMS_PREFIX}${userId}`, next);
  return next;
}

/**
 * Create (or ensure) a CRM customer record + persistent profile for a user.
 * Idempotent: deduplicates by email so repeated calls never create duplicates.
 * Returns the customer record.
 */
/* `afterResponse` now lives in its own file, so it has one copy. */

/**
 * Put a signup into the CRM, and never let that failure lose the signup.
 *
 * The account and the customer record are the durable part and are already
 * written by the time this runs. A CRM array that cannot be read or written
 * must not turn a successful registration into a failed one — somebody would
 * be told their signup failed with an account sitting there working.
 *
 * It logs what actually happened, which is the thing that was missing: the
 * old line claimed the CRM write unconditionally and there was no CRM write.
 */
async function putIntoCrm(
  email: string, fullName: string, params: any, customer: any,
): Promise<void> {
  await putIntoCrmSafely(kv, {
    email,
    name: fullName,
    firstName: customer?.first_name,
    lastName: customer?.last_name,
    phone: params?.phone || params?.profile?.phone || customer?.phone || "",
    type: "customer",
    source: params?.profile?.source || "signup",
    tags: ["signup"],
    userId: params?.userId || null,
    // The CRM hub is where staff actually look, so the address goes here too
    // rather than only onto the `customer:` record.
    extra: {
      customer_number: customer?.customer_number,
      address_line1: customer?.address_line1 ?? null,
      city: customer?.city ?? null,
      state: customer?.state ?? null,
      zip_code: customer?.zip_code ?? null,
      property_type: customer?.property_type ?? null,
      plan: customer?.plan ?? null,
    },
  });
}

/**
 * The rest of what somebody typed on the signup form.
 *
 * WHY THIS IS HERE AND NOT POSTED BY THE BROWSER
 *
 * `CustomerRegistrationForm` collects an address, a property type, a plan
 * choice, a phone number and a marketing preference. It used to send them in a
 * second request: `POST /customers`, straight after signing in.
 *
 * `POST /customers` requires `customerAdmin`. A customer is not an
 * administrator, so it answered 403 every single time, and the form logged
 * "Customer profile creation failed (account was still created)" to the
 * console and carried on to the portal. **Everything after email and password
 * was silently thrown away**, and the portal then had no customer record to
 * show, which is what read as being kicked out.
 *
 * Measured on a real signup, 2026-11-20 17:18:33:
 *
 *   [authz] DENIED 403 POST /customers claimed=msaverse@yahoo.com role=authenticated
 *   GET /kv/get/customer_portal_clients_ab502b3f-… 404
 *
 * The guard was right and the caller was wrong. So the fields now travel with
 * the signup request and are written here, by the service role, in the same
 * place the CRM contact is already written — no second request, no staff route
 * touched from a browser, and nothing to discard.
 */
export interface SignupProfile {
  phone?: string;
  address_line1?: string;
  address_line2?: string;
  city?: string;
  state?: string;
  zip_code?: string;
  propertyType?: string;
  source?: string;
  plan?: string;
  planPreference?: string | null;
  marketingEmails?: boolean;
}

/** Only the fields this route owns, trimmed and capped. */
function cleanSignupProfile(raw: unknown): SignupProfile {
  const body = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const text = (v: unknown, max = 200) => {
    const s = String(v ?? '').trim().slice(0, max);
    return s || undefined;
  };
  return {
    phone: text(body.phone, 40),
    address_line1: text(body.address_line1),
    address_line2: text(body.address_line2),
    city: text(body.city, 120),
    state: text(body.state, 60),
    zip_code: text(body.zip_code, 20),
    propertyType: text(body.propertyType, 60),
    source: text(body.source, 120),
    plan: text(body.plan, 60),
    planPreference: text(body.planPreference, 60) ?? null,
    marketingEmails: body.marketingEmails === true,
  };
}

async function ensureCrmCustomer(params: {
  email: string;
  fullName?: string;
  phone?: string;
  userId?: string;
  accountType?: string;
  profile?: SignupProfile;
}) {
  const normalizedEmail = (params.email || "").toLowerCase().trim();
  if (!normalizedEmail) throw new Error("email is required");

  const fullName = (params.fullName || "").trim() || normalizedEmail.split("@")[0];

  // The signup form's own fields, if this came from one. `phone` can arrive
  // either as a top-level param (older callers) or inside the profile.
  const extra = params.profile || {};
  const phone = params.phone || extra.phone || null;

  // Persist a durable profile regardless of CRM state.
  const profile = {
    email: normalizedEmail,
    full_name: fullName,
    phone,
    user_id: params.userId || null,
    account_type: params.accountType || "customer",
    created_at: new Date().toISOString(),
    address_line1: extra.address_line1 ?? null,
    address_line2: extra.address_line2 ?? null,
    city: extra.city ?? null,
    state: extra.state ?? null,
    zip_code: extra.zip_code ?? null,
    property_type: extra.propertyType ?? null,
    plan: extra.plan ?? null,
    plan_preference: extra.planPreference ?? null,
    marketing_emails: extra.marketingEmails === true,
    how_heard: extra.source ?? null,
  };
  await kv.set(`user_profile:${normalizedEmail}`, profile);

  // Dedup against existing customers (bounded prefix scan).
  const existing = (await kv.getByPrefix("customer:")) || [];
  const match = existing.find(
    (cust: any) => (cust?.email || "").toLowerCase() === normalizedEmail
  );
  if (match) {
    // Even for an existing customer, attach any invoices that were issued to
    // this email before an account/CRM record existed.
    await linkInvoicesByEmail(normalizedEmail, String(match.id || params.userId || "")).catch(
      (err) => console.log(`[CRM] invoice auto-link (existing) failed for ${normalizedEmail}: ${err}`),
    );
    /*
     * On file as a customer does NOT mean present in the CRM.
     * Nine customers were in `customer:*` and none of them were in
     * `crm_contacts:default`, so returning early here is what kept them
     * out on every subsequent sign-in as well.
     */
    await putIntoCrm(normalizedEmail, fullName, params, match);
    return { created: false, customer: match };
  }

  const [firstName, ...rest] = fullName.split(" ");
  const id = params.userId || `CUST-${Date.now()}`;
  const customer = {
    id,
    customer_number: `CUST-${existing.length + 1}`,
    first_name: firstName || fullName,
    last_name: rest.join(" "),
    email: normalizedEmail,
    phone: phone || "",
    status: "lead",
    source: extra.source || "signup",
    // The address and property details the customer actually typed. These were
    // being thrown away with the 403 on `POST /customers` — see SignupProfile.
    address_line1: extra.address_line1 ?? null,
    address_line2: extra.address_line2 ?? null,
    city: extra.city ?? null,
    state: extra.state ?? null,
    zip_code: extra.zip_code ?? null,
    property_type: extra.propertyType ?? null,
    plan: extra.plan ?? null,
    plan_preference: extra.planPreference ?? null,
    marketing_emails: extra.marketingEmails === true,
    total_spent: 0,
    project_count: 0,
    rating: 0,
    tags: ["signup"],
    user_id: params.userId || null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  await kv.set(`customer:${id}`, customer);
  /*
   * AND INTO THE CRM ITSELF, WHICH IS A DIFFERENT STORE.
   *
   * The line below used to read "Added signup to CRM" directly after the
   * write above. It was not: `customer:{id}` is not the CRM. The CRM is the
   * array at `crm_contacts:default`, and it is what `GET /customers`,
   * `GET /customers/stats` and the CRM hub all read. So every signup
   * reported success and appeared nowhere a human looks.
   */
  await putIntoCrm(normalizedEmail, fullName, params, customer);
  // Attach any invoices issued to this email before they signed up.
  await linkInvoicesByEmail(normalizedEmail, String(id)).catch(
    (err) => console.log(`[CRM] invoice auto-link (new) failed for ${normalizedEmail}: ${err}`),
  );
  return { created: true, customer };
}

/**
 * POST /auth/register-crm
 * Called right after a successful signup to add the user to the CRM and
 * persist their profile. Safe to call multiple times (deduped by email).
 */
authRouter.post("/make-server-3eae23a6/auth/register-crm", async (c) => {
  try {
    const { email, fullName, phone, userId, accountType } = await c.req.json();
    if (!email) {
      return c.json({ error: "Email is required" }, 400);
    }
    const result = await ensureCrmCustomer({ email, fullName, phone, userId, accountType });
    return c.json({ success: true, ...result });
  } catch (error) {
    console.error("[CRM] register-crm error:", error);
    return c.json(
      { error: error instanceof Error ? error.message : "Failed to register CRM customer" },
      500
    );
  }
});

/**
 * POST /admin/backfill-crm
 * One-time recovery: iterate all existing auth users and ensure each has a
 * CRM customer record. Fixes users who signed up before CRM sync existed.
 */
authRouter.post("/make-server-3eae23a6/admin/backfill-crm", async (c) => {
  try {
    const supabase = getSupabaseAdmin();
    let created = 0;
    let existed = 0;
    let page = 1;
    const perPage = 100;

    // Paginate through all auth users.
    while (true) {
      const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
      if (error) {
        console.error("[CRM] backfill listUsers error:", error);
        break;
      }
      const users = data?.users || [];
      for (const u of users) {
        if (!u.email) continue;
        const result = await ensureCrmCustomer({
          email: u.email,
          fullName: u.user_metadata?.full_name || u.user_metadata?.fullName,
          phone: u.phone || u.user_metadata?.phone,
          userId: u.id,
        });
        if (result.created) created++;
        else existed++;
      }
      if (users.length < perPage) break;
      page++;
    }

    console.log(`✅ [CRM] Backfill complete: ${created} created, ${existed} already existed`);
    return c.json({ success: true, created, existed });
  } catch (error) {
    console.error("[CRM] backfill-crm error:", error);
    return c.json(
      { error: error instanceof Error ? error.message : "Backfill failed" },
      500
    );
  }
});

// Create Supabase admin client
const getSupabaseAdmin = () => {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !supabaseServiceKey) {
    throw new Error("Missing Supabase credentials");
  }

  return createClient(supabaseUrl, supabaseServiceKey);
};

// Create regular Supabase client for auth operations
const getSupabaseClient = () => {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");

  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error("Missing Supabase credentials");
  }

  return createClient(supabaseUrl, supabaseAnonKey);
};

// Sign up endpoint
/**
 * POST /auth/verify-email — prove the address, and claim what was waiting.
 *
 * PUBLIC on purpose: the token IS the credential, and the person clicking a
 * link in their inbox may well not be signed in on that device. Requiring a
 * session would make the link useless on a phone that has never logged in,
 * which is most of them.
 *
 * WHAT VERIFYING UNLOCKS, AND WHY IT HAD TO WAIT FOR THIS
 *
 * `confirm-anonymous` in `trash-estimator.tsx` deliberately files a
 * stranger's typed contact details under `anonContact` and refuses to put
 * them in `customerEmail`, because "an unverified address would let anybody
 * claim somebody else's estimate". That refusal was right and it is why
 * pricing a job anonymously and then signing up left the estimate behind.
 *
 * Once the address is PROVED, the objection is gone and only then. So this
 * is the one place an anonymous estimate may be attached to an account, and
 * it attaches only estimates whose own `anonContact.email` is the address
 * just proved.
 */
authRouter.post("/make-server-3eae23a6/auth/verify-email", async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const token = String((body as any)?.token || "").trim();
    /* One answer for every dead link. Telling somebody "expired" confirms it
       was once real, which is a fact about another person's account. */
    const gone = () => c.json({ success: false, error: "This link is not available." }, 404);
    if (!token) return gone();

    const hash = await hashToken(token);
    const key = verifyTokenKey(hash);
    const record = (await kv.get(key)) as any;
    if (!verificationUsable(record, Date.now())) return gone();

    const email = String(record.email || "").trim().toLowerCase();
    const nowIso = new Date().toISOString();

    /* Burned first. If the claim below throws, the link is still spent —
       the alternative is a link that can be replayed until something
       succeeds. */
    await kv.set(key, { ...record, usedAt: nowIso });
    await kv.set(verifiedKey(email), { email, userId: record.userId || "", verifiedAt: nowIso });

    /*
     * Now the estimates. Only ones whose own contact address is the address
     * just proved, and only ones nobody owns yet — an estimate that already
     * has a `customerEmail` belongs to an account and is not up for grabs.
     */
    let claimed = 0;
    try {
      const rows = (await kv.getByPrefix("estimate:")) as any[];
      for (const est of rows || []) {
        if (!est?.id) continue;
        if (String(est.customerEmail || "").trim()) continue;
        const theirs = String(est?.anonContact?.email || "").trim().toLowerCase();
        if (!theirs || theirs !== email) continue;
        await kv.set(`estimate:${est.id}`, {
          ...est,
          customerEmail: email,
          claimedAt: nowIso,
          claimedBy: "email-verification",
        });
        claimed += 1;

        /**
         * AND THE JOB BEHIND IT, which is the half that was missing.
         *
         * Eric, 2026-12-02, describing the flow: "when i approve a quote and
         * schedule it they will need to sign in the the customer portal and
         * accept it does that work."
         *
         * It did not, quite. A confirmation request opens a work request, and
         * `ownsWorkRequest` grants portal access by matching `client_email` —
         * which `estimateToRequest` deliberately leaves EMPTY, because an
         * address somebody typed is not proof they own the inbox. So the job
         * existed, the customer could sign in, and the job was not theirs.
         *
         * Proving the address is the moment it becomes theirs. Here, not at
         * conversion, for the same reason the estimate is claimed here.
         *
         * Best effort inside the loop that is already best effort: the
         * estimate is claimed above whether or not this succeeds, and a job
         * that failed to attach is visible to the office either way.
         */
        const wrId = String(est.workRequestId || "").trim();
        if (wrId) {
          try {
            const wr = (await kv.get(`wr:${wrId}`)) as any;
            if (wr && !String(wr.client_email || "").trim()) {
              await persistWorkRequest({
                ...wr,
                client_email: email,
                contactEmailVerified: true,
                claimedAt: nowIso,
                claimedBy: "email-verification",
                updated_at: nowIso,
              });
              console.log(`[verify] ${email} now owns job ${wrId} from estimate ${est.id}`);
            }
          } catch (err: any) {
            console.log(`[verify] could not attach job ${wrId} to ${email}:`, err?.message || err);
          }
        }
      }
    } catch (err: any) {
      /* The address is proved either way; that is the thing that had to
         stick. A claim that failed can be retried by asking for another
         link, and saying nothing here would hide it. */
      console.log(`[auth] verified ${email} but could not claim estimates: ${err?.message || err}`);
    }

    console.log(`[auth] ${email} verified; ${claimed} estimate(s) claimed`);
    return c.json({ success: true, email, claimed });
  } catch (error: any) {
    console.log(`[auth] verify-email failed: ${error?.message || error}`);
    return c.json({ success: false, error: "This link is not available." }, 404);
  }
});

/**
 * POST /auth/verify-email/resend — another link, for the signed-in owner.
 *
 * Only ever to the address on the token. Taking a recipient from the body
 * would make this a way to send mail from the company to anybody, which is
 * the hole `/email-center/send` was just closed for.
 */
authRouter.post("/make-server-3eae23a6/auth/verify-email/resend", async (c) => {
  try {
    const token = String(c.req.header("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!token) return c.json({ success: false, error: "Sign in first." }, 401);
    /* Per-request, like every other handler here — the client is built from
       env on demand rather than held at module scope. */
    const { data, error } = await getSupabaseAdmin().auth.getUser(token);
    const email = String(data?.user?.email || "").trim().toLowerCase();
    if (error || !email) return c.json({ success: false, error: "Sign in first." }, 401);

    const already = (await kv.get(verifiedKey(email))) as any;
    if (already?.verifiedAt) return c.json({ success: true, alreadyVerified: true });

    const now = new Date();
    const { token: fresh, hash, record } = await mintVerification(email, data.user.id, now);
    await kv.set(verifyTokenKey(hash), record);
    const appUrl = Deno.env.get("APP_URL") || "https://theblackphoenixcompany.com";
    const sent = await sendCompanyEmail({
      to: email,
      subject: VERIFY_EMAIL_SUBJECT,
      html: verifyEmailHtml(verifyUrl(appUrl, fresh)),
      templateKey: "email-verification",
      sentBy: email,
    });
    if (!sent.ok) return c.json({ success: false, error: "Could not send the email just now." }, 502);
    return c.json({ success: true });
  } catch (error: any) {
    return c.json({ success: false, error: error?.message || "Could not send the email." }, 500);
  }
});

authRouter.post("/make-server-3eae23a6/auth/signup", async (c) => {
  try {
    const signupBody = await c.req.json();
    const { email, password, full_name } = signupBody;
    /*
     * The rest of the form. Optional, so every existing caller that sends only
     * email/password/full_name is unaffected — see SignupProfile for what used
     * to happen to these fields.
     */
    const signupProfile = cleanSignupProfile(signupBody.profile ?? signupBody);

    /**
     * The role is NOT taken from the request. It never was safe to.
     *
     * THE HOLE THIS CLOSES
     *
     * `/auth/` is on the public prefix list, so this route answers anyone on the
     * internet with no session at all. It used to read `role` out of the body,
     * defaulting to "client", and hand it to `setPermissions`, which writes
     * `role_name` and — for "master_admin" — `permissions: { all: true }`.
     *
     * `/admin/users` and `/auth/me` in this same file read exactly those fields
     * back as their admin check. So an anonymous POST asking for
     * `role: "master_admin"` produced an account that could sign in and list
     * every user in the system. That was confirmed against production, not
     * reasoned about: the probe account came back with
     * `role: master_admin, permissions: { all: true }` and a 200 from
     * `/admin/users` carrying real people's records.
     *
     * Self-registration grants the lowest role there is, always. Anything above
     * a client is granted by an invitation or an approval — paths that require
     * an administrator to already be signed in.
     */
    const role = "client";

    if (!email || !password) {
      return c.json({ error: "Email and password are required" }, 400);
    }
    // A password floor, since this route creates a real, confirmed account.
    if (String(password).length < 8) {
      return c.json({ error: "Password must be at least 8 characters" }, 400);
    }

    const supabase = getSupabaseAdmin();

    // Create user with admin API
    const { data: authData, error: authError } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true, // Auto-confirm since email server not configured
      user_metadata: {
        full_name: full_name || email.split("@")[0],
      },
    });

    if (authError) {
      console.error("Signup error:", authError);
      return c.json({ error: authError.message }, 400);
    }

    const userId = authData.user.id;

    // Create user profile (KV store)
    try {
      await setProfile(userId, {
        email,
        full_name: full_name || email.split("@")[0],
        onboarding_completed: false,
        first_login_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      });
    } catch (profileError) {
      console.error("Profile creation error:", profileError);
    }

    // Assign default role (client by default) (KV store)
    try {
      await setPermissions(userId, {
        // All four values are constants now, because `role` is. The ternaries
        // that used to be here read the caller's requested role and are exactly
        // what turned a public signup into an administrator.
        role_name: role,
        display_name: "Client",
        level: 4,
        permissions: {},
      });
    } catch (roleError) {
      console.error("Role assignment error:", roleError);
    }

    console.log(`✅ User created successfully: ${email} (${userId})`);

    /**
     * 🗂️ CRM record — after the reply, not before it.
     *
     * `ensureCrmCustomer` reads EVERY customer with a prefix scan to dedupe,
     * then `linkInvoicesByEmail` scans every invoice. Two unbounded scans that
     * grow with the business, and this route awaited both before answering.
     * Measured on 2026-09-20: `POST /auth/signup` took **9.6 seconds**, almost
     * all of it here — `createUser` itself finishes in about half a second.
     *
     * None of it decides whether the account exists. By this line the account
     * is created, confirmed, and has its profile and role. Somebody waiting on
     * a spinner is waiting for bookkeeping.
     *
     * That wait is not cosmetic: a customer abandoned the signup page mid-spin
     * earlier the same day, then could not work out whether the account had
     * been made — which is the whole incident this work started from.
     *
     * `afterResponse` rather than a bare promise so the isolate is kept alive
     * until the CRM write actually lands.
     */
    /*
     * THE ADDRESS GETS PROVED, which it never has been.
     *
     * `email_confirm: true` above confirms the account without checking that
     * anybody owns the address — the comment says why, and its premise has
     * expired: `sendCompanyEmail` goes out through Resend and already carries
     * quotes and QR codes.
     *
     * Behind the reply, like the CRM write below it, because the account
     * exists by this line and nothing here decides that. A mail provider
     * having a bad minute must not fail a signup.
     */
    afterResponse((async () => {
      const now = new Date();
      const { token, hash, record } = await mintVerification(email, userId, now);
      await kv.set(verifyTokenKey(hash), record);
      const appUrl = Deno.env.get("APP_URL") || "https://theblackphoenixcompany.com";
      const sent = await sendCompanyEmail({
        to: email,
        subject: VERIFY_EMAIL_SUBJECT,
        html: verifyEmailHtml(verifyUrl(appUrl, token)),
        templateKey: "email-verification",
      });
      if (!sent.ok) {
        /* Logged, not thrown. They can ask for another one, and the account
           works regardless — verification gates privileges, not access. */
        console.log(`[auth] verification email not sent to ${email}: ${sent.error}`);
      }
    })(), `verify-email:${email}`);

    afterResponse(
      ensureCrmCustomer({
        email,
        fullName: full_name,
        userId,
        accountType: role === "client" ? "customer" : role,
        profile: signupProfile,
      }),
      `crm:${email}`,
    );

    // 📧 Alert the team about the new sign-up. This used to POST to
    // /notifications/customer-signup, which lives in a router that was never
    // mounted — so the request 404'd and nobody was ever emailed. Now it goes
    // straight through the staff notification engine, which never throws.
    notifyStaffInBackground('signup', {
      subject: `New sign-up: ${full_name || email}`,
      heading: '👤 New portal sign-up',
      rows: [
        ['Name', full_name || email.split("@")[0]],
        ['Email', email],
        ['Portal / role', role],
        ['User ID', userId],
        ['Signed up', new Date().toLocaleString('en-US')],
      ],
      /*
       * A text says who and what kind. The user id and the timestamp are for
       * the email — a phone does not need a UUID, and a text that arrives
       * carrying one is harder to read, not more informative.
       */
      smsRows: ['Email', 'Portal / role'],
      ctaLabel: 'View in User Management',
      ctaPath: '/user-management',
    });

    return c.json({
      success: true,
      message: "Account created successfully",
      user: {
        id: userId,
        email: authData.user.email,
        full_name: full_name || email.split("@")[0],
      },
    });
  } catch (error) {
    console.error("Signup error:", error);
    return c.json({ error: error instanceof Error ? error.message : "Signup failed" }, 500);
  }
});

// Verify token endpoint
authRouter.post("/make-server-3eae23a6/auth/verify", async (c) => {
  try {
    const authHeader = c.req.header("Authorization");
    
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return c.json({ error: "No authorization token provided" }, 401);
    }

    const token = authHeader.substring(7);
    const supabase = getSupabaseAdmin();

    const { data: { user }, error } = await supabase.auth.getUser(token);

    if (error || !user) {
      return c.json({ error: "Invalid token" }, 401);
    }

    /*
     * THE ROLE THE SERVER ENFORCES, not the one the signup wrote.
     *
     * This used to answer from `user_permissions:<id>`, which only ever says
     * `client` — so an account promoted on the team screen was still told it
     * was a customer here, and the UI hid what the server would have allowed.
     * `trustedRole` reads `app_metadata`, which is the only bag this server
     * trusts and the one `POST /team/members/role` writes.
     *
     * `permissions` is still answered, and still empty: nothing writes a
     * per-feature permission and no gate reads one. It stays in the response
     * rather than being dropped because callers destructure it, and an empty
     * object is the truthful answer.
     */
    const roleData = await getPermissions(user.id);

    return c.json({
      valid: true,
      user: {
        id: user.id,
        email: user.email,
        role: trustedRole(user) || roleData?.role_name || "client",
        permissions: roleData?.permissions || {},
      },
    });
  } catch (error) {
    console.error("Token verification error:", error);
    return c.json({ error: "Token verification failed" }, 500);
  }
});

/**
 * `/auth/me` DOES NOT LIVE HERE — see index.tsx:11020.
 *
 * A `GET /auth/me` used to sit at this spot and, because
 * `app.route("/", authRouter)` runs at index.tsx:674 while index.tsx declares
 * its own at 11020, this was the one Hono matched. It decided which portal
 * every signed-in person landed in, and it got it wrong for everybody who was
 * invited.
 *
 * WHAT IT DID
 *
 * It resolved a role as `role?.role_name || "client"`, reading only the KV
 * record `user_permissions:<userId>`. It never looked at `app_metadata.role`,
 * which is the trustworthy bag and the only place an invitation records what
 * somebody was invited as — `ensureAuthUser` sets it and writes no
 * `user_permissions` record at all. Six such records exist across the whole
 * project and every one says "client", because the only thing that ever writes
 * one is `/auth/signup`.
 *
 * So every invited vendor, subcontractor, landlord, employee, investor,
 * advertiser, tenant and property manager came back as a client. `Login.tsx`
 * assigns that answer straight onto `profile.accountType`, overwriting the
 * correct role it had already read from `app_metadata` a few lines earlier, and
 * its `portalRoutes` map has no "client" key — so the lookup missed and
 * everybody fell through to the customer portal. They could sign in. They just
 * never reached the portal they were invited to.
 *
 * Confirmed against production on 2026-09-20 with a probe account carrying
 * `app_metadata.role = "vendor"` and no permissions record: `/auth/me` answered
 * `"role":"client"`.
 *
 * The handler in index.tsx reads `app_metadata.role` first, then permissions and
 * company memberships, then the portal type on an approved application, and
 * also returns the onboarding status the login page wants. It is the right one.
 *
 * Third instance of this shadowing bug found in a day — the others hid the
 * password reset and every application form. A route added to a router in this
 * directory is registered before most of index.tsx and silently wins.
 */

// Update user profile
authRouter.patch("/make-server-3eae23a6/auth/profile", async (c) => {
  try {
    const authHeader = c.req.header("Authorization");
    
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return c.json({ error: "No authorization token provided" }, 401);
    }

    const token = authHeader.substring(7);
    const supabase = getSupabaseAdmin();

    const { data: { user }, error: authError } = await supabase.auth.getUser(token);

    if (authError || !user) {
      return c.json({ error: "Unauthorized" }, 401);
    }

    const updates = await c.req.json();

    // Update user profile (KV store)
    try {
      await setProfile(user.id, updates);
    } catch (updateError) {
      console.error("Profile update error:", updateError);
      return c.json({ error: "Failed to update profile" }, 500);
    }

    return c.json({ success: true, message: "Profile updated successfully" });
  } catch (error) {
    console.error("Update profile error:", error);
    return c.json({ error: "Failed to update profile" }, 500);
  }
});

// Complete onboarding
authRouter.post("/make-server-3eae23a6/auth/complete-onboarding", async (c) => {
  try {
    const authHeader = c.req.header("Authorization");
    
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return c.json({ error: "No authorization token provided" }, 401);
    }

    const token = authHeader.substring(7);
    const supabase = getSupabaseAdmin();

    const { data: { user }, error: authError } = await supabase.auth.getUser(token);

    if (authError || !user) {
      return c.json({ error: "Unauthorized" }, 401);
    }

    // Mark onboarding as complete (KV store)
    try {
      await setProfile(user.id, { onboarding_completed: true });
    } catch (updateError) {
      console.error("Onboarding completion error:", updateError);
      return c.json({ error: "Failed to complete onboarding" }, 500);
    }

    // Complete the matching approved-application activation trail, if this
    // account originated from portal intake. Existing users without an
    // application are unaffected.
    //
    // This is best-effort: it runs a `getByPrefix('portal_access:')` scan that
    // grows with the number of portal accounts and can hit a Postgres statement
    // timeout. The core profile write above has ALREADY succeeded, so a failure
    // here must NOT fail onboarding — we log it and still return success.
    try {
      const portalAccessRecords = await kv.getByPrefix('portal_access:');
      const matchingAccess = portalAccessRecords.find((access: any) => access?.userId === user.id);
      if (matchingAccess?.applicationId) {
        const now = new Date().toISOString();
        const intakeKey = `portal_onboarding:${matchingAccess.applicationId}`;
        const intake = await kv.get(intakeKey);
        await kv.set(`portal_access:${matchingAccess.applicationId}`, { ...matchingAccess, status: 'active_pending_requirements', activatedAt: now, updatedAt: now });
        let requirementsComplete = false;
        if (intake) {
          const checklist = (intake.checklist || []).map((item: any) => item.id === 'first_login' ? { ...item, completed: true, completedAt: now } : item);
          requirementsComplete = (intake.requiredTasks || []).every((task: any) => !task.required || task.status === 'complete');
          await kv.set(intakeKey, { ...intake, status: requirementsComplete ? 'active' : 'active_pending_requirements', activatedAt: now, checklist, updatedAt: now });
          if (requirementsComplete) await kv.set(`portal_access:${matchingAccess.applicationId}`, { ...matchingAccess, status: 'active', activatedAt: now, updatedAt: now });
        }
        await kv.set(`application:${matchingAccess.applicationId}`, { ...(await kv.get(`application:${matchingAccess.applicationId}`)), onboardingStatus: requirementsComplete ? 'active' : 'active_pending_requirements', updatedAt: now });
      }
    } catch (activationError) {
      console.error("Onboarding activation-trail update failed (non-fatal, profile already saved):", activationError);
    }

    return c.json({ success: true, message: "Onboarding completed" });
  } catch (error) {
    console.error("Complete onboarding error:", error);
    return c.json({ error: "Failed to complete onboarding" }, 500);
  }
});

/**
 * THE FOUR `/admin/users` ROUTES WERE REMOVED — 2026-12-15.
 *
 * `GET /admin/users`, `PATCH /admin/users/:userId/role`,
 * `PATCH /admin/users/:userId/status` and `DELETE /admin/users/:userId`.
 *
 * They were a second copy of user administration, and the copy was broken in
 * both directions at once:
 *
 * REFUSED EVERYONE. All four gated on the `user_permissions:<id>` record:
 *
 *     const isAdmin = roleData?.role_name === "master_admin"
 *       || roleData?.role_name === "admin"
 *       || roleData?.permissions?.all === true;
 *
 * Nothing has ever written that record except `/auth/signup`, which always
 * writes `role_name: "client"` and `permissions: {}`. Checked against
 * production on 2026-12-15: six rows exist and all six say exactly that. So
 * every one of these answered 403 to every caller including the owner, for as
 * long as they have existed.
 *
 * AND WOULD HAVE GRANTED NOTHING. The role route wrote the new role back into
 * that same KV record and nowhere else, while authority is read from
 * `app_metadata` through `trustedRole` — see `trustedRole.ts` for why that is
 * absolute. A promotion here would have changed what the browser was told and
 * not what the server enforces, which is the worse of the two failures.
 *
 * IT WOULD ALSO HAVE BEEN A SECOND AUTHORITY PATH. Had anything ever written
 * `role_name: "admin"` into that record, these four would have honoured it
 * without `app_metadata` saying so.
 *
 * The real one is `POST /team/members/role` in `teamDirectory.ts`, which the
 * team screen uses: it reads `trustedRole`, refuses to promote somebody who
 * has no account, respects deactivation, and writes the bag the server reads.
 * Nothing in the application called these four — repairing a duplicate nobody
 * calls is how a third copy gets written, so they are gone instead.
 */

/**
 * PASSWORD RESET LIVES IN index.tsx, NOT HERE.
 *
 * Two dead routes used to sit at this spot — `/auth/forgot-password` and
 * `/auth/reset-password` — and because `app.route("/", authRouter)` is
 * registered long before index.tsx declares its own handlers, these were the
 * ones Hono actually matched. They shadowed a complete, working implementation
 * with two that could not work:
 *
 *   forgot-password called `resetPasswordForEmail`, which sends over Supabase
 *   Auth's own SMTP. That SMTP answers `535 "Invalid username"`, so no mail was
 *   ever sent — and the error branch returned `success: true` regardless, so the
 *   screen said "check your inbox" every single time.
 *
 *   reset-password called `supabase.auth.updateUser()` on an anonymous client
 *   with no session, and never looked at the token it was given. It could not
 *   have changed anybody's password under any circumstances.
 *
 * On 2026-09-20 a customer locked out of a brand-new account hit both of these
 * and had no way back in. See tasks/todo.md.
 *
 * The real pair in index.tsx mints its own single-use token, stores it in the KV
 * store with a one-hour expiry, mails it with Resend — the key the rest of this
 * application sends with — and resets via `admin.updateUserById`. Its link shape
 * is `/reset-password?token=…`, which is exactly what ResetPassword.tsx reads.
 * Deleting these two is what lets that run.
 */

/**
 * DELETING YOUR OWN ACCOUNT.
 *
 * Apple guideline 5.1.1(v): an app that lets somebody create an account must
 * let them delete it from inside the app, not by emailing a request. The junk
 * app has sign-up, so without this pair it is a rejection.
 *
 * The rules are in `accountDeletion.ts` and are tested without a database.
 * These two handlers are the only things that write.
 *
 * THERE IS NO PARAMETER FOR WHOSE ACCOUNT. The id comes from the caller's own
 * token and from nowhere else, so asking for somebody else's is not a check
 * that could be got wrong — it is a request that cannot be expressed.
 */
async function callerFromToken(c: any) {
  const authHeader = c.req.header("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const { data: { user } } = await getSupabaseAdmin().auth.getUser(authHeader.substring(7));
  return user ?? null;
}

/** Everything this account owns, by the two ways an estimate records a person. */
async function estimatesOwnedBy(user: any): Promise<any[]> {
  const all = await kv.getByPrefix("estimate:").catch(() => []);
  const email = String(user?.email || "").toLowerCase();
  return (all as any[]).filter((record) => {
    if (record?.userId && record.userId === user.id) return true;
    /*
     * An estimate priced before signing in carries the email and no id, and it
     * is still theirs. Matched lower-cased because that is how the estimate
     * stores it and how people type it.
     */
    return Boolean(email) && String(record?.customerEmail || "").toLowerCase() === email;
  });
}

authRouter.get("/make-server-3eae23a6/account/deletion-preview", async (c) => {
  try {
    const user = await callerFromToken(c);
    if (!user) return c.json({ success: false, error: "Sign in required." }, 401);

    const verdict = mayDeleteOwnAccount(trustedRole(user));
    /*
     * Narrowed by hand. This server config runs with strictNullChecks off,
     * which switches off discriminated-union narrowing on a boolean — so
     * `verdict.reason` does not typecheck inside `if (!verdict.allowed)` even
     * though that is exactly where the reason exists. Same workaround, and the
     * same reason, as the notes in aiSpend.ts and trash-estimator.tsx.
     */
    if (!verdict.allowed) {
      return c.json({ success: false, error: (verdict as { reason?: string }).reason }, 403);
    }

    const plan = planFor(user.id, await estimatesOwnedBy(user));
    return c.json({
      success: true,
      email: user.email,
      willDelete: plan.deleting.length,
      willKeep: plan.retaining.length,
      lines: planInWords(plan),
      confirmationWord: CONFIRMATION_WORD,
    });
  } catch (err: any) {
    console.error(`[account-deletion] preview failed: ${err?.message || err}`);
    return c.json({ success: false, error: "Could not work out what would be deleted." }, 500);
  }
});

authRouter.post("/make-server-3eae23a6/account/delete", async (c) => {
  const user = await callerFromToken(c);
  if (!user) return c.json({ success: false, error: "Sign in required." }, 401);

  const verdict = mayDeleteOwnAccount(trustedRole(user));
  /* Narrowed by hand; see the note on the preview route above. */
  if (!verdict.allowed) {
    return c.json({ success: false, error: (verdict as { reason?: string }).reason }, 403);
  }

  const body = await c.req.json().catch(() => ({}));
  if (!confirmationIsRight(body?.confirm)) {
    return c.json({
      success: false,
      error: `Type ${CONFIRMATION_WORD} to confirm.`,
    }, 400);
  }

  const nowIso = new Date().toISOString();
  const plan = planFor(user.id, await estimatesOwnedBy(user));
  const admin = getSupabaseAdmin();
  const trouble: string[] = [];

  /*
   * ORDER MATTERS, AND IT IS DATA BEFORE IDENTITY.
   *
   * The sign-in goes LAST. If something fails half way through, the account
   * still exists and the person can press the button again — the steps are
   * each safe to repeat. Delete the sign-in first and a failure afterwards
   * leaves data belonging to an account nobody can authenticate as, which
   * nobody can then ask to have removed.
   */

  /* 1. The photographs. A reference to a file that is gone is worse than none. */
  try {
    const bucket = admin.storage.from("project-photos");
    const { data: files } = await bucket.list(user.id, { limit: 1000 });
    const paths = (files || []).flatMap((f: any) =>
      f?.name ? [`${user.id}/${f.name}`] : []);
    /* `list` is one level deep; the uploads sit in a `trash-estimate` folder. */
    const { data: inner } = await bucket.list(`${user.id}/trash-estimate`, { limit: 1000 });
    for (const f of inner || []) {
      if (f?.name) paths.push(`${user.id}/trash-estimate/${f.name}`);
    }
    if (paths.length) {
      const { error } = await bucket.remove(paths);
      if (error) trouble.push(`photographs: ${error.message}`);
    }
  } catch (err: any) {
    trouble.push(`photographs: ${err?.message || err}`);
  }

  /* 2. The estimates that were only ever a price. */
  for (const fate of plan.deleting) {
    try {
      await kv.del(`estimate:${fate.id}`);
    } catch (err: any) {
      trouble.push(`estimate ${fate.id}: ${err?.message || err}`);
    }
  }

  /* 3. The ones that became work, emptied of the person. */
  for (const fate of plan.retaining) {
    try {
      const record = await kv.get(`estimate:${fate.id}`);
      if (record) await kv.set(`estimate:${fate.id}`, anonymised(record, nowIso));
    } catch (err: any) {
      trouble.push(`estimate ${fate.id}: ${err?.message || err}`);
    }
  }

  /*
   * 4. A record that this happened, with no personal detail in it.
   *
   * Not an audit trail of the person — the point is that they are gone. It is
   * so that a retained invoice with no customer on it has an explanation when
   * somebody finds it in a year and wonders whether the database is broken.
   */
  try {
    await kv.set(`account_deleted:${user.id}`, {
      at: nowIso,
      deletedEstimates: plan.deleting.length,
      retainedEstimates: plan.retaining.length,
      by: "the account owner, from the app",
    });
  } catch { /* the deletion itself matters more than the note about it */ }

  /* 5. The sign-in, last. */
  const { error: authError } = await admin.auth.admin.deleteUser(user.id);
  if (authError) {
    console.error(`[account-deletion] sign-in not removed: ${authError.message}`);
    return c.json({
      success: false,
      error: "Your information was removed but the sign-in could not be. Contact us and we will finish it.",
    }, 500);
  }

  if (trouble.length) console.error(`[account-deletion] partial: ${trouble.join("; ")}`);
  console.log(`[account-deletion] done: ${plan.deleting.length} deleted, ${plan.retaining.length} kept`);

  return c.json({
    success: true,
    deleted: plan.deleting.length,
    kept: plan.retaining.length,
  });
});

export default authRouter;