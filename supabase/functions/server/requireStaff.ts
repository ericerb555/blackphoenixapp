/**
 * One guard, for routers that were written without one.
 *
 * WHY IT EXISTS
 *
 * Several routers in this project were built, never mounted, and therefore never
 * had an authorisation review — because nothing could reach them, nothing forced
 * the question. Mounting them is what forces it, and the answer for six of them
 * was that they had no checks at all: `/crm/contacts` readable and writable,
 * `/images/upload`, `/media-library`, `/automation/workflows/:id/run`.
 *
 * The auth wall in `index.tsx` defaults an unlisted route to "signed in", which
 * is the right default and is not enough here. Every portal customer, tenant,
 * vendor and subcontractor is signed in. A route that manages the company's own
 * marketing, media and contact book needs to know the difference between a
 * customer and the company, and these did not.
 *
 * HOW IT IS APPLIED
 *
 * As router middleware — `router.use('*', requireStaff)` — rather than a line in
 * each handler. A check that has to be remembered on every new route is a check
 * that will eventually be forgotten, and these files have thirty routes apiece.
 *
 * WHAT IT TRUSTS
 *
 * `app_metadata` only, through the shared `trustedRole`. `user_metadata` is
 * writable by the account it belongs to, so reading a role from it would be
 * letting the caller name their own authority — which is exactly the hole that
 * public signup had until it was closed.
 */
import { createClient } from "npm:@supabase/supabase-js@2.39.7";
import { trustedRole, STAFF_ROLE_SET, ADMIN_ROLE_SET } from "./trustedRole.ts";
import { tokenIsStale } from "./tokenRevocation.ts";

/**
 * Both tiers come from `trustedRole.ts` now.
 *
 * This file used to write the staff list out again, and the copy was WRONG in a
 * way that only fails for one person: it omitted `platform_owner` and
 * `business_owner`, so an account holding either — the founder's own alternate
 * roles, which `INTAKE_ADMIN_ROLES` has always honoured — was refused by every
 * guard here while being admitted by every financial route. Fail-closed, so
 * nothing leaked; it just meant a screen that was empty for the owner.
 */
const STAFF_ROLES = STAFF_ROLE_SET;

let cached: any = null;
function admin() {
  if (!cached) {
    cached = createClient(
      Deno.env.get("SUPABASE_URL") || "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "",
    );
  }
  return cached;
}

/**
 * Who is asking, in one lookup: their email and whether they work here.
 *
 * `isStaffRequest` answers half the question, and the routes being fixed under
 * `docs/server-route-authorization.md` need both halves — a staff check to
 * decide whether to refuse, and the caller's own email to scope what they get
 * and to sign what they did. Calling `isStaffRequest` and then resolving the
 * user again would be two network round trips for one question, and six
 * copies of this appeared in six modules before it was put here.
 *
 * Returns null for no token, an unverifiable token, or any error. Fail closed:
 * an identity we could not establish is not an identity.
 */
export async function verifiedActor(
  c: any,
): Promise<{ email: string; staff: boolean; admin: boolean; id: string } | null> {
  const token = String(c.req.header("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  try {
    const { data, error } = await admin().auth.getUser(token);
    if (error || !data?.user) return null;
    /* A revoked token is not an identity — see tokenRevocation.ts. */
    if (tokenIsStale(token, data.user)) return null;
    const role = trustedRole(data.user);
    return {
      id: String(data.user.id || ""),
      email: String(data.user.email || "").trim().toLowerCase(),
      staff: STAFF_ROLES.has(role),
      /*
       * Carried on the same round trip as `staff`, so a route that reads
       * customer data can demand the stricter tier without paying for a
       * second `getUser`. Cheapness is the point: a guard that costs an extra
       * network call is a guard somebody skips.
       */
      admin: ADMIN_ROLE_SET.has(role),
    };
  } catch {
    return null;
  }
}

/** True when this request carries a token belonging to somebody who works here. */
export async function isStaffRequest(c: any): Promise<boolean> {
  const token = String(c.req.header("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return false;
  try {
    const { data, error } = await admin().auth.getUser(token);
    if (error || !data?.user) return false;
    /* Revoked tokens are not staff either — see tokenRevocation.ts. */
    if (tokenIsStale(token, data.user)) return false;
    return STAFF_ROLES.has(trustedRole(data.user));
  } catch {
    // Fail closed. An identity we could not establish is not a staff identity.
    return false;
  }
}

/**
 * Hono middleware. Refuses anybody who is not staff, before the handler runs.
 *
 * The message says what is required rather than merely "forbidden", because the
 * usual reader of it is a colleague wondering why a screen is empty.
 */
export async function requireStaff(c: any, next: any) {
  if (await isStaffRequest(c)) return await next();
  return c.json(
    { success: false, error: "Company access is required for this." },
    403,
  );
}

/** True when this request carries a token allowed to read CUSTOMER data. */
export async function isAdminRequest(c: any): Promise<boolean> {
  const token = String(c.req.header("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return false;
  try {
    const { data, error } = await admin().auth.getUser(token);
    if (error || !data?.user) return false;
    /* And emphatically not admins — this gate guards customer records. */
    if (tokenIsStale(token, data.user)) return false;
    return ADMIN_ROLE_SET.has(trustedRole(data.user));
  } catch {
    // Fail closed, for the reason `isStaffRequest` gives.
    return false;
  }
}

/**
 * Hono middleware for routes that hand back customer data.
 *
 * `requireStaff` is the wrong guard on those, and that is the whole reason this
 * exists. Eric's rule, 2026-11-29: "no customer data should ever be searchable
 * or have access by anyone other than owners and admins of this app." Working
 * here is not the same permission as reading about the people we work for — a
 * crew member needs the job, not the contact book.
 *
 * Use it wherever a handler reads a customer's record, dossier, files or
 * contact details across accounts. Leave `requireStaff` on company tools: the
 * catalogue, the store, the time clock, hour transfers, a field survey.
 */
export async function requireAdmin(c: any, next: any) {
  if (await isAdminRequest(c)) return await next();
  return c.json(
    { success: false, error: "Owner or administrator access is required for customer records." },
    403,
  );
}

/**
 * The same guard, but only over the paths a router actually owns.
 *
 * DO NOT replace this with `router.use("*", requireStaff)`. These routers spell
 * their paths out in full and are therefore mounted at `/`, and a `use("*")` on
 * a router mounted at `/` runs on every request the whole server receives — not
 * merely the ones that router handles. Doing exactly that took the entire API
 * staff-only for one deploy: `/health` and `/public/branding` both started
 * answering "Company access is required for this."
 *
 * It is an easy mistake because the middleware looks scoped to the router it is
 * written in. It is not. Hono resolves middleware by mount path, and the mount
 * path here is everything.
 */
export function requireStaffOn(paths: string[]) {
  return async function guard(c: any, next: any) {
    const p = new URL(c.req.url).pathname;
    const mine = paths.some((base) => p === base || p.startsWith(base + "/"));
    if (!mine) return await next();
    return await requireStaff(c, next);
  };
}
