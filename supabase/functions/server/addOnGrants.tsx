/**
 * addOnGrants — the extras an administrator hands out, and the record of why.
 *
 * Eric chose "the plan, with a per-person override" for how features attach to
 * people, and his standing rule is that an administrator can grant something
 * whenever one is needed, and more on top, at any moment. `planTier.ts` has the
 * rule that makes a granted extra usable; this is the storage and authority
 * half: who may grant, where the record lives, and how the live set is kept
 * honest.
 *
 * Modelled on `discount-grants.tsx` deliberately — same actor check, same
 * never-delete-a-grant discipline — because the two are the same act on
 * different objects, and an administrator should not have to learn two shapes.
 *
 * A GRANT IS NEVER DELETED
 *
 * Somebody had an extra, and the record of why is the only thing that explains
 * it afterwards: why this account was not billed for on-call, why that one had
 * the content centre for a quarter. Revoking stops it applying from now on and
 * leaves the history standing.
 *
 * AND IT IS NEVER REVENUE
 *
 * The id goes to `grantedAddOnIds`, never to `addOnIds`. `addOnIds` is what the
 * Stripe webhook writes and what a conversion bills from, so a gift recorded
 * there would invoice somebody for the gift. `planTier.ts` carries the long
 * version of that argument.
 */
import { Hono } from "npm:hono@4.13.19";
import { createClient } from "npm:@supabase/supabase-js@2.39.7";
import * as kv from "./kv_store.tsx";
import {
  grantRefusal, grantStands, liveGrantedAddOnIds, type AddOnGrantRecord,
} from "./addOnGrantRules.ts";

export const addOnGrantsRouter = new Hono();

const admin = createClient(
  Deno.env.get("SUPABASE_URL") || "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "",
);

const ADMIN_ROLES = new Set(["owner", "admin", "master_admin", "management"]);
const STAFF_ROLES = new Set([...ADMIN_ROLES, "employee", "staff"]);

const PREFIX = "addon_grant:";
const ACCOUNT_PREFIX = (email: string) => `${PREFIX}${String(email).toLowerCase()}:`;
const GRANT_KEY = (email: string, id: string) => `${ACCOUNT_PREFIX(email)}${id}`;

