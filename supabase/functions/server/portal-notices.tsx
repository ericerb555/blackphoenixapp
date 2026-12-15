/**
 * A CUSTOMER'S OWN NOTICES, served to the customer and nobody else.
 *
 * Eric, 2026-12-15: *"when i request a payment can you please add a
 * notification in the customer portal as well with a link to pay?"*
 *
 * NEITHER ROUTE TAKES AN ADDRESS. Both read it off the token. A route that
 * accepts whose notices to fetch is a route that hands one customer another's,
 * and this store holds what people owe.
 *
 * `intakeActor` rather than a staff guard: the whole point is that the person
 * being quoted can read these. Staff have their own screens and do not need
 * this one.
 */
import { Hono } from "npm:hono@4.13.19";
import * as kv from "./kv_store.tsx";
import { intakeActor } from "./identity.ts";
import {
  noticeKey, noticePrefixFor, visibleNotices, noticeBelongsTo,
} from "./portalNotices.ts";

const portalNoticesRouter = new Hono();

const signedInEmail = async (c: any): Promise<string> => {
  const user = await intakeActor(c);
  return String(user?.email || '').trim().toLowerCase();
};

/** What is waiting for me. */
portalNoticesRouter.get("/make-server-3eae23a6/portal/notices", async (c) => {
  try {
    const owner = await signedInEmail(c);
    if (!owner) return c.json({ success: false, error: 'Sign in required.' }, 401);

    const rows = ((await kv.getByPrefix(noticePrefixFor(owner))) as any[]) || [];
    /* Filtered by owner as well as by key prefix — see `noticeBelongsTo`. */
    const mine = rows.filter((n) => noticeBelongsTo(n, owner));
    return c.json({ success: true, notices: visibleNotices(mine) });
  } catch (error) {
    console.error("Error reading portal notices:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

/**
 * Put one away, and have it stay away.
 *
 * The portal's dismiss was local state, so a notice came back on the next
 * load — which for a payment request means being asked again for money you
 * have already decided about.
 */
portalNoticesRouter.post("/make-server-3eae23a6/portal/notices/:id/dismiss", async (c) => {
  try {
    const owner = await signedInEmail(c);
    if (!owner) return c.json({ success: false, error: 'Sign in required.' }, 401);

    const id = String(c.req.param('id') || '').trim();
    if (!id) return c.json({ success: false, error: 'Which notice?' }, 400);

    const key = noticeKey(owner, id);
    const notice = await kv.get(key).catch(() => null) as any;
    /* Not found and not yours answer the same way on purpose: a different
       message would let somebody probe for other people's notice ids. */
    if (!notice || !noticeBelongsTo(notice, owner)) {
      return c.json({ success: false, error: 'No such notice.' }, 404);
    }

    await kv.set(key, { ...notice, dismissedAt: new Date().toISOString() });
    return c.json({ success: true });
  } catch (error) {
    console.error("Error dismissing a portal notice:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

export default portalNoticesRouter;
