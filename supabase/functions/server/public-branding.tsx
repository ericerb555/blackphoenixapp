/**
 * GET /public/branding — the logo and colours, for anybody at all.
 *
 * Unauthenticated on purpose: the people who need this are strangers looking at
 * the front page. It serves a name, three public storage URLs and two hex
 * colours, every one of which is already visible to anyone who loads the site.
 *
 * The rules are in `publicBranding.ts` and are tested without a database. This
 * file is the only thing that reads one.
 */
import { Hono } from "npm:hono@4.13.19";
import { createClient } from "npm:@supabase/supabase-js@2.39.7";
import * as kv from "./kv_store.tsx";
import {
  pickCompany, brandingFrom, emptyBranding, CACHE_HEADER, PUBLIC_COMPANY_KEY,
  type PublicBranding,
} from "./publicBranding.ts";

const publicBrandingRouter = new Hono();

function serviceClient() {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
}

/*
 * Held in the isolate for a minute as well as cached at the edge.
 *
 * The HTTP cache covers repeat visitors; this covers the burst when one cold
 * isolate serves a hundred first paints at once, and it is the difference
 * between one database read and a hundred.
 */
let snapshot: { at: number; value: PublicBranding } | null = null;
const SNAPSHOT_MS = 60_000;

publicBrandingRouter.get("/make-server-3eae23a6/public/branding", async (c) => {
  if (snapshot && Date.now() - snapshot.at < SNAPSHOT_MS) {
    c.header("Cache-Control", CACHE_HEADER);
    return c.json({ success: true, branding: snapshot.value });
  }

  try {
    const admin = serviceClient();
    const { data, error } = await admin
      .from("companies")
      .select("id, company_name, logo_primary, logo_horizontal, logo_url, logo_square, logo_icon, primary_color, secondary_color")
      .order("created_at", { ascending: true })
      .limit(50);
    if (error) throw new Error(error.message);

    const override = await kv.get(PUBLIC_COMPANY_KEY).catch(() => null);
    const chosenId = typeof override === "string" ? override : (override as any)?.companyId;
    const row = pickCompany(data || [], chosenId);

    if (chosenId && row && row.id !== chosenId) {
      /* Logged, not served as a failure: a setting pointing at a deleted
         company is a real mistake, but taking the logo off the front page is
         not the way to report it. */
      console.error(`[public-branding] ${PUBLIC_COMPANY_KEY} names ${chosenId}, which does not exist`);
    }

    const branding = row ? brandingFrom(row) : emptyBranding();
    snapshot = { at: Date.now(), value: branding };

    c.header("Cache-Control", CACHE_HEADER);
    return c.json({ success: true, branding });
  } catch (err: any) {
    /*
     * NEVER FAIL. A header with no logo is a disappointment; a header that
     * throws is a blank page. The last good answer is reused if there is one,
     * and the defaults are a truthful fallback — they are the brand colours.
     */
    console.error(`[public-branding] could not read the company: ${err?.message || err}`);
    return c.json({ success: true, branding: snapshot?.value ?? emptyBranding() });
  }
});

export default publicBrandingRouter;