async function actor(c: any) {
  const token = String(c.req.header("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data: { user }, error } = await admin.auth.getUser(token);
  if (error || !user) return null;
  const role = String(user.app_metadata?.role || user.app_metadata?.accountType || "")
    .toLowerCase().replace(/[\s-]+/g, "_");
  return {
    email: String(user.email || "").toLowerCase(),
    isAdmin: ADMIN_ROLES.has(role),
    isStaff: STAFF_ROLES.has(role),
  };
}

/**
 * Rewrite `feature_grant.grantedAddOnIds` from the records.
 *
 * The whole set, recomputed — never an append or a splice. See
 * `addOnGrantRules.ts` for why that distinction is the point rather than a
 * style preference.
 *
 * The grant record may not exist yet for an account that has never subscribed.
 * That is a normal case for a gift, so one is created carrying only the
 * address: `resolveEntitlement` reads a record like that as the free floor,
 * which is correct — the gift provides the access, not a plan.
 */
async function reproject(email: string): Promise<string[]> {
  const address = String(email || "").trim().toLowerCase();
  const records = ((await kv.getByPrefix(ACCOUNT_PREFIX(address))) as AddOnGrantRecord[] || [])
    .filter(Boolean);
  const live = liveGrantedAddOnIds(records, address);

  const existing = (await kv.get(`feature_grant:${address}`)) as any;
  const next = { ...(existing || { email: address }), grantedAddOnIds: live };
  await kv.set(`feature_grant:${address}`, next);
  return live;
}

/**
 * Grant an extra to one account.
 *
 * Administrators only. Granting an extra is giving away something that is
 * otherwise sold, so it sits with the people who may also discount.
 */
addOnGrantsRouter.post("/make-server-3eae23a6/addon-grants", async (c) => {
  const who = await actor(c);
  if (!who) return c.json({ success: false, error: "Sign in required." }, 401);
  if (!who.isAdmin) {
    return c.json({ success: false, error: "Only an administrator can grant an extra." }, 403);
  }

  const body = await c.req.json().catch(() => ({}));
  const refusal = grantRefusal(body);
  if (refusal) return c.json({ success: false, error: refusal }, 400);

  const email = String(body.email).trim().toLowerCase();
  const addOnId = String(body.addOnId).trim();

  /**
   * The extra has to exist. A typo would otherwise be stored, reported as
   * granted, and grant nothing — the account would be told it has something it
   * cannot use, which is worse than the refusal.
   */
  const catalogue = ((await kv.getByPrefix("plan_addon:")) as any[] || []).filter(Boolean);
  if (catalogue.length && !catalogue.some((a) => String(a?.id || "").trim() === addOnId)) {
    return c.json({
      success: false,
      error: `There is no add-on called '${addOnId}'.`,
      known: [...new Set(catalogue.map((a) => String(a?.id || "")).filter(Boolean))].sort(),
    }, 400);
  }

  const account = (await kv.get(`feature_grant:${email}`)) as any;
  const now = new Date().toISOString();
  const record: AddOnGrantRecord = {
    id: `AG-${crypto.randomUUID()}`,
    email,
    addOnId,
    portalType: String(account?.portalType || "").trim() || undefined,
    reason: String(body.reason).trim(),
    grantedBy: who.email,
    grantedAt: now,
    expiresAt: String(body?.expiresAt || "").trim() || undefined,
  };

  await kv.set(GRANT_KEY(email, record.id), record);
  const live = await reproject(email);
  console.log(`[AddOnGrants] ${who.email} granted ${addOnId} to ${email}: ${record.reason}`);

  return c.json({
    success: true,
    grant: record,
    grantedAddOnIds: live,
    note: record.expiresAt
      ? undefined
      : "No end date, so this stands until it is revoked.",
  }, 201);
});

/** Every grant, or the ones aimed at one account. */
addOnGrantsRouter.get("/make-server-3eae23a6/addon-grants", async (c) => {
  const who = await actor(c);
  if (!who) return c.json({ success: false, error: "Sign in required." }, 401);
  if (!who.isStaff) return c.json({ success: false, error: "Staff access is required." }, 403);

  const email = String(c.req.query("email") || "").trim().toLowerCase();
  const rows = ((await kv.getByPrefix(email ? ACCOUNT_PREFIX(email) : PREFIX)) as AddOnGrantRecord[] || [])
    .filter(Boolean);

  const now = new Date();
  /*
   * Standing, expired and revoked are three different facts and the screen
   * needs all three: a list that hid the dead ones would hide the history that
   * explains why an account is on what it is on.
   */
  const decorated = rows.map((r) => ({
    ...r,
    stands: grantStands(r, now),
    openEnded: !r.expiresAt && !r.revokedAt,
  }));
  decorated.sort((a, b) => String(b.grantedAt || "").localeCompare(String(a.grantedAt || "")));

  return c.json({ success: true, count: decorated.length, grants: decorated });
});

/**
 * Every extra that could be granted, once, across every audience.
 *
 * `/plan-addons` answers per audience and requires one, so a screen offering
 * "grant any extra to this account" would have to ask ten times and stitch the
 * answers together. This is the same prefix scan the grant route already does
 * to validate, exposed so the control can offer real ids instead of a text box
 * — and a text box is how you get a grant stored for an add-on that does not
 * exist.
 */
addOnGrantsRouter.get("/make-server-3eae23a6/addon-grants/catalogue", async (c) => {
  const who = await actor(c);
  if (!who) return c.json({ success: false, error: "Sign in required." }, 401);
  if (!who.isStaff) return c.json({ success: false, error: "Staff access is required." }, 403);

  const rows = ((await kv.getByPrefix("plan_addon:")) as any[] || []).filter(Boolean);

  /*
   * The same add-on is published per audience, so the same id arrives several
   * times. Collapsed by id, keeping the first readable name, and carrying the
   * audiences it belongs to so the control can say who it is normally sold to.
   */
  const byId = new Map<string, { id: string; name: string; audiences: string[] }>();
  for (const row of rows) {
    const id = String(row?.id || "").trim();
    if (!id) continue;
    const audience = String(row?.audience || "").trim();
    const found = byId.get(id);
    if (found) {
      if (audience && !found.audiences.includes(audience)) found.audiences.push(audience);
      continue;
    }
    byId.set(id, {
      id,
      name: String(row?.name || id).trim() || id,
      audiences: audience ? [audience] : [],
    });
  }

  const addOns = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  addOns.forEach((a) => a.audiences.sort());
  return c.json({ success: true, count: addOns.length, addOns });
});

/**
 * Withdraw a grant. The record stays.
 */
addOnGrantsRouter.delete("/make-server-3eae23a6/addon-grants/:id", async (c) => {
  const who = await actor(c);
  if (!who) return c.json({ success: false, error: "Sign in required." }, 401);
  if (!who.isAdmin) {
    return c.json({ success: false, error: "Only an administrator can revoke an extra." }, 403);
  }

  const id = String(c.req.param("id") || "").trim();
  const rows = ((await kv.getByPrefix(PREFIX)) as AddOnGrantRecord[] || []).filter(Boolean);
  const record = rows.find((r) => r.id === id);
  if (!record) return c.json({ success: false, error: "No such grant." }, 404);

  const revoked: AddOnGrantRecord = {
    ...record,
    revokedAt: new Date().toISOString(),
    revokedBy: who.email,
  };
  await kv.set(GRANT_KEY(record.email, record.id), revoked);
  const live = await reproject(record.email);
  console.log(`[AddOnGrants] ${who.email} revoked ${record.addOnId} from ${record.email}`);

  return c.json({
    success: true,
    grant: revoked,
    grantedAddOnIds: live,
    note: "Withdrawn. The record is kept.",
  });
});

export default addOnGrantsRouter;
